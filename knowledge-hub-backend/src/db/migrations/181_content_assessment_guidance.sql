INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('f7689c51-32d8-4353-b1f2-4c33bb6c0181', 'instruction',
  'Be sceptical: 85+ only for a clear, fresh angle on genuinely significant news.',
  'feature', 'content-assessment', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
