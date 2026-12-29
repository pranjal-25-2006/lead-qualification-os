// The HTTP server: team API, live updates, the public chat, signed webhooks and static files.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Workspace, COMMANDS, CHANNELS } from '../public/core/workspace.js';
import { seedState } from '../public/core/seed.js';
import { evaluate, describe } from '../public/core/score.js';
import { Sessions, RateLimit, verify, newToken } from './security.js';

const ROOT = fileURLToPath(new URL('../public/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
class Refuse extends Error { constructor(status, message) { super(message); this.status = status; } }

// shared: for a public demo without a sign-in, run as short-lived copies over a SharedDatabase. { address(req) } names the visitor.
export function createApp({ database, state, agent, agentName = 'scripted', deliver, password = '', webhookSecret = '', demo = false, trustProxy = false, shared = null, log = console.error }) {
  const live = new Set();
  let queued = false;
  // A message is stored before it is sent, so a crash can never send it twice.
  const storeThenSend = deliver && (async (lead, message) => { await database.flush(); await deliver(lead, message); });
  const ws = new Workspace({ state, agent, deliver: storeThenSend, onChange() {
    database.save(ws.state);
    if (!queued) { queued = true; setImmediate(() => { queued = false; for (const r of live) r.write('data: changed\n\n'); }); }
  } });
  database.save(ws.state);
  const sessions = new Sessions(password), logins = new RateLimit(8, 10 * 6e4), chats = new RateLimit(30, 6e4), newChats = new RateLimit(5, 60 * 6e4), changes = new RateLimit(60, 6e4);
  const stored = p => p.catch(e => { log(e); throw new Refuse(503, 'The database did not answer. Your change is kept and will be saved when it is back.'); });
  // Work that goes on after the reply. A shared copy may be stopped once it has replied, so there it is finished first.
  const background = p => { const done = p.catch(e => log(e)); return shared ? done : undefined; };

  const cookie = req => /(?:^|;\s*)foyer=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  const ip = req => shared ? shared.address(req) : (trustProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
  const team = req => {
    if (shared) return;
    if (password) { if (!sessions.valid(cookie(req))) throw new Refuse(401, 'Please sign in.'); }
    // No password means local use only. Checking Host stops other websites reaching it through DNS tricks.
    else if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')) throw new Refuse(403, 'Set ADMIN_PASSWORD to use Foyer from another address.');
  };
  const sameSite = req => {
    const o = req.headers.origin;
    if (o && new URL(o).host !== req.headers.host) throw new Refuse(403, 'That request came from another site.');
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new Refuse(415, 'Send JSON.');
  };
  async function body(req) {
    if (req.text !== undefined) return req.text;
    let size = 0; const parts = [];
    for await (const c of req) { if ((size += c.length) > 256_000) throw new Refuse(413, 'That is too large.'); parts.push(c); }
    return Buffer.concat(parts).toString('utf8');
  }
  const json = text => { try { const v = JSON.parse(text || '{}'); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch {} throw new Refuse(400, 'Send a JSON object.'); };
  const send = (res, status, data, headers = {}) => {
    let out = Buffer.from(JSON.stringify(data));
    const zip = out.length > 4000 && /\bgzip\b/.test(res.req.headers['accept-encoding'] ?? '');
    if (zip) out = gzipSync(out);
    const reply = () => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...(zip && { 'content-encoding': 'gzip' }), ...headers }); res.end(out); };
    if (res.held) res.held = reply; else reply();
  };
  // In a shared copy, each request that touches the workspace waits its turn, and its reply is held until the change is stored.
  async function inTurn(req, res, work) {
    if (!shared || req.url.startsWith('/api/health')) return work();
    const change = req.method === 'POST';
    if (change) { if (!changes.allow(ip(req))) throw new Refuse(429, 'Too many changes at once. Wait a minute.'); req.text = await body(req); }
    res.held = () => {};
    try { await database.turn(ws, change, work); const reply = res.held; res.held = null; reply(); }
    finally { res.held = null; }
  }
  const snapshot = () => ({ state: ws.state, busy: [...ws.busy], now: ws.now(), agent: agentName, demo, login: !!password, open: !!shared, zone: Intl.DateTimeFormat().resolvedOptions().timeZone });

  const chatView = id => {
    const l = ws.lead(id);
    return { name: l.name, business: ws.state.playbook.business, typing: ws.busy.has(id), ...(shared && { every: 6000 }), messages: l.log.filter(m => m.kind !== 'event').map(m => ({ from: m.kind === 'in' ? 'me' : 'them', text: m.text, at: m.at })) };
  };
  const chatLead = req => {
    const id = database.leadForToken(String(req.headers.authorization ?? '').replace(/^Bearer /, ''));
    if (!id) throw new Refuse(401, 'This chat has ended.');
    return id;
  };

  const routes = {
    'GET /api/health': (req, res) => send(res, 200, { ok: true }),
    'POST /api/login': async (req, res) => {
      sameSite(req);
      if (!logins.allow(ip(req))) throw new Refuse(429, 'Too many tries. Wait ten minutes.');
      const token = sessions.login(json(await body(req)).password);
      if (!token) throw new Refuse(401, 'That password is not right.');
      const secure = trustProxy && req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      send(res, 200, { ok: true }, { 'set-cookie': `foyer=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${secure}` });
    },
    'POST /api/logout': (req, res) => { sameSite(req); sessions.logout(cookie(req)); send(res, 200, { ok: true }, { 'set-cookie': 'foyer=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' }); },
    'GET /api/state': (req, res) => { team(req); send(res, 200, snapshot()); },
    'GET /api/events': (req, res) => {
      team(req);
      if (shared) { res.writeHead(204); return res.end(); } // no lasting connections: the page checks for news itself
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      res.write(': connected\n\n'); live.add(res);
      const beat = setInterval(() => res.write(': still here\n\n'), 25_000);
      res.on('close', () => { clearInterval(beat); live.delete(res); });
    },
    'GET /api/leads.csv': (req, res) => {
      team(req);
      // A leading = + - @ would run as a formula in a spreadsheet, so it is quoted off.
      const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
      const p = ws.state.playbook, rows = [['Name', 'Contact', 'Channel', 'Stage', 'Score', ...p.fields.map(f => f.label), 'Visit', 'Note']];
      for (const l of ws.state.leads) rows.push([l.name, l.contact, l.channel, l.stage, evaluate(p, l.facts).score, ...p.fields.map(f => l.facts[f.id] ? describe(f, l.facts[f.id]) : ''), l.booking ? new Date(l.booking.start).toISOString() : '', l.note]);
      res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="leads.csv"', 'cache-control': 'no-store' });
      res.end(rows.map(r => r.map(cell).join(',')).join('\r\n'));
    },

    // What a customer sees at /chat.html. A random token ties the browser to its own conversation only.
    'POST /api/chat/start': async (req, res) => {
      sameSite(req);
      const { name, contact, message } = json(await body(req));
      if (!String(name ?? '').trim() || !String(message ?? '').trim()) throw new Refuse(400, 'Add your name and a message.');
      if (!newChats.allow(ip(req))) throw new Refuse(429, 'Too many new chats. Try again in an hour.');
      const id = await ws.addLead({ name, contact, channel: 'Website' }), token = newToken();
      await stored(database.saveChatToken(token, id));
      await background(ws.receive({ id, text: message }));
      await stored(database.flush());
      send(res, 201, { token, ...chatView(id) });
    },
    'GET /api/business': (req, res) => send(res, 200, { name: ws.state.playbook.business }),
    'GET /api/chat': (req, res) => send(res, 200, chatView(chatLead(req))),
    'POST /api/chat': async (req, res) => {
      sameSite(req);
      const id = chatLead(req), { text } = json(await body(req));
      if (!String(text ?? '').trim()) throw new Refuse(400, 'Write a message first.');
      if (!chats.allow(id)) throw new Refuse(429, 'Slow down a little, then try again.');
      await background(ws.receive({ id, text }));
      await stored(database.flush());
      send(res, 202, chatView(id));
    },

    // Messages from WhatsApp, Instagram, SMS or a form, forwarded by the provider or an automation.
    'POST /hooks/inbound': async (req, res) => {
      const raw = await body(req);
      if (!verify(webhookSecret, req.headers['x-foyer-timestamp'], raw, req.headers['x-foyer-signature'])) throw new Refuse(401, 'The signature does not match.');
      const m = json(raw);
      if (![m.id, m.from, m.text].every(v => typeof v === 'string' && v.trim()) || !CHANNELS.includes(m.channel)) throw new Refuse(400, `Needs id, from, text and a channel (${CHANNELS.join(', ')}).`);
      if (!await stored(database.firstSeen(`${m.channel}:${m.id}`))) return send(res, 200, { duplicate: true });
      const from = m.from.trim().slice(0, 120);
      const id = ws.state.leads.findLast(l => l.channel === m.channel && l.contact === from)?.id ?? await ws.addLead({ name: String(m.name || from), contact: from, channel: m.channel });
      await background(ws.receive({ id, text: m.text })); // answer the provider now, the customer when the agent is ready
      await stored(database.flush());
      send(res, 202, { lead: id });
    },
  };

  async function command(req, res, name) {
    team(req); sameSite(req);
    if (![...COMMANDS, ...(demo ? ['resetDemo'] : [])].includes(name) || (name === 'advance' && !demo)) throw new Refuse(404, 'Unknown command.');
    const args = json(await body(req));
    let result;
    try { if (name === 'resetDemo') { ws.state = await seedState(Date.now(), ws.state.seq); ws.onChange(); } else result = await ws[name](args); }
    catch (e) { if (e instanceof TypeError || e?.code) throw e; throw new Refuse(400, e.message); }
    await stored(database.flush());
    send(res, 200, { result: result ?? null, ...snapshot() });
  }

  async function file(req, res, path) {
    if (path === '/') path = '/index.html';
    const full = normalize(join(ROOT, path));
    if (!full.startsWith(ROOT) || full.split(sep).some(p => p.startsWith('.')) || !TYPES[extname(full)]) throw new Refuse(404, 'Not found.');
    let data; try { data = await readFile(full); } catch { throw new Refuse(404, 'Not found.'); }
    if (extname(full) === '.html') data = String(data).replace('data-backend="browser"', 'data-backend="server"');
    res.writeHead(200, { 'content-type': TYPES[extname(full)], 'content-security-policy': path === '/chat.html' ? CSP.replace("frame-ancestors 'none'", 'frame-ancestors *') : CSP, // the website widget shows the chat page in a frame
      'cache-control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  const server = createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer');
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname), key = `${req.method} ${path}`;
      if (Object.hasOwn(routes, key)) return key === 'GET /api/events' ? routes[key](req, res) : await inTurn(req, res, () => routes[key](req, res));
      const c = /^POST \/api\/commands\/(\w+)$/.exec(key);
      if (c) return await inTurn(req, res, () => command(req, res, c[1]));
      if ((req.method === 'GET' || req.method === 'HEAD') && !path.startsWith('/api/')) return await file(req, res, path);
      throw new Refuse(404, 'Not found.');
    } catch (e) {
      const status = e.status ?? (e instanceof URIError ? 400 : 500);
      if (status === 500) log(e);
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'Something went wrong on the server.' : e.message }); else res.end();
    }
  });
  let ticking = false;
  const timer = shared ? null : setInterval(() => { if (!ticking) { ticking = true; ws.tick().catch(e => log(e)).finally(() => { ticking = false; }); } }, 15_000);
  timer?.unref();
  server.on('close', () => clearInterval(timer));
  return { server, ws, stop() { for (const r of live) r.end(); server.close(); server.closeAllConnections(); } };
}
