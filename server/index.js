import { Database } from './database.js';
import { createApp } from './app.js';
import { webhookDelivery } from './deliver.js';
import { emptyState } from '../public/core/workspace.js';
import { seedState } from '../public/core/seed.js';
import { scriptedAgent } from '../public/core/scripted.js';

const env = process.env;
const port = Number(env.PORT || 4300), host = env.HOST || '127.0.0.1', password = env.ADMIN_PASSWORD || '';
const stop = m => { console.error(m); process.exit(1); };
if (!['127.0.0.1', '::1', 'localhost'].includes(host) && password.length < 10) stop('To listen beyond this computer, set ADMIN_PASSWORD to at least 10 characters.');
if (env.OUTBOUND_WEBHOOK_URL && !env.WEBHOOK_SECRET) stop('OUTBOUND_WEBHOOK_URL also needs WEBHOOK_SECRET, so the receiver can check the messages are yours.');

const demo = env.DEMO !== '0';
if (!env.DATABASE_URL) stop('Set DATABASE_URL to your Neon connection string. Copy .env.example to .env and paste it there.');
const database = new Database(env.DATABASE_URL, { schema: env.DATABASE_SCHEMA || 'foyer', onSuperseded: e => stop(e.message) });
const state = await database.open().catch(e => stop(`Could not open the database: ${e.message}`)) ?? (demo ? await seedState() : emptyState());

const wanted = env.AGENT || (env.ANTHROPIC_API_KEY ? 'claude' : 'scripted');
if (!['claude', 'scripted'].includes(wanted)) stop('AGENT must be claude or scripted.');
const model = env.CLAUDE_MODEL || 'claude-opus-5-6';
const agent = wanted === 'claude' ? (await import('./claude-agent.js')).claudeAgent({ model }) : scriptedAgent;

const app = createApp({
  database, state, agent, agentName: wanted === 'claude' ? 'claude' : 'scripted', password, demo,
  webhookSecret: env.WEBHOOK_SECRET || '', trustProxy: env.TRUST_PROXY === '1',
  deliver: env.OUTBOUND_WEBHOOK_URL ? webhookDelivery({ url: env.OUTBOUND_WEBHOOK_URL, secret: env.WEBHOOK_SECRET }) : undefined,
});
app.server.listen(port, host, () => console.log(`Foyer is running at http://${host}:${port}
  agent:    ${wanted === 'claude' ? model : 'scripted, no AI key needed'}
  messages: ${env.OUTBOUND_WEBHOOK_URL ? 'sent to your webhook' : 'simulated, nothing leaves this computer'}
  database: ${new URL(env.DATABASE_URL).hostname}
  data:     ${demo ? 'demo leads on first run (DEMO=0 to start empty)' : 'live'}`));
app.ws.resume().catch(console.error);
for (const s of ['SIGINT', 'SIGTERM']) process.once(s, async () => { app.stop(); await database.close(); process.exit(0); });
