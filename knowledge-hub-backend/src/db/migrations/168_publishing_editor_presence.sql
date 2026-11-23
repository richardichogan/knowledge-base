CREATE TABLE IF NOT EXISTS publishing_editor_presence (
  topic_id UUID NOT NULL REFERENCES publishing_topics(id) ON DELETE CASCADE,
  draft_id UUID NOT NULL REFERENCES publishing_drafts(id) ON DELETE CASCADE,
  editor_id UUID NOT NULL,
  registration_id UUID NOT NULL,
  owner_id TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (draft_id, editor_id)
);
