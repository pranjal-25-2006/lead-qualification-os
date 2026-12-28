// The only ways an agent can change anything. Claude and the scripted agent use the same tools,
// and each tool checks its own rules, so a persuasive customer cannot talk the agent past them.

import { evaluate, describe } from './score.js';
import { openSlots, spread, slotText } from './calendar.js';
import { tidy } from './understand.js';

const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const str = description => ({ type: 'string', description });

export const toolList = [
  { name: 'record_answer', description: 'Save one thing the customer has told you. Call it once per answer, as soon as you learn it, and again if they change it. Returns the updated score.', inputSchema: obj({
    field: str('Field id from the playbook.'),
    value: str('money: a plain number of dollars. months: a number of months from today. choice: an option id. place: the name of the town or area. Use "unsure" if the customer says they do not know.'),
    quote: str("The customer's own words this comes from, copied exactly."),
  }) },
  { name: 'find_visit_times', description: 'Look up open times for a visit. Only works for a qualified lead.', inputSchema: obj({ on_or_after: str('Optional date as YYYY-MM-DD.') }, []) },
  { name: 'book_visit', description: 'Book or move the visit to a time returned by find_visit_times.', inputSchema: obj({ slot: str('The slot id returned by find_visit_times.') }) },
  { name: 'cancel_visit', description: 'Cancel the booked visit at the request of the customer.', inputSchema: obj({}) },
  { name: 'pause_until_later', description: 'Stop follow-ups and check in again after some days, when the customer says the timing is wrong.', inputSchema: obj({ days: { type: 'number', description: 'Days to wait, 1 to 365.' }, reason: str('Why, in a few words.') }) },
  { name: 'hand_to_person', description: 'Pass the conversation to a member of staff, for complaints, requests for a person, or questions you cannot answer.', inputSchema: obj({ reason: str('What the person needs to know, in one sentence.') }) },
];

function parseValue(field, raw) {
  const v = tidy(raw ?? '');
  if (/^(unsure|not sure|unknown)$/i.test(v)) return { unsure: true };
  if (field.type === 'choice') {
    const o = field.options.find(o => o.id === v || o.label.toLowerCase() === v.toLowerCase());
    if (!o) throw new Error(`Use one of: ${field.options.map(o => o.id).join(', ')}.`);
    return { value: o.id };
  }
  if (field.type === 'place') {
    if (!v) throw new Error('Give the name of the area.');
    return { value: field.accepts.find(a => a.toLowerCase() === v.toLowerCase()) ?? v.slice(0, 60) };
  }
  const n = Number(v.replace(/[$,\s]/g, ''));
  if (!v || !Number.isFinite(n) || n < 0 || n > 1e8) throw new Error('Give a plain number.');
  return { value: n };
}

export function setFact(ws, lead, fieldId, raw, quote, by) {
  const field = ws.state.playbook.fields.find(f => f.id === fieldId);
  if (!field) throw new Error(`Unknown field. Use one of: ${ws.state.playbook.fields.map(f => f.id).join(', ')}.`);
  const fact = { ...parseValue(field, raw), quote, by, at: ws.now() };
  if (by === 'agent') {
    const q = tidy(quote ?? '').toLowerCase();
    const source = q && [...lead.log].reverse().find(m => m.kind === 'in' && tidy(m.text).toLowerCase().includes(q));
    if (!source) throw new Error('That quote is not in anything the customer wrote. Copy their exact words, or ask them.');
    fact.source = source.id;
  }
  const before = lead.facts[field.id], same = before && before.value === fact.value && !!before.unsure === !!fact.unsure;
  lead.facts[field.id] = fact;
  if (!same) ws.event(lead, `${field.label}: ${describe(field, fact)}`, by);
  return field;
}

// Returns a run(name, input) function bound to one lead. Failures come back as text the agent can act on.
export function toolRunner(ws, lead, alive = () => true) {
  const book = ws.state.playbook;
  const can = {
    record_answer({ field, value, quote }) {
      setFact(ws, lead, field, value, quote, 'agent');
      const e = evaluate(book, lead.facts);
      return { saved: true, score: e.score, pass_mark: book.threshold, status: e.status, still_unknown: e.missing.map(f => f.id) };
    },
    find_visit_times({ on_or_after } = {}) {
      const e = evaluate(book, lead.facts);
      if (e.status !== 'qualified') throw new Error(`This lead is not qualified yet (${e.score} of ${book.threshold} points). Do not offer a visit.`);
      let slots = openSlots(book, ws.taken(lead), ws.now());
      if (on_or_after) { const [y, m, d] = on_or_after.split('-').map(Number), from = new Date(y, m - 1, d).getTime(); if (from) slots = slots.filter(s => s >= from); }
      const picks = spread(slots);
      if (!picks.length) throw new Error('No open times in that range.');
      lead.offered = picks;
      return { times: picks.map(s => ({ slot: String(s), text: slotText(s) })) };
    },
    book_visit({ slot }) {
      const e = evaluate(book, lead.facts);
      if (e.status !== 'qualified' && !lead.booking) throw new Error('Only a qualified lead can book a visit.');
      ws.placeBooking(lead, Number(slot), 'agent');
      return { booked: slotText(Number(slot)) };
    },
    cancel_visit() {
      if (!lead.booking) throw new Error('There is no visit to cancel.');
      ws.dropBooking(lead, 'agent');
      return { cancelled: true };
    },
    pause_until_later({ days, reason }) {
      const n = Math.round(Number(days));
      if (!(n >= 1 && n <= 365)) throw new Error('Days must be between 1 and 365.');
      lead.pause = { days: n, reason: tidy(reason).slice(0, 200) };
      ws.event(lead, `Paused for ${n} days: ${lead.pause.reason}`, 'agent');
      return { paused: true };
    },
    hand_to_person({ reason }) {
      lead.flag = tidy(reason).slice(0, 200) || 'The customer asked for a person';
      lead.handing = true;
      ws.event(lead, `Handed to the team: ${lead.flag}`, 'agent');
      return { handed_over: true };
    },
  };
  return (name, input) => {
    if (!alive()) return { error: 'A person has taken over this conversation. Stop here.' };
    if (!Object.hasOwn(can, name)) return { error: 'Unknown tool.' };
    try { return can[name](input ?? {}); } catch (e) { return { error: e.message }; }
  };
}
