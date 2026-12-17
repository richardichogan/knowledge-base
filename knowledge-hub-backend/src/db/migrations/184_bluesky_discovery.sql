CREATE TABLE IF NOT EXISTS bluesky_discovery_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_did TEXT NOT NULL,
  since_at TIMESTAMPTZ NOT NULL,
  until_at TIMESTAMPTZ NOT NULL,
  queries JSONB NOT NULL,
  query_index INTEGER NOT NULL DEFAULT 0,
  cursor TEXT,
  status TEXT NOT NULL CHECK (status IN ('running','completed','failed','blocked')),
  error TEXT,
  blocked_revision INTEGER,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bluesky_discovery_accounts (
  account_did TEXT NOT NULL,
  subject_did TEXT NOT NULL,
  run_id UUID NOT NULL REFERENCES bluesky_discovery_runs(id),
  handle TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','irrelevant','already_following','following','followed','uncertain')),
  reason TEXT,
  evidence JSONB NOT NULL DEFAULT '[]',
  follow_uri TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_did, subject_did)
);
CREATE INDEX IF NOT EXISTS bluesky_discovery_accounts_run ON bluesky_discovery_accounts(run_id, updated_at DESC);
