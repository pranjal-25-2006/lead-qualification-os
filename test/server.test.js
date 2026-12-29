import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { Database, Superseded } from '../server/database.js';
import { SharedDatabase } from '../server/shared.js';
import { createApp } from '../server/app.js';
import { claudeAgent } from '../server/claude-agent.js';
import { webhookDelivery } from '../server/deliver.js';
import { sign, verify } from '../server/security.js';
import { emptyState } from '../public/core/workspace.js';
import { seedState } from '../public/core/seed.js';

const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
// Each test gets its own schema in a real Postgres, removed afterwards.
const DB = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/postgres';
const freshSchema = () => 'foyer_test_' + randomBytes(6).toString('hex');
async function open(t, schema = freshSchema(), options = {}) {
  const db = new Database(DB, { schema, log() {}, retry: 10, ...options }), state = await db.open();
  t.after(async () => { await db.close(); });
  return { db, state, schema };
}
async function drop(t, schema) { t.after(async () => { const d = new Database(DB, { log() {} }); await d.pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await d.pool.end(); }); }
async function start(t, options = {}) {
  const { db: database, schema } = await open(t); await drop(t, schema);
  const app = createApp({ database, state: emptyState(), demo: true, log() {}, ...options }), url = await listen(app.server);
  t.after(() => app.stop());
  const post = (path, body, headers = {}) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { app, url, post, database };
}
const until = async check => { for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 20)); } assert.fail('Timed out'); };

