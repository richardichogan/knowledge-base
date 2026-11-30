CREATE TABLE IF NOT EXISTS discover_new_watchlist_drafts (
  owner_id TEXT PRIMARY KEY,
  token UUID NOT NULL,
  creation_token UUID NOT NULL,
  lease_until TIMESTAMPTZ NOT NULL,
  draft JSONB,
  sequence BIGINT NOT NULL DEFAULT 0 CHECK (sequence >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
