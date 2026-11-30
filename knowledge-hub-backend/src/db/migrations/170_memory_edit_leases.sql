CREATE TABLE IF NOT EXISTS athena_memory_edit_leases (
  token uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('edit', 'turn')),
  memory_id uuid,
  expires_at timestamptz NOT NULL,
  CHECK ((kind = 'edit') = (memory_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS athena_memory_one_editor
  ON athena_memory_edit_leases(memory_id) WHERE kind = 'edit';
