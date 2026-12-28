// One workspace: leads, conversations, visits, follow-ups and the playbook.
// It runs unchanged in the browser (demo) and in Node (server). Storage and the agent are passed in.

import { defaultPlaybook, checkPlaybook } from './playbook.js';
import { evaluate } from './score.js';
import { daySlots, openSlots, spread, politeTime, dayBefore, slotText, DAYS } from './calendar.js';
import { wants, tidy } from './understand.js';
import { toolRunner, setFact } from './tools.js';
import { scriptedAgent, offerText } from './scripted.js';

export const STAGES = [
  { id: 'new', label: 'New' }, { id: 'qualifying', label: 'Qualifying' }, { id: 'qualified', label: 'Qualified' },
  { id: 'booked', label: 'Visit booked' }, { id: 'won', label: 'Won' }, { id: 'nurture', label: 'Later' }, { id: 'lost', label: 'Not a fit' },
];
export const CHANNELS = ['Website', 'WhatsApp', 'Instagram', 'SMS', 'Email'];

// The commands a client may call. The server exposes exactly this list.
export const COMMANDS = ['addLead', 'removeLead', 'receive', 'reply', 'setMode', 'setStage', 'setNote', 'correct', 'book', 'cancelBooking', 'toggleSlot', 'sendFollowUp', 'skipFollowUp', 'savePlaybook', 'advance'];

export const emptyState = () => ({ v: 1, offset: 0, seq: 1, playbook: structuredClone(defaultPlaybook), leads: [], blocked: [] });
const need = (ok, message) => { if (!ok) throw new Error(message); };
const clip = (s, n) => String(s ?? '').trim().slice(0, n);

export class Workspace {
  constructor({ state = emptyState(), clock = Date.now, agent = scriptedAgent, deliver = async () => {}, onChange = () => {} } = {}) {
    Object.assign(this, { state, clock, agent, deliver, onChange });
    this.busy = new Set();
    this.queues = new Map();
  }
  now() { return this.clock() + this.state.offset; }
  lead(id) { const l = this.state.leads.find(l => l.id === id); need(l, 'That lead no longer exists.'); return l; }
  id(prefix) { return prefix + this.state.seq++; }
  event(lead, text, by) { lead.log.push({ id: this.id('m'), at: this.now(), kind: 'event', by, text }); }
  taken(except) { return new Set([...this.state.blocked, ...this.state.leads.filter(l => l !== except && l.booking).map(l => l.booking.start)]); }

  async send(lead, text, by) {
    const m = { id: this.id('m'), at: this.now(), kind: 'out', by, text };
    lead.log.push(m);
    try { await this.deliver(lead, m); }
    catch (e) { m.failed = true; lead.flag = 'A message could not be delivered'; }
  }

  async addLead({ name, contact, channel, message }) {
    name = clip(name, 80); need(name, 'Add a name.');
    const lead = {
      id: this.id('L'), name, contact: clip(contact, 120), channel: CHANNELS.includes(channel) ? channel : 'Website', createdAt: this.now(),
      stage: 'new', locked: false, mode: 'agent', facts: {}, log: [], asked: null, asks: {}, offered: [], booking: null, followUp: null, pause: null, quiet: false, optedOut: false, flag: null, note: '',
    };
    this.state.leads.push(lead);
    this.onChange();
    if (clip(message, 4000)) await this.receive({ id: lead.id, text: message });
    return lead.id;
  }
  removeLead({ id }) { this.lead(id); this.state.leads = this.state.leads.filter(l => l.id !== id); this.onChange(); }

  // Messages for one lead are handled in order, so two quick texts never race each other.
  receive({ id, text }) {
    text = clip(text, 4000); need(text, 'Write a message first.');
    const lead = this.lead(id);
    const message = { id: this.id('m'), at: this.now(), kind: 'in', text };
    lead.log.push(message);
    if (lead.followUp?.kind !== 'reminder') lead.followUp = null;
    lead.quiet = false; lead.pause = null;
    this.onChange();
    const job = (this.queues.get(id) ?? Promise.resolve()).then(() => this.answer(lead, text));
    this.queues.set(id, job.catch(() => {}));
    return job;
  }

