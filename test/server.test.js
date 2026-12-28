import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { Database } from '../server/database.js';
import { createApp } from '../server/app.js';
import { claudeAgent } from '../server/claude-agent.js';
import { webhookDelivery } from '../server/deliver.js';
import { sign, verify } from '../server/security.js';
import { emptyState } from '../public/core/workspace.js';
import { seedState } from '../public/core/seed.js';

const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
async function start(t, options = {}) {
  const database = new Database(':memory:'), app = createApp({ database, state: emptyState(), demo: true, log() {}, ...options }), url = await listen(app.server);
  t.after(() => { app.stop(); database.close(); });
  const post = (path, body, headers = {}) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { app, url, post, database };
}
const until = async check => { for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 20)); } assert.fail('Timed out'); };

test('everything survives a restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'foyer-')); t.after(() => rmSync(dir, { recursive: true }));
  const state = await seedState(); state.leads[0].facts.scope.note = undefined;
  const a = new Database(join(dir, 'x.db')); a.save(state); a.close();
  const b = new Database(join(dir, 'x.db')), back = b.load(); b.close();
  const plain = s => { const c = JSON.parse(JSON.stringify(s)); c.leads.sort((x, y) => x.id.localeCompare(y.id)); c.blocked.sort(); return c; };
  assert.deepEqual(plain(back), plain({ ...state, seq: state.seq }));
});
test('the database itself refuses a double booking', async () => {
  const db = new Database(':memory:'), state = await seedState(), [a, b] = state.leads.filter(l => l.booking);
  b.booking.start = a.booking.start;
  assert.throws(() => db.save(state), /UNIQUE/); assert.equal(db.load(), null); db.close();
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
