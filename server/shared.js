// The database for a public demo that runs as short-lived copies, such as Vercel functions, instead of one long-running server.
// Any copy may answer the next request, so each one checks that its memory is current, and changes happen one at a time under a lock.
import { readFileSync } from 'node:fs';
import { Database } from './database.js';
import { seedState } from '../public/core/seed.js';

const today = () => new Date().toLocaleDateString('sv'); // in the business's time zone, like the rest of the engine

export class SharedDatabase extends Database {
  queue = Promise.resolve();
  epoch = null; // the stored version that this copy's memory matches

  async open() {
    await this.transaction(async c => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`foyer:${this.schema}`]);
      await c.query(`CREATE SCHEMA IF NOT EXISTS "${this.schema}"`);
      await c.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
      await c.query(`INSERT INTO settings VALUES ('epoch', '1') ON CONFLICT DO NOTHING`);
    });
  }
  // Nothing is written in the background here: turn() stores the result before anyone is told about it.
  save(state) { this.state = state; }
  async flush() {}

  // Runs one request against current data. A request that changes something commits before turn() resolves, or fails as a whole.
  turn(ws, changes, work) {
    const run = this.queue.then(() => this.answer(ws, changes, work));
    this.queue = run.catch(() => {});
    return run;
  }
  async answer(ws, changes, work) {
    const due = () => ws.state.leads.some(l => l.followUp && l.followUp.at <= ws.now());
    if (!changes) {
      const now = await this.version(this.pool, `"${this.schema}".`);
      if (now.day === today()) {
        if (now.epoch !== this.epoch) await this.transaction(async c => { await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY'); await this.reload(ws, c, (await this.version(c)).epoch); });
        if (!due()) return work();
      }
    }
    try {
      return await this.transaction(async c => {
        await c.query("SET LOCAL lock_timeout = '10s'; SET LOCAL idle_in_transaction_session_timeout = '20s'");
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`foyer:${this.schema}`]);
        this.client = c;
        const now = await this.version(c);
        if (now.epoch !== this.epoch) await this.reload(ws, c, now.epoch);
        if (now.day !== today()) { // each day starts from the original demo
          ws.state = await seedState(Date.now(), ws.state.seq);
          await c.query(`INSERT INTO settings VALUES ('demo_day', to_jsonb($1::text)) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [today()]);
        } else await ws.tick();
        const result = await work();
        if (await this.write(ws.state)) this.epoch = (await c.query(`UPDATE settings SET value = to_jsonb(value::int + 1) WHERE key = 'epoch' RETURNING value`)).rows[0].value;
        return result;
      });
    } catch (e) { this.epoch = null; throw e; } // memory may be ahead of what is stored, so read it again next time
    finally { this.client = null; }
  }
  async version(c, prefix = '') {
    const { epoch, demo_day: day } = Object.fromEntries((await c.query(`SELECT key, value FROM ${prefix}settings WHERE key IN ('epoch', 'demo_day')`)).rows.map(r => [r.key, r.value]));
    return { epoch, day };
  }
  async reload(ws, c, epoch) {
    const state = await this.load(c);
    if (state) { ws.state = state; this.shared = this.sharedPart(state); }
    this.epoch = epoch;
  }
}