const plain = s => { const c = JSON.parse(JSON.stringify(s)); c.leads.sort((x, y) => x.id.localeCompare(y.id)); c.blocked.sort(); return c; };
test('everything survives a restart', async t => {
  const a = await open(t); await drop(t, a.schema); assert.equal(a.state, null);
  const state = await seedState(); a.db.save(state); await a.db.flush();
  assert.deepEqual(plain((await open(t, a.schema)).state), plain(state));
});
test('later changes, deletions and swapped visits are stored', async t => {
  const { db, schema } = await open(t); await drop(t, schema);
  const state = await seedState(); db.save(state); await db.flush();
  const [a, b] = state.leads.filter(l => l.booking); [a.booking.start, b.booking.start] = [b.booking.start, a.booking.start];
  a.log.at(-1).failed = true; a.log.push({ id: 'new', at: 1e12, kind: 'in', text: 'One more' }); a.facts = {}; state.leads.splice(state.leads.findIndex(l => !l.booking), 1);
  db.save(state); await db.flush();
  assert.deepEqual(plain((await open(t, schema)).state), plain(state));
});
test('the database itself refuses a double booking', async t => {
  const { db, schema } = await open(t); await drop(t, schema);
  const state = await seedState(), [a, b] = state.leads.filter(l => l.booking); b.booking.start = a.booking.start;
  db.save(state); await assert.rejects(db.flush(), /unique/);
  assert.equal((await open(t, schema)).state, null); // nothing was half-written
});
test('text that Postgres cannot store does not block saving', async t => {
  const { db, schema } = await open(t); await drop(t, schema);
  const state = await seedState(); state.leads[0].note = 'a\0b\ud83d'; db.save(state); await db.flush();
  assert.equal((await open(t, schema)).state.leads.find(l => l.id === state.leads[0].id).note, 'ab\ufffd');
});
test('a server that has been replaced cannot overwrite the new one', async t => {
  let told; const old = await open(t, undefined, { onSuperseded: e => { told = e; } }); await drop(t, old.schema);
  const state = await seedState(); old.db.save(state); await old.db.flush();
  const next = await open(t, old.schema);
  state.leads[0].note = 'stale'; old.db.save(state); await assert.rejects(old.db.flush(), Superseded); assert.ok(told);
  next.state.leads[0].note = 'fresh'; next.db.save(next.state); await next.db.flush();
  assert.equal((await open(t, old.schema)).state.leads.find(l => l.id === next.state.leads[0].id).note, 'fresh');
});
test('a dropped connection loses nothing', async t => {
  const { db, schema } = await open(t); await drop(t, schema);
  const state = await seedState(); db.save(state); await db.flush();
  const killer = new Database(DB, { log() {} }); t.after(() => killer.pool.end());
  await killer.pool.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE $1 AND pid <> pg_backend_pid() AND datname = current_database() AND state = $2', [`%${schema}%save_changes%`, 'idle']);
  state.leads[0].note = 'after the drop'; db.save(state);
  await until(() => db.flush().then(() => true, () => false));
  assert.equal((await open(t, schema)).state.leads.find(l => l.id === state.leads[0].id).note, 'after the drop');
});
test('leads can be added and answered through the API', async t => {
  const { post, url } = await start(t);
  const r = await (await post('/api/commands/addLead', { name: 'Ana', message: 'Full remodel in Toronto, we own it, 50k' })).json();
  assert.equal(r.state.leads[0].stage, 'qualified');
  assert.equal((await post('/api/commands/addLead', { name: ' ' })).status, 400);
  assert.equal((await post('/api/commands/placeBooking', {})).status, 404);
  assert.equal((await post('/api/commands/constructor', {})).status, 404);
  assert.match(await (await fetch(url + '/api/leads.csv')).text(), /"Ana"/);
});
test('CSV cells cannot run as formulas', async t => {
  const { post, url } = await start(t); await post('/api/commands/addLead', { name: '=HYPERLINK("x")' });
  assert.match(await (await fetch(url + '/api/leads.csv')).text(), /"'=HYPERLINK/);
});
test('with a password, nothing is readable before signing in', async t => {
  const { post, url } = await start(t, { password: 'correct horse battery' });
  for (const p of ['/api/state', '/api/events', '/api/leads.csv']) assert.equal((await fetch(url + p)).status, 401, p);
  assert.equal((await post('/api/commands/addLead', { name: 'x' })).status, 401);
  assert.equal((await post('/api/login', { password: 'wrong' })).status, 401);
  const cookie = (await post('/api/login', { password: 'correct horse battery' })).headers.get('set-cookie');
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  const session = { cookie: cookie.split(';')[0] };
  assert.equal((await fetch(url + '/api/state', { headers: session })).status, 200);
  await post('/api/logout', {}, session);
  assert.equal((await fetch(url + '/api/state', { headers: session })).status, 401);
});
test('sign-in tries are limited and other sites are refused', async t => {
  const { post } = await start(t, { password: 'correct horse battery' });
  assert.equal((await post('/api/login', {}, { origin: 'https://evil.example' })).status, 403);
  let last; for (let i = 0; i < 9; i++) last = await post('/api/login', { password: 'no' });
  assert.equal(last.status, 429);
});
test('static files stay inside the public folder', async t => {
  const { url } = await start(t);
  assert.match(await (await fetch(url + '/')).text(), /data-backend="server"/);
  for (const p of ['/..%2fpackage.json', '/%2e%2e/server/index.js', '/core/../../package.json', '/nope.js']) assert.equal((await fetch(url + p)).status, 404, p);
});
test('a customer can chat, and sees only their own conversation', async t => {
  const { post, url, app } = await start(t, { password: 'correct horse battery' });
  const c = await (await post('/api/chat/start', { name: 'Ana', message: 'Full remodel please' })).json(), auth = { authorization: `Bearer ${c.token}` };
  await until(async () => (await (await fetch(url + '/api/chat', { headers: auth })).json()).messages.length === 2);
  const view = await (await fetch(url + '/api/chat', { headers: auth })).json();
  assert.deepEqual(Object.keys(view).sort(), ['business', 'messages', 'name', 'typing']);
  assert.equal((await post('/api/chat', { text: '50k' }, auth)).status, 202);
  await until(() => app.ws.state.leads[0].facts.budget?.value === 50000);
  assert.equal((await fetch(url + '/api/chat', { headers: { authorization: 'Bearer guess' } })).status, 401);
});
test('inbound webhooks need a fresh signature and count once', async t => {
  const secret = 'shh', { post, app } = await start(t, { webhookSecret: secret });
  const hook = (body, at = Date.now(), key = secret) => { const raw = JSON.stringify(body); return post('/hooks/inbound', raw, { 'x-foyer-timestamp': String(at), 'x-foyer-signature': sign(key, at, raw) }); };
  const m = { id: 'a1', from: '+14165550100', name: 'Ana', channel: 'WhatsApp', text: 'New kitchen please' };
  assert.equal((await hook(m, Date.now(), 'wrong')).status, 401);
  assert.equal((await hook(m, Date.now() - 36e5)).status, 401);
  assert.equal((await hook(m)).status, 202); assert.deepEqual(await (await hook(m)).json(), { duplicate: true });
  assert.equal((await hook({ ...m, id: 'a2', text: '50k' })).status, 202);
  await until(() => app.ws.state.leads[0].facts.budget);
  assert.equal(app.ws.state.leads.length, 1);
});
test('outgoing messages are signed and retried, and a failure is shown', async t => {
  const got = []; let fail = 1;
  const target = createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; got.push([req.headers, b]); res.writeHead(fail-- > 0 ? 503 : 200).end(); });
  const url = await listen(target); t.after(() => { target.close(); target.closeAllConnections(); });
  const { post, app } = await start(t, { deliver: webhookDelivery({ url, secret: 'shh', wait: 1 }) });
  await post('/api/commands/addLead', { name: 'Ana', message: 'New kitchen' });
  assert.equal(got.length, 2); const [h, b] = got[1];
  assert.ok(verify('shh', h['x-foyer-timestamp'], b, h['x-foyer-signature'])); assert.equal(got[0][0]['idempotency-key'], h['idempotency-key']);
  fail = 99; await post('/api/commands/receive', { id: app.ws.state.leads[0].id, text: '50k' });
  assert.ok(app.ws.state.leads[0].log.at(-1).failed); assert.match(app.ws.state.leads[0].flag, /delivered/);
});
test('the Claude agent runs our tools through the real SDK', async t => {
  // A stand-in for the API: it records two answers, then replies.
  const asked = [], usage = { input_tokens: 1, output_tokens: 1 };
  const api = createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c; b = JSON.parse(b); asked.push(b);
    const use = (id, input) => ({ type: 'tool_use', id, name: 'record_answer', input });
    const reply = asked.length === 1 ? { stop_reason: 'tool_use', content: [use('t1', { field: 'budget', value: '50000', quote: '50k' }), use('t2', { field: 'area', value: 'Toronto', quote: 'I live in Toronto' })] }
      : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Thanks! Where is the home?' }] };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: b.model, stop_sequence: null, usage, ...reply }));
  });
  const baseURL = await listen(api); t.after(() => { api.close(); api.closeAllConnections(); });
  const { post, app } = await start(t, { agent: claudeAgent({ client: new Anthropic({ apiKey: 'test', baseURL }) }) });
  await post('/api/commands/addLead', { name: 'Ana', message: 'New kitchen, 50k' });
  const l = app.ws.state.leads[0];
  assert.equal(l.facts.budget.value, 50000); assert.equal(l.facts.area, undefined); // the invented quote was refused
  assert.equal(l.log.at(-1).text, 'Thanks! Where is the home?');
  assert.match(JSON.stringify(asked[1].messages.at(-1)), /not in anything the customer wrote/);
  assert.equal(asked[0].tools.length, 6);
});
test('a full save is one call to the database', async t => {
  const { db, schema } = await open(t); await drop(t, schema);
  const calls = [], query = db.pool.query.bind(db.pool); db.pool.query = (...a) => { calls.push(a[0]); return query(...a); };
  db.save(await seedState()); await db.flush();
  assert.equal(calls.length, 1);
});
test('the demo can be reset, and the reset survives a restart', async t => {
  const { post, app, database } = await start(t);
  await post('/api/commands/addLead', { name: 'Extra Person', channel: 'SMS' });
  assert.equal((await post('/api/commands/resetDemo', {})).status, 200);
  assert.ok(app.ws.state.leads.length > 100); assert.ok(!app.ws.state.leads.some(l => l.name === 'Extra Person'));
  assert.equal((await post('/api/commands/resetDemo', {})).status, 200); // twice, over its own data
  assert.deepEqual(plain((await open(t, database.schema)).state), plain(app.ws.state));
  assert.equal((await (await start(t, { demo: false })).post('/api/commands/resetDemo', {})).status, 404);
});
test('only the customer chat may be shown inside another website', async t => {
  const { url } = await start(t, { password: 'correct horse battery' }), policy = async p => (await fetch(url + p)).headers.get('content-security-policy');
  assert.match(await policy('/chat.html'), /frame-ancestors \*/); assert.match(await policy('/'), /frame-ancestors 'none'/); assert.match(await policy('/index.html'), /frame-ancestors 'none'/);
  assert.deepEqual(await (await fetch(url + '/api/business')).json(), { name: 'Marlow Kitchens' });
});

