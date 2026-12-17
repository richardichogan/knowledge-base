INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('b84f5805-f3a0-4519-ac9c-9b201f100176', 'instruction',
  'Give it a light twist in the user''s own voice: plain-speaking, pragmatic enterprise-IT judgement, mildly sceptical of hype, with occasional understated wit.',
  'feature', 'short-social-drafting', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
