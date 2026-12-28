import { readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

const hash = s => createHash('sha256').update(s).digest('hex');
const AGENT_KEYS = ['asked', 'asks', 'offered', 'pause', 'quiet', 'locked'];

export class Database {
  constructor(file) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
    this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    this.saved = new Map(); // lead id -> JSON last written, so only changed leads are rewritten
    this.cache = new Map();
  }
  sql(text) { let s = this.cache.get(text); if (!s) this.cache.set(text, s = this.db.prepare(text)); return s; }
  transaction(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = work(); this.db.exec('COMMIT'); return r; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  load() {
    const setting = Object.fromEntries(this.sql('SELECT key, value FROM settings').all().map(r => [r.key, JSON.parse(r.value)]));
    if (!setting.playbook) return null;
    const leads = this.sql('SELECT * FROM leads ORDER BY created_at, rowid').all().map(r => {
      const visit = this.sql('SELECT * FROM visits WHERE lead_id = ?').get(r.id), next = this.sql('SELECT * FROM follow_ups WHERE lead_id = ?').get(r.id);
      const facts = {};
      for (const a of this.sql('SELECT * FROM answers WHERE lead_id = ?').all(r.id)) facts[a.field] = a.unsure
        ? { unsure: true, quote: a.quote, by: a.recorded_by, at: a.at, source: a.source_message ?? undefined }
        : { value: JSON.parse(a.value), quote: a.quote, by: a.recorded_by, at: a.at, source: a.source_message ?? undefined };
      return {
        id: r.id, name: r.name, contact: r.contact, channel: r.channel, createdAt: r.created_at, stage: r.stage, mode: r.mode,
        optedOut: !!r.opted_out, flag: r.flag, note: r.note, ...JSON.parse(r.agent_state), facts,
        log: this.sql('SELECT * FROM messages WHERE lead_id = ? ORDER BY position').all(r.id).map(m => ({ id: m.id, at: m.at, kind: m.kind, by: m.sent_by ?? undefined, text: m.body, ...(m.failed && { failed: true }) })),
        booking: visit ? { start: visit.start_at, by: visit.booked_by, bookedAt: visit.booked_at } : null,
        followUp: next ? { kind: next.kind, at: next.due_at, ...(next.step !== null && { step: next.step }) } : null,
      };
    });
    for (const l of leads) this.saved.set(l.id, JSON.stringify(l));
    return { v: 1, offset: setting.offset, seq: setting.seq, playbook: setting.playbook, leads, blocked: this.sql('SELECT start_at FROM blocked_slots').all().map(r => r.start_at) };
  }

  save(state) {
    const changed = [], ids = new Set();
    for (const l of state.leads) { ids.add(l.id); const json = JSON.stringify(l); if (this.saved.get(l.id) !== json) changed.push([l, json]); }
    const gone = [...this.saved.keys()].filter(id => !ids.has(id));
    this.transaction(() => {
      const put = this.sql('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');
      for (const k of ['offset', 'seq', 'playbook']) put.run(k, JSON.stringify(state[k]));
      this.sql('DELETE FROM blocked_slots').run();
      for (const s of state.blocked) this.sql('INSERT INTO blocked_slots VALUES (?)').run(s);
      for (const id of gone) this.sql('DELETE FROM leads WHERE id = ?').run(id);
      // Free every changed visit first, so two leads can swap times in one save.
      for (const [l] of changed) this.sql('DELETE FROM visits WHERE lead_id = ?').run(l.id);
      for (const [l] of changed) this.writeLead(l);
    });
    for (const id of gone) this.saved.delete(id);
    for (const [l, json] of changed) this.saved.set(l.id, json);
  }

  writeLead(l) {
    const agent = JSON.stringify(Object.fromEntries(AGENT_KEYS.map(k => [k, l[k]])));
    this.sql(`INSERT INTO leads VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO UPDATE SET name=excluded.name, contact=excluded.contact, channel=excluded.channel,
      stage=excluded.stage, mode=excluded.mode, opted_out=excluded.opted_out, flag=excluded.flag, note=excluded.note, agent_state=excluded.agent_state`)
      .run(l.id, l.name, l.contact, l.channel, l.createdAt, l.stage, l.mode, +l.optedOut, l.flag, l.note, agent);
    l.log.forEach((m, i) => this.sql('INSERT INTO messages VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (id) DO UPDATE SET failed = excluded.failed').run(m.id, l.id, i, m.at, m.kind, m.by ?? null, m.text, +!!m.failed));
    this.sql('DELETE FROM answers WHERE lead_id = ?').run(l.id);
    for (const [field, f] of Object.entries(l.facts)) this.sql('INSERT INTO answers VALUES (?,?,?,?,?,?,?,?)').run(l.id, field, f.unsure ? null : JSON.stringify(f.value), +!!f.unsure, f.quote ?? null, f.source ?? null, f.by, f.at);
    if (l.booking) this.sql('INSERT INTO visits VALUES (?,?,?,?)').run(l.id, l.booking.start, l.booking.by, l.booking.bookedAt);
    this.sql('DELETE FROM follow_ups WHERE lead_id = ?').run(l.id);
    if (l.followUp) this.sql('INSERT INTO follow_ups VALUES (?,?,?,?)').run(l.id, l.followUp.at, l.followUp.kind, l.followUp.step ?? null);
  }

  // True the first time an id is seen. Messaging providers often deliver the same webhook twice.
  firstSeen(externalId) { return this.sql('INSERT OR IGNORE INTO inbound_seen VALUES (?, ?)').run(externalId, Date.now()).changes === 1; }
  saveChatToken(token, leadId) { this.sql('INSERT INTO chat_tokens VALUES (?, ?)').run(hash(token), leadId); }
  leadForToken(token) { return this.sql('SELECT lead_id FROM chat_tokens WHERE token_hash = ?').get(hash(token))?.lead_id ?? null; }
  close() { this.db.close(); }
}
