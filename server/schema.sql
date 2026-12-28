-- Runs at every start, inside this app's own schema, so it can share a Neon database with other projects.
CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS leads (
  id text PRIMARY KEY, name text NOT NULL, contact text NOT NULL, channel text NOT NULL, created_at timestamptz NOT NULL,
  stage text NOT NULL, mode text NOT NULL CHECK (mode IN ('agent', 'human')), opted_out boolean NOT NULL, flag text, note text NOT NULL,
  agent_state jsonb NOT NULL -- what was last asked, times offered, pauses
);
CREATE INDEX IF NOT EXISTS leads_contact ON leads (channel, contact);
CREATE TABLE IF NOT EXISTS messages (
  id text PRIMARY KEY, lead_id text NOT NULL REFERENCES leads ON DELETE CASCADE, position integer NOT NULL,
  at timestamptz NOT NULL, kind text NOT NULL CHECK (kind IN ('in', 'out', 'event')), sent_by text, body text NOT NULL, failed boolean NOT NULL,
  UNIQUE (lead_id, position)
);
CREATE TABLE IF NOT EXISTS answers (
  lead_id text NOT NULL REFERENCES leads ON DELETE CASCADE, field text NOT NULL, value jsonb, unsure boolean NOT NULL,
  quote text, source_message text, recorded_by text NOT NULL, at timestamptz NOT NULL, PRIMARY KEY (lead_id, field)
);
-- UNIQUE start_at: even a bug in the app cannot double-book a visit.
CREATE TABLE IF NOT EXISTS visits (
  lead_id text PRIMARY KEY REFERENCES leads ON DELETE CASCADE, start_at timestamptz NOT NULL UNIQUE, booked_by text NOT NULL, booked_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS follow_ups (
  lead_id text PRIMARY KEY REFERENCES leads ON DELETE CASCADE, due_at timestamptz NOT NULL, kind text NOT NULL, step integer
);
CREATE INDEX IF NOT EXISTS follow_ups_due ON follow_ups (due_at);
CREATE TABLE IF NOT EXISTS blocked_slots (start_at timestamptz PRIMARY KEY);
CREATE TABLE IF NOT EXISTS inbound_seen (external_id text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS chat_tokens (token_hash text PRIMARY KEY, lead_id text NOT NULL REFERENCES leads ON DELETE CASCADE);
