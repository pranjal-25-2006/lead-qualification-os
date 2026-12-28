// Storage in Postgres (Neon). The running server keeps its workspace in memory and writes every change here.
// Writes queue up in the background; flush() waits until everything so far is safely stored.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';

const hash = s => createHash('sha256').update(s).digest('hex');
const pause = ms => new Promise(r => setTimeout(r, ms));
const time = ms => new Date(ms).toISOString(), ms = date => date.getTime();
const AGENT_KEYS = ['asked', 'asks', 'offered', 'pause', 'quiet', 'locked'];
// Postgres refuses NUL characters and broken emoji halves, both of which a customer can send.
const toJson = rows => JSON.stringify(rows, (k, v) => typeof v === 'string' ? v.toWellFormed().replaceAll('\0', '') : v);

export class Superseded extends Error { constructor() { super('Another Foyer server has taken over this database.'); } }

export class Database {
  constructor(url, { schema = 'foyer', log = console.error, onSuperseded = () => {}, retry = 500 } = {}) {
    if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error('The schema name may only use a-z, 0-9 and _.');
    const target = new URL(url);
    // Neon's strings say sslmode=require. Ask for the strict check, which its certificates pass.
    if (target.searchParams.get('sslmode') === 'require') target.searchParams.set('sslmode', 'verify-full');
    this.pool = new pg.Pool({ connectionString: target.href, max: 3, keepAlive: true, connectionTimeoutMillis: 15_000, query_timeout: 30_000 });
    this.pool.on('connect', c => c.on('error', () => {})); // a drop in mid-query also rejects that query, which is where it is handled
    this.pool.on('error', e => log('Database connection dropped:', e.message)); // Neon sleeps when idle; the next query reconnects
    Object.assign(this, { schema, log, onSuperseded, retry, state: null, wanted: 0, stored: 0, waiting: [], running: false, closed: false });
    this.saved = new Map(); // lead id -> what was last written, so only changes are sent
    this.shared = '';
    this.tokens = new Map(); // kept in memory so customers polling a chat do not keep the database awake
  }

  // SET LOCAL lasts for one transaction, which is what Neon's pooled connections need.
  async transaction(work) {
    const c = await this.pool.connect();
    let broken;
    try {
      await c.query(`BEGIN; SET LOCAL search_path TO "${this.schema}"`);
      const r = await work(c);
      await c.query('COMMIT');
      return r;
    } catch (e) { broken = await c.query('ROLLBACK').then(() => undefined, err => err); throw e; }
    finally { c.release(broken); }
  }

