-- One row per transcript file. The filename is the meeting's identity: a file is imported once and its note is never overwritten.
CREATE TABLE IF NOT EXISTS meeting_transcript_imports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filename TEXT NOT NULL UNIQUE,
  content_hash TEXT NOT NULL,
  source_path TEXT NOT NULL,
  transcript_text TEXT NOT NULL DEFAULT '',
  source_modified_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'imported', 'failed')),
  note_id UUID,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
