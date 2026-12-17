CREATE TABLE IF NOT EXISTS athena_memory_drafts (
  memory_id uuid PRIMARY KEY REFERENCES athena_memories(id) ON DELETE CASCADE,
  token uuid NOT NULL,
  content text NOT NULL,
  scope_type text NOT NULL CHECK (scope_type IN ('global', 'persona', 'project', 'output', 'agent')),
  scope_value text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  sequence bigint NOT NULL CHECK (sequence > 0),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);
