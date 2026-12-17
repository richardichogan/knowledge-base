CREATE TABLE IF NOT EXISTS discover_watchlist_drafts (
  watchlist_id UUID PRIMARY KEY REFERENCES discover_watchlists(id) ON DELETE CASCADE,
  token UUID NOT NULL,
  lease_until TIMESTAMPTZ NOT NULL,
  draft JSONB,
  revision INTEGER NOT NULL CHECK (revision > 0),
  sequence BIGINT NOT NULL DEFAULT 0 CHECK (sequence >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS discover_watchlist_creations (
  token UUID PRIMARY KEY,
  config JSONB NOT NULL,
  watchlist_id UUID NOT NULL REFERENCES discover_watchlists(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
