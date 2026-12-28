CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL, channel TEXT NOT NULL, created_at INTEGER NOT NULL,
  stage TEXT NOT NULL, mode TEXT NOT NULL CHECK (mode IN ('agent', 'human')), opted_out INTEGER NOT NULL, flag TEXT, note TEXT NOT NULL,
  agent_state TEXT NOT NULL -- JSON: what was last asked, times offered, pauses
) STRICT;
CREATE INDEX IF NOT EXISTS leads_contact ON leads (channel, contact);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE, position INTEGER NOT NULL,
  at INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('in', 'out', 'event')), sent_by TEXT, body TEXT NOT NULL, failed INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX IF NOT EXISTS messages_lead ON messages (lead_id, position);
CREATE TABLE IF NOT EXISTS answers (
  lead_id TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE, field TEXT NOT NULL, value TEXT, unsure INTEGER NOT NULL,
  quote TEXT, source_message TEXT, recorded_by TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (lead_id, field)
) STRICT;
-- UNIQUE start_at: even a bug in the app cannot double-book a visit.
CREATE TABLE IF NOT EXISTS visits (
  lead_id TEXT PRIMARY KEY REFERENCES leads (id) ON DELETE CASCADE, start_at INTEGER NOT NULL UNIQUE, booked_by TEXT NOT NULL, booked_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS follow_ups (
  lead_id TEXT PRIMARY KEY REFERENCES leads (id) ON DELETE CASCADE, due_at INTEGER NOT NULL, kind TEXT NOT NULL, step INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS follow_ups_due ON follow_ups (due_at);
CREATE TABLE IF NOT EXISTS blocked_slots (start_at INTEGER PRIMARY KEY) STRICT;
CREATE TABLE IF NOT EXISTS inbound_seen (external_id TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS chat_tokens (token_hash TEXT PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE) STRICT;