async function copies(t, count) {
  const schema = freshSchema(), list = []; await drop(t, schema);
  for (let i = 0; i < count; i++) {
    const database = new SharedDatabase(DB, { schema, log() {} }); await database.open();
    const app = createApp({ database, state: emptyState(), demo: true, log() {}, shared: { address: () => '1' } }), url = await listen(app.server);
    t.after(async () => { app.stop(); await database.close(); });
    const post = (path, body, headers) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    list.push({ app, database, url, post, state: async () => (await (await fetch(url + '/api/state')).json()).state });
  }
  return list;
}
test('copies of the public demo share one workspace and never lose a change', async t => {
  const [a, b] = await copies(t, 2), [x, y] = await Promise.all([a.state(), b.state()]);
  assert.ok(x.leads.length > 100); assert.deepEqual(plain(x), plain(y));
  const done = await Promise.all([a, b, a, b, a, b].map((c, i) => c.post('/api/commands/addLead', { name: 'Visitor ' + i, message: 'Hi, we want a new kitchen' })));
  assert.ok(done.every(r => r.status === 200));
  const [p, q] = [await a.state(), await b.state()];
  assert.deepEqual(plain(p), plain(q)); assert.equal(p.leads.length, x.leads.length + 6);
  assert.ok(p.leads.filter(l => l.name.startsWith('Visitor')).every(l => l.log.some(m => m.kind === 'out')));
  assert.equal(new Set(p.leads.flatMap(l => l.log.map(m => m.id))).size, p.leads.flatMap(l => l.log).length);
});
test('a customer chat started on one copy goes on at another, with the answer in the reply', async t => {
  const [a, b] = await copies(t, 2);
  const chat = await (await a.post('/api/chat/start', { name: 'Zed', message: 'Hello' })).json(); assert.equal(chat.messages.at(-1).from, 'them');
  const r = await b.post('/api/chat', { text: 'We want a full remodel for 40k' }, { authorization: 'Bearer ' + chat.token });
  assert.equal(r.status, 202); assert.equal((await r.json()).messages.length, 4);
});
test('a failed save in a shared copy changes nothing and says so', async t => {
  const [a] = await copies(t, 1), before = await a.state(), write = a.database.write;
  a.database.write = async () => { throw new Error('gone'); };
  assert.equal((await a.post('/api/commands/addLead', { name: 'Lost' })).status, 500);
  a.database.write = write;
  assert.deepEqual(plain(await a.state()), plain(before));
});
test('the public demo starts over each day', async t => {
  const [a, b] = await copies(t, 2), { length } = (await a.state()).leads;
  await a.post('/api/commands/addLead', { name: 'Yesterday' });
  await a.database.pool.query(`UPDATE "${a.database.schema}".settings SET value = '"2000-01-01"' WHERE key = 'demo_day'`);
  const next = await b.state(); assert.equal(next.leads.length, length); assert.ok(!next.leads.some(l => l.name === 'Yesterday'));
  assert.deepEqual(plain(await a.state()), plain(next));
});
test('the follow-up timer keeps running, also after an error', async t => {
  const { db: database, schema } = await open(t); await drop(t, schema);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const logged = [], app = createApp({ database, state: emptyState(), demo: true, log: e => logged.push(e.message) });
  t.after(() => app.stop());
  let ticks = 0; app.ws.tick = async () => { if (++ticks === 1) throw new Error('first tick failed'); };
  for (let i = 0; i < 3; i++) { t.mock.timers.tick(15_000); await new Promise(r => setImmediate(r)); }
  assert.equal(ticks, 3); assert.deepEqual(logged, ['first tick failed']);
});
