INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('75c9a53f-68a7-42d7-ae2d-2b12cb2e0182', 'instruction',
  'Be selective: propose only changes that clearly help.',
  'feature', 'plan-review', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
