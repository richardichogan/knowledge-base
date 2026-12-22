-- What Athena has actually read in a chat, written by the server from tool results at the end of each turn and
-- kept across turns, so a claim to have read something can be checked against evidence instead of history.
-- One row per chat and item; deleted with the chat. Items that were only found, never read, are not stored.
CREATE TABLE IF NOT EXISTS ai_chat_read_record (
  session_id UUID NOT NULL REFERENCES ai_chat_sessions(id) ON DELETE CASCADE,
  item_kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  title TEXT,
  project_id TEXT,
  completeness TEXT NOT NULL CHECK (completeness IN ('full','partial','preview','digest')),
  unit TEXT NOT NULL CHECK (unit IN ('chars','items')),
  amount_read BIGINT,
  total BIGINT,
  ranges JSONB NOT NULL DEFAULT '[]',
  version TEXT,
  stamp_source TEXT,
  stamp_key TEXT,
  stamp TEXT,
  tool TEXT NOT NULL,
  first_read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_turn_id TEXT,
  PRIMARY KEY (session_id, item_kind, item_id)
);
CREATE INDEX IF NOT EXISTS ai_chat_read_record_recent_idx ON ai_chat_read_record(session_id, last_read_at DESC);
