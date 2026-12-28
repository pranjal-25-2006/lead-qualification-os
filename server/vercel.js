// The API as one Vercel function, for the public demo. `npm run build:vercel` bundles this file; the pages are served as static files.
import { createApp } from './app.js';
import { SharedDatabase } from './shared.js';
import { emptyState } from '../public/core/workspace.js';
import { scriptedAgent } from '../public/core/scripted.js';

async function start(url) {
  process.env.TZ = 'America/Toronto'; // the demo business's own time zone. Vercel runs in UTC and does not let a project set TZ.
  const database = new SharedDatabase(url);
  try { await database.open(); } catch (e) { await database.pool.end(); throw e; }
  return createApp({ database, state: emptyState(), agent: scriptedAgent, demo: true, shared: { address: req => String(req.headers['x-real-ip'] || 'unknown') } });
}

let ready;
export default async function handler(req, res) {
  const fail = (status, error) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error })); };
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) return fail(503, 'No database is connected yet. Add Neon to this project in Vercel under Storage, then redeploy.');
  try {
    // Started once per copy of the function and kept between requests. A failed start is tried again on the next one.
    ready ??= start(url).catch(e => { ready = undefined; throw e; });
    (await ready).server.emit('request', req, res);
  } catch (e) {
    console.error(e);
    fail(500, 'The demo could not start. Try again in a moment.');
  }
}