  async answer(lead, text) {
    const exists = () => this.state.leads.includes(lead);
    if (!exists()) return;
    if (wants.stop(text)) {
      lead.optedOut = true; lead.followUp = null;
      this.event(lead, 'Asked to stop. No more automatic messages will be sent.', 'system');
      await this.send(lead, 'You will not get any more messages from us. Take care.', 'agent');
      return this.settle(lead);
    }
    if (lead.optedOut || lead.mode === 'human') { lead.flag = lead.optedOut ? 'Wrote again after opting out' : 'Waiting for your reply'; return this.settle(lead); }

    if (lead.booking && lead.booking.start < this.now()) {
      lead.mode = 'human'; lead.flag = 'Wrote after their visit'; lead.followUp = null;
      return this.settle(lead);
    }

    this.busy.add(lead.id); this.onChange();
    const alive = () => exists() && lead.mode === 'agent';
    const job = { ws: this, lead, text, run: toolRunner(this, lead, alive) };
    let reply;
    try { reply = await this.agent(job); need(tidy(reply ?? ''), 'The agent returned an empty reply.'); }
    catch (e) {
      if (alive()) {
        this.event(lead, `The AI agent was unavailable (${clip(e?.message ?? e, 120)}), so the scripted agent answered.`, 'system');
        reply = await scriptedAgent(job);
      }
    } finally { this.busy.delete(lead.id); }
    if (!alive()) return this.onChange(); // someone took over while the agent was writing
    await this.send(lead, tidy(reply), 'agent');
    if (lead.handing) { lead.mode = 'human'; delete lead.handing; }
    this.settle(lead); this.plan(lead); this.onChange();
  }

  // After a restart: answer anyone whose last message never got a reply.
  async resume() {
    for (const l of this.state.leads) {
      const last = l.log.findLast(m => m.kind !== 'event');
      if (last?.kind === 'in' && l.mode === 'agent' && !l.optedOut) await this.answer(l, last.text);
    }
  }

  // Where the lead stands, worked out from facts unless a person has set the stage by hand.
  settle(lead) {
    if (!lead.locked) {
      const { status } = evaluate(this.state.playbook, lead.facts);
      lead.stage = lead.optedOut ? 'lost' : lead.booking ? 'booked' : status === 'blocked' ? 'lost' : status === 'low' || lead.quiet || lead.pause ? 'nurture'
        : status === 'qualified' ? 'qualified' : lead.log.some(m => m.kind === 'in') ? 'qualifying' : 'new';
    }
    this.onChange();
  }

  // Decide what happens if the customer goes quiet.
  plan(lead) {
    const p = this.state.playbook;
    lead.followUp = null;
    if (lead.optedOut || lead.stage === 'lost' || lead.stage === 'won') return;
    if (lead.booking) {
      const at = dayBefore(p, lead.booking.start);
      if (at > this.now()) lead.followUp = { kind: 'reminder', at };
    } else if (lead.mode === 'human') return;
    else if (lead.stage === 'nurture') lead.followUp = { kind: 'check-in', at: politeTime(p, this.now() + (lead.pause?.days ?? p.checkInDays) * DAYS) };
    else if (p.followUps.length) lead.followUp = { kind: 'nudge', step: 0, at: politeTime(p, this.now() + p.followUps[0].afterDays * DAYS) };
  }

  followUpText(lead) {
    const p = this.state.playbook, f = lead.followUp;
    const asked = p.fields.find(x => x.id === lead.asked && !lead.facts[x.id]);
    const open = lead.stage === 'qualified' ? this.stillOpen(lead) : [];
    const next = open.length ? `I have ${offerText(open)}. Would one of those work?` : asked ? asked.question : 'Is there anything I can help with?';
    const template = f.kind === 'reminder' ? p.reminderText : f.kind === 'check-in' ? p.checkInText : p.followUps[f.step]?.text ?? p.followUps.at(-1)?.text ?? p.checkInText;
    const fill = { name: lead.name.split(' ')[0], business: p.business, visit: p.visit, next, slot: lead.booking ? slotText(lead.booking.start) : '' };
    return template.replace(/\{(\w+)\}/g, (all, k) => fill[k] ?? all);
  }

  // Times offered earlier that nobody has taken, or fresh ones if they are all gone.
  stillOpen(lead) {
    const free = openSlots(this.state.playbook, this.taken(lead), this.now()), left = lead.offered.filter(s => free.includes(s));
    return left.length > 1 ? left : spread(free);
  }

  async sendFollowUp({ id }) {
    const lead = this.lead(id), f = lead.followUp; need(f, 'There is no follow-up waiting.');
    const text = this.followUpText(lead);
    if (f.kind === 'nudge' && lead.stage === 'qualified') lead.offered = this.stillOpen(lead); // "the first one" must mean this list
    lead.followUp = null; this.onChange(); // cleared and saved first, so a slow delivery or a crash can never send it twice
    await this.send(lead, text, 'follow-up');
    if (f.kind === 'nudge') {
      const next = this.state.playbook.followUps[f.step + 1];
      if (next) lead.followUp = { kind: 'nudge', step: f.step + 1, at: politeTime(this.state.playbook, this.now() + next.afterDays * DAYS) };
      else { lead.quiet = true; this.event(lead, 'No reply to any follow-up, so this moved to Later.', 'system'); this.settle(lead); this.plan(lead); }
    }
    this.onChange();
  }
  skipFollowUp({ id }) { const l = this.lead(id); l.followUp = null; this.event(l, 'Follow-up skipped', 'human'); this.onChange(); }

