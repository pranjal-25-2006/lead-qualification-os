import test from 'node:test';
import assert from 'node:assert/strict';
import { Workspace } from '../public/core/workspace.js';
import { evaluate } from '../public/core/score.js';
import { defaultPlaybook, checkPlaybook } from '../public/core/playbook.js';
import { readMoney, readMonths, readAll, wants } from '../public/core/understand.js';
import { metrics, scoreSpread } from '../public/core/metrics.js';
import { toolRunner } from '../public/core/tools.js';
import { zoneShift } from '../public/zone.js';

const START = new Date(2027, 2, 1, 10, 0).getTime(); // a Monday morning
const make = (extra = {}) => new Workspace({ clock: () => START, ...extra });
const said = l => l.log.filter(m => m.kind === 'out').map(m => m.text);
async function chat(ws, ...lines) { const id = await ws.addLead({ name: 'Ana Silva', contact: 'ana@example.com', channel: 'SMS', message: lines[0] }); for (const t of lines.slice(1)) await ws.receive({ id, text: t }); return ws.lead(id); }
const GOOD = ['Full remodel in Toronto, we own it, 50k'];

test('reads money the way people write it', () => {
  for (const [t, v] of [['around 45k', 45000], ['$30,000 tops', 30000], ['30-40k', 30000], ['35 to 45k', 35000], ['40 grand', 40000]]) assert.equal(readMoney(t, false)?.value, v, t);
  assert.equal(readMoney('about 40', true).value, 40000);
  for (const t of ['in 3 months', 'we have 2 kids', 'at 11 am', 'built in 1998']) assert.equal(readMoney(t, false), null, t);
});
test('reads start dates', () => {
  for (const [t, v] of [['asap', 0], ['next month', 1], ['in 3 months', 3], ['a couple of months', 2], ['in June', 3], ['no rush', 18]]) assert.equal(readMonths(t, true, START)?.value, v, t);
  assert.equal(readMonths('you may call me', false, START), null);
});
test('"do not own" is not read as owning', () => {
  assert.equal(readAll(defaultPlaybook, "we don't own the place", 'owner', START).find(f => f.field === 'owner').value, 'renter');
  assert.equal(readAll(defaultPlaybook, 'We don’t own it', null, START).find(f => f.field === 'owner').value, 'renter');
});
test('only a real opt-out counts as stop', () => {
  assert.ok(wants.stop('STOP')); assert.ok(wants.stop('stop messaging me')); assert.ok(!wants.stop('We want to stop the leak'));
});

test('a good lead is qualified, booked and reminded', async () => {
  const ws = make(), l = await chat(ws, ...GOOD);
  assert.equal(l.stage, 'qualified'); assert.equal(l.offered.length, 3);
  await ws.receive({ id: l.id, text: 'the third one' });
  assert.equal(l.stage, 'booked'); assert.equal(l.followUp.kind, 'reminder');
});
test('hard rules beat a high score', async () => {
  const l = await chat(make(), 'Full remodel, 90k, asap, but we rent in Toronto');
  assert.equal(l.stage, 'lost'); assert.equal(l.followUp, null); assert.match(said(l).at(-1), /owner/);
});
test('stops asking once the pass mark is out of reach', async () => {
  const l = await chat(make(), 'Just a repaint', '3k');
  assert.equal(l.stage, 'nurture'); assert.equal(l.followUp.kind, 'check-in');
});
test('two people cannot book the same time', async () => {
  const ws = make(), a = await chat(ws, ...GOOD), b = await chat(ws, ...GOOD), slot = a.offered[0];
  ws.book({ id: a.id, start: slot });
  assert.throws(() => ws.book({ id: b.id, start: slot }), /already taken/);
  await ws.receive({ id: b.id, text: 'first one' });
  assert.notEqual(b.booking?.start, slot);
});
test('a visit can be moved and cancelled by chat', async () => {
  const ws = make(), l = await chat(ws, ...GOOD, 'first'), was = l.booking.start;
  await ws.receive({ id: l.id, text: 'Can we move it to Friday at 11am?' });
  assert.notEqual(l.booking.start, was); assert.equal(new Date(l.booking.start).getDay(), 5);
  await ws.receive({ id: l.id, text: 'please cancel' });
  assert.equal(l.booking, null); assert.equal(l.stage, 'nurture');
});

test('follow-ups go out on schedule, then stop', async () => {
  const ws = make(), l = await chat(ws, 'Hello, anyone there?');
  await ws.advance({ hours: 24 * 14 });
  assert.equal(l.log.filter(m => m.by === 'follow-up').length, 3); assert.equal(l.stage, 'nurture');
  for (const m of l.log.filter(m => m.by === 'follow-up')) { const h = new Date(m.at).getHours(); assert.ok(h >= 9 && h < 18); }
});
test('a reply cancels the waiting follow-up; "stop" ends them all', async () => {
  const ws = make(), l = await chat(ws, 'Hello, anyone there?');
  await ws.receive({ id: l.id, text: 'STOP' });
  assert.equal(l.followUp, null);
  const n = said(l).length;
  await ws.advance({ hours: 24 * 60 }); await ws.receive({ id: l.id, text: 'hello?' });
  assert.equal(said(l).length, n); assert.ok(l.flag);
  await assert.rejects(ws.reply({ id: l.id, text: 'hi' }), /no more messages/);
});

