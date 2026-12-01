CREATE TABLE IF NOT EXISTS bluesky_reply_scans (
  account_did TEXT PRIMARY KEY,
  activated_at TIMESTAMPTZ NOT NULL,
  scanned_through TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS bluesky_reply_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_did TEXT NOT NULL,
  source_uri TEXT NOT NULL,
  source_cid TEXT NOT NULL,
  root_uri TEXT NOT NULL,
  root_cid TEXT NOT NULL,
  source_author_did TEXT NOT NULL,
  source_author_handle TEXT NOT NULL,
  source_text TEXT NOT NULL,
  source_record JSONB NOT NULL DEFAULT '{}',
  source_context JSONB NOT NULL DEFAULT '[]',
  source_created_at TIMESTAMPTZ NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('reply', 'discovery')),
  discovery_run_id UUID REFERENCES bluesky_discovery_runs(id),
  copy TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'preparing' CHECK (status IN ('preparing', 'draft', 'approved', 'rejected', 'sent')),
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_did, source_uri)
);

CREATE TABLE IF NOT EXISTS bluesky_reply_editors (
  draft_id UUID NOT NULL REFERENCES bluesky_reply_drafts(id) ON DELETE CASCADE,
  editor_id UUID NOT NULL,
  registration_id UUID NOT NULL,
  owner_id TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (draft_id, editor_id)
);

CREATE TABLE IF NOT EXISTS bluesky_discovery_posts (
  run_id UUID NOT NULL REFERENCES bluesky_discovery_runs(id) ON DELETE CASCADE,
  uri TEXT NOT NULL,
  cid TEXT NOT NULL,
  author_did TEXT NOT NULL,
  author_handle TEXT NOT NULL,
  text TEXT NOT NULL,
  record JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL,
  likes INTEGER NOT NULL,
  replies INTEGER NOT NULL,
  reposts INTEGER NOT NULL,
  PRIMARY KEY (run_id, uri)
);