  // Send everything that is due. The server calls this on a timer.
  async tick() {
    for (const l of [...this.state.leads]) if (l.followUp && l.followUp.at <= this.now()) await this.sendFollowUp({ id: l.id });
  }
  // Demo only: move the clock forward and let each follow-up go out at its own time.
  async advance({ hours }) {
    need(hours > 0 && hours <= 24 * 60, 'Choose between one hour and 60 days.');
    const target = this.now() + hours * 36e5;
    for (let guard = 0; guard < 5000; guard++) {
      const due = Math.min(...this.state.leads.map(l => l.followUp?.at ?? Infinity));
      if (due > target) break;
      this.state.offset += Math.max(0, due - this.now());
      await this.tick();
    }
    this.state.offset += Math.max(0, target - this.now());
    this.onChange();
  }

  async reply({ id, text }) {
    text = clip(text, 4000); need(text, 'Write a message first.');
    const lead = this.lead(id); need(!lead.optedOut, 'This customer asked for no more messages.');
    lead.mode = 'human'; lead.flag = null; if (lead.followUp?.kind !== 'reminder') lead.followUp = null;
    await this.send(lead, text, 'human'); this.settle(lead);
  }
  setMode({ id, mode }) {
    const l = this.lead(id); need(['agent', 'human'].includes(mode), 'Unknown mode.');
    if (l.mode === mode) return;
    l.mode = mode; l.flag = null;
    this.event(l, mode === 'human' ? 'You took over' : 'Handed back to the agent', 'human');
    this.plan(l); this.settle(l);
  }
  setStage({ id, stage }) {
    const l = this.lead(id);
    if (stage === 'auto') l.locked = false;
    else { need(STAGES.some(s => s.id === stage), 'Unknown stage.'); l.locked = true; l.stage = stage; this.event(l, `Stage set to ${STAGES.find(s => s.id === stage).label}`, 'human'); }
    this.settle(l); this.plan(l); this.onChange();
  }
  setNote({ id, text }) { this.lead(id).note = clip(text, 2000); this.onChange(); }
  correct({ id, field, value }) {
    const l = this.lead(id);
    if (value === '') { need(Object.hasOwn(l.facts, field), 'Nothing to clear.'); delete l.facts[field]; }
    else setFact(this, l, field, value, null, 'human');
    this.settle(l); this.plan(l); this.onChange();
  }

  placeBooking(lead, start, by) {
    need(Number.isFinite(start) && daySlots(this.state.playbook, start).includes(start), 'That is not one of our visit times.');
    need(start > this.now(), 'That time has passed.');
    need(!this.taken(lead).has(start), 'That time is already taken.');
    const moved = !!lead.booking;
    lead.booking = { start, by, bookedAt: this.now() }; lead.offered = []; lead.pause = null;
    this.event(lead, `${moved ? 'Visit moved to' : 'Visit booked for'} ${slotText(start)}`, by);
  }
  dropBooking(lead, by) { this.event(lead, `Visit on ${slotText(lead.booking.start)} cancelled`, by); lead.booking = null; }
  book({ id, start }) { const l = this.lead(id); this.placeBooking(l, Number(start), 'human'); this.settle(l); this.plan(l); this.onChange(); }
  cancelBooking({ id }) { const l = this.lead(id); need(l.booking, 'There is no visit to cancel.'); this.dropBooking(l, 'human'); this.settle(l); this.plan(l); this.onChange(); }
  toggleSlot({ start }) {
    need(daySlots(this.state.playbook, start).includes(start), 'That is not one of our visit times.');
    const b = this.state.blocked, i = b.indexOf(start);
    if (i >= 0) b.splice(i, 1); else { need(!this.taken().has(start), 'That time is booked.'); b.push(start); }
    this.onChange();
  }
  savePlaybook({ playbook }) {
    const problems = checkPlaybook(playbook); need(!problems.length, problems.join(' '));
    this.state.playbook = structuredClone(playbook);
    for (const l of this.state.leads) { const was = l.stage; this.settle(l); if (l.stage !== was) this.plan(l); }
    this.onChange();
  }
}
