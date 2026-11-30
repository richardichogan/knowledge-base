-- Preserve existing records and their scopes; new categories are opt-in.
ALTER TABLE athena_memories DROP CONSTRAINT IF EXISTS athena_memories_kind_check;
ALTER TABLE athena_memories ADD CONSTRAINT athena_memories_kind_check
  CHECK (kind IN ('instruction', 'example', 'profile', 'memory', 'rule'));
ALTER TABLE athena_memories ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;