test('tools refuse what a model must not do', async () => {
  const ws = make(), l = await chat(ws, 'Hi, I want a new kitchen'), run = toolRunner(ws, l);
  assert.match(run('find_visit_times', {}).error, /not qualified/);
  assert.match(run('book_visit', { slot: String(START + 864e5) }).error, /qualified/);
  assert.match(run('record_answer', { field: 'budget', value: '90000', quote: 'my budget is 90k' }).error, /quote/);
  assert.match(run('constructor', {}).error, /Unknown/);
  assert.equal(l.facts.budget, undefined);
});
test('if the agent fails, the customer still gets an answer and the team can see why', async () => {
  const l = await chat(make({ agent: async () => { throw new Error('overloaded'); } }), 'Hi, I want a new kitchen');
  assert.equal(said(l).length, 1); assert.ok(l.log.some(m => m.kind === 'event' && /overloaded/.test(m.text)));
});
test('taking over while the agent is writing discards its reply', async () => {
  let release; const ws = make({ agent: () => new Promise(r => { release = r; }) });
  const id = await ws.addLead({ name: 'Ana' }), job = ws.receive({ id, text: 'Hello' });
  await new Promise(r => setImmediate(r));
  ws.setMode({ id, mode: 'human' }); release('Too late'); await job;
  assert.equal(said(ws.lead(id)).length, 0);
});
test('quick messages are answered in order', async () => {
  const ws = make(), id = await ws.addLead({ name: 'Ana' });
  await Promise.all([ws.receive({ id, text: 'Full remodel' }), ws.receive({ id, text: '50k budget' })]);
  assert.equal(ws.lead(id).facts.budget.value, 50000); assert.equal(said(ws.lead(id)).length, 2);
});
test('the playbook is checked before it is saved', () => {
  const p = structuredClone(defaultPlaybook); assert.deepEqual(checkPlaybook(p), []);
  p.fields[0].weight = 50; assert.match(checkPlaybook(p)[0], /130/);
  assert.throws(() => make().savePlaybook({ playbook: p }));
});
test('an unknown must-know answer never qualifies', () => {
  const e = evaluate(defaultPlaybook, { scope: { value: 'full' }, budget: { value: 90000 }, timeline: { value: 1 }, area: { value: 'Toronto' }, owner: { unsure: true } });
  assert.ok(e.score >= 65); assert.equal(e.status, 'unclear');
});
test('choosing a time that has just gone leads to fresh times, never the same one', async () => {
  const ws = make(), a = await chat(ws, ...GOOD), b = await chat(ws, ...GOOD), slot = b.offered[1];
  ws.book({ id: a.id, start: slot });
  await ws.receive({ id: b.id, text: 'the second one works' });
  assert.equal(b.booking, null); assert.ok(b.offered.length && !b.offered.includes(slot)); assert.match(said(b).at(-1), /not available/);
});
test('a follow-up to a qualified lead always offers times that are still open', async () => {
  const ws = make(), l = await chat(ws, ...GOOD);
  await ws.advance({ hours: 24 * 4 + 1 });
  await ws.receive({ id: l.id, text: 'the first one' });
  assert.equal(l.stage, 'booked'); assert.ok(l.booking.start > ws.now());
});

test('dashboard numbers agree with each other and with the leads', async () => {
  let t = START - 40 * 864e5; const ws = new Workspace({ clock: () => t });
  await chat(ws, ...GOOD, 'next month', 'The first one please'); // before the period
  t = START;
  const won = await chat(ws, ...GOOD, 'next month', 'The first one please'); ws.setStage({ id: won.id, stage: 'won' });
  await chat(ws, 'We rent and want a full remodel'); await chat(ws, 'Hello, anyone there?');
  const m = metrics(ws.state, START, { days: 30 });
  assert.deepEqual([m.now.enquiries, m.now.qualified, m.now.visits, m.now.value], [3, 1, 1, 50000]);
  assert.deepEqual(m.funnel.map(f => f[1]), [3, 2, 1, 1, 1]); assert.equal(m.wonValue, 50000);
  assert.equal(m.perDay.length, 30); assert.equal(m.perDay.at(-1).running, 50000);
  const last = m.perDay.at(-1); assert.equal(last.qualified + last.open + last.closed, last.enquiries);
  assert.equal(m.heat.flat().reduce((a, b) => a + b), 3); assert.deepEqual(m.reasons, [['Renting', 1]]);
  assert.equal(metrics(ws.state, START, { channel: 'Email' }).now.enquiries, 0);
  assert.equal(scoreSpread(ws.state.playbook, ws.state.leads).reduce((a, b) => a + b), 3);
});
test('a won lead gets no more automatic messages', async () => {
  const ws = make(), l = await chat(ws, ...GOOD, 'next month', 'The third one please');
  assert.equal(l.followUp.kind, 'reminder'); ws.setStage({ id: l.id, stage: 'won' }); assert.equal(l.followUp, null); assert.equal(l.stage, 'won');
});

test('screens show the business\'s clock from any time zone, and send back the real time', () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone === 'Asia/Kolkata' ? 'America/Toronto' : 'Asia/Kolkata', { shown, real } = zoneShift(zone);
  const at = Date.UTC(2027, 2, 14, 12, 34, 56, 789), text = (t, timeZone) => new Date(t).toLocaleString('en-US', { timeZone });
  assert.equal(text(shown(at)), text(at, zone)); assert.equal(real(shown(at)), at);
  assert.equal(zoneShift(Intl.DateTimeFormat().resolvedOptions().timeZone), null);
});
