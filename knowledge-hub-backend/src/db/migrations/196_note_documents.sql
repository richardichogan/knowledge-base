-- Migration 196: documents attached to Think notes.
-- A link only: the document stays a single Library record and may sit on several notes.
-- Detaching removes the link, never the document.

CREATE TABLE IF NOT EXISTS note_documents (
  note_id UUID NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  content_item_id UUID NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  attached_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (note_id, content_item_id)
);

CREATE INDEX IF NOT EXISTS idx_note_documents_content_item ON note_documents (content_item_id);
