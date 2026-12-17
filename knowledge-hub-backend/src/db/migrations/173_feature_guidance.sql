ALTER TABLE athena_memories DROP CONSTRAINT IF EXISTS athena_memories_scope_type_check;
ALTER TABLE athena_memories ADD CONSTRAINT athena_memories_scope_type_check
  CHECK (scope_type IN ('global', 'persona', 'project', 'output', 'agent', 'feature'));

ALTER TABLE athena_memory_drafts DROP CONSTRAINT IF EXISTS athena_memory_drafts_scope_type_check;
ALTER TABLE athena_memory_drafts ADD CONSTRAINT athena_memory_drafts_scope_type_check
  CHECK (scope_type IN ('global', 'persona', 'project', 'output', 'agent', 'feature'));

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('f7684d37-b883-4fdb-8f8e-d45d1ced756b', 'instruction',
  'Choose timely, credible articles where the user has a distinct practitioner view. Avoid near-duplicate stories. The angle should express their point of view, not summarise the article.',
  'feature', 'discover-picks', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