  // Creates the tables if needed, takes over from any server still running, and returns the stored state or null.
  async open() {
    const read = await this.transaction(async c => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`foyer:${this.schema}`]);
      await c.query(`CREATE SCHEMA IF NOT EXISTS "${this.schema}"`);
      await c.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
      const epoch = (await c.query(`INSERT INTO settings VALUES ('epoch', '1') ON CONFLICT (key) DO UPDATE SET value = to_jsonb((settings.value)::int + 1) RETURNING value`)).rows[0].value;
      const out = { epoch };
      for (const [t, order] of [['settings', 'key'], ['leads', 'created_at, id'], ['messages', 'lead_id, position'], ['answers', 'field'], ['visits', 'start_at'], ['follow_ups', 'due_at'], ['blocked_slots', 'start_at'], ['chat_tokens', 'token_hash']]) out[t] = (await c.query(`SELECT * FROM ${t} ORDER BY ${order}`)).rows;
      return out;
    });
    this.epoch = read.epoch;
    for (const t of read.chat_tokens) this.tokens.set(t.token_hash, t.lead_id);
    const setting = Object.fromEntries(read.settings.map(r => [r.key, r.value]));
    if (!setting.playbook) return null;
    const by = Object.fromEntries(['messages', 'answers', 'visits', 'follow_ups'].map(t => [t, Map.groupBy(read[t], r => r.lead_id)]));
    const leads = read.leads.map(r => {
      const visit = by.visits.get(r.id)?.[0], next = by.follow_ups.get(r.id)?.[0];
      return {
        id: r.id, name: r.name, contact: r.contact, channel: r.channel, createdAt: ms(r.created_at), stage: r.stage, mode: r.mode,
        optedOut: r.opted_out, flag: r.flag, note: r.note, ...r.agent_state,
        facts: Object.fromEntries((by.answers.get(r.id) ?? []).map(a => [a.field, { ...(a.unsure ? { unsure: true } : { value: a.value }), quote: a.quote, by: a.recorded_by, at: ms(a.at), ...(a.source_message && { source: a.source_message }) }])),
        log: (by.messages.get(r.id) ?? []).map(m => ({ id: m.id, at: ms(m.at), kind: m.kind, by: m.sent_by ?? undefined, text: m.body, ...(m.failed && { failed: true }) })),
        booking: visit ? { start: ms(visit.start_at), by: visit.booked_by, bookedAt: ms(visit.booked_at) } : null,
        followUp: next ? { kind: next.kind, at: ms(next.due_at), ...(next.step !== null && { step: next.step }) } : null,
      };
    });
    for (const l of leads) this.saved.set(l.id, this.picture(l));
    return { v: 1, offset: setting.offset, seq: setting.seq, playbook: setting.playbook, leads, blocked: read.blocked_slots.map(r => ms(r.start_at)) };
  }

  /* ---------- Writing ---------- */
  save(state) { this.state = state; this.wanted++; if (!this.running) { this.running = true; queueMicrotask(() => this.pump()); } }
  flush() {
    if (this.lost) return Promise.reject(this.lost);
    return this.stored >= this.wanted ? Promise.resolve() : new Promise((resolve, reject) => this.waiting.push({ upTo: this.wanted, resolve, reject }));
  }
  fail(e) { for (const w of this.waiting.splice(0)) w.reject(e); }
  async pump() {
    let failures = 0;
    while (this.stored < this.wanted && !this.closed) {
      const upTo = this.wanted;
      try {
        await this.write(this.state);
        this.stored = upTo; failures = 0;
        this.waiting = this.waiting.filter(w => w.upTo > upTo || w.resolve());
      } catch (e) {
        this.fail(e);
        if (e instanceof Superseded) { this.lost = e; this.closed = true; this.onSuperseded(e); break; }
        this.log('Could not save, trying again:', e.message);
        await pause(Math.min(this.retry * 2 ** failures++, 30_000)); // nothing is lost: the next try writes everything still unsaved
      }
    }
    this.running = false;
  }
  picture(l) { return { json: JSON.stringify(l), messages: l.log.map(m => JSON.stringify(m)) }; }

  async write(state) {
    // Everything is copied to plain rows before the first await, so changes made meanwhile go in the next write.
    const changed = [], ids = new Set();
    for (const l of state.leads) { ids.add(l.id); const p = this.picture(l), old = this.saved.get(l.id); if (old?.json !== p.json) changed.push({ l, p, old }); }
    const gone = [...this.saved.keys()].filter(id => !ids.has(id));
    const shared = JSON.stringify([state.offset, state.seq, state.playbook, state.blocked]);
    if (!changed.length && !gone.length && shared === this.shared) return;
    const rows = {
      leads: changed.map(({ l }) => ({ id: l.id, name: l.name, contact: l.contact, channel: l.channel, created_at: time(l.createdAt), stage: l.stage, mode: l.mode, opted_out: l.optedOut, flag: l.flag, note: l.note, agent_state: Object.fromEntries(AGENT_KEYS.map(k => [k, l[k]])) })),
      messages: changed.flatMap(({ l, p, old }) => l.log.flatMap((m, i) => old?.messages[i] === p.messages[i] ? [] : [{ id: m.id, lead_id: l.id, position: i, at: time(m.at), kind: m.kind, sent_by: m.by ?? null, body: m.text, failed: !!m.failed }])),
      answers: changed.flatMap(({ l }) => Object.entries(l.facts).map(([field, f]) => ({ lead_id: l.id, field, value: f.unsure ? null : f.value, unsure: !!f.unsure, quote: f.quote ?? null, source_message: f.source ?? null, recorded_by: f.by, at: time(f.at) }))),
      visits: changed.filter(({ l }) => l.booking).map(({ l }) => ({ lead_id: l.id, start_at: time(l.booking.start), booked_by: l.booking.by, booked_at: time(l.booking.bookedAt) })),
      follow_ups: changed.filter(({ l }) => l.followUp).map(({ l }) => ({ lead_id: l.id, due_at: time(l.followUp.at), kind: l.followUp.kind, step: l.followUp.step ?? null })),
      settings: ['offset', 'seq', 'playbook'].map(key => ({ key, value: state[key] })),
      blocked_slots: state.blocked.map(s => ({ start_at: time(s) })),
    };
    const json = Object.fromEntries(Object.entries(rows).map(([t, r]) => [t, toJson(r)])), changedIds = changed.map(({ l }) => l.id);
    await this.transaction(async c => {
      // The epoch goes up whenever a server starts, so an older server that is still running cannot overwrite newer data.
      if (!(await c.query(`UPDATE settings SET value = value WHERE key = 'epoch' AND value = to_jsonb($1::int)`, [this.epoch])).rowCount) throw new Superseded();
      const insert = (t, conflict = '') => rows[t].length && c.query(`INSERT INTO ${t} SELECT * FROM jsonb_populate_recordset(NULL::${t}, $1) ${conflict}`, [json[t]]);
      const update = columns => 'DO UPDATE SET ' + columns.split(' ').map(x => `${x} = excluded.${x}`).join(', ');
      await insert('settings', `ON CONFLICT (key) ${update('value')}`);
      await c.query('DELETE FROM blocked_slots'); await insert('blocked_slots');
      if (gone.length) await c.query('DELETE FROM leads WHERE id = ANY($1)', [gone]);
      if (!changed.length) return;
      await insert('leads', `ON CONFLICT (id) ${update('name contact channel stage mode opted_out flag note agent_state')}`);
      await insert('messages', `ON CONFLICT (id) ${update('failed')}`);
      // Old visits go first, so two leads can swap times in one save.
      for (const t of ['answers', 'visits', 'follow_ups']) { await c.query(`DELETE FROM ${t} WHERE lead_id = ANY($1)`, [changedIds]); await insert(t); }
    });
    for (const id of gone) { this.saved.delete(id); for (const [t, lead] of this.tokens) if (lead === id) this.tokens.delete(t); }
    for (const { l, p } of changed) this.saved.set(l.id, p);
    this.shared = shared;
  }

  // True the first time an id is seen. Messaging providers often deliver the same webhook twice.
  firstSeen(externalId) { return this.transaction(async c => (await c.query('INSERT INTO inbound_seen (external_id) VALUES ($1) ON CONFLICT DO NOTHING', [hash(externalId)])).rowCount === 1); }
  async saveChatToken(token, leadId) {
    await this.flush(); // the token points at the lead, so the lead has to be there first
    await this.transaction(c => c.query('INSERT INTO chat_tokens VALUES ($1, $2)', [hash(token), leadId]));
    this.tokens.set(hash(token), leadId);
  }
  leadForToken(token) { return this.tokens.get(hash(token)) ?? null; }
  async close() {
    if (!this.lost) await Promise.race([this.flush(), pause(8000)]).catch(e => this.log('Last save failed:', e.message));
    this.closed = true;
    await this.pool.end();
  }
}
