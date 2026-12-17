INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES
  ('afcb95cc-53fc-474b-95f5-f565ca4c0180', 'instruction',
   'For each goal, write one or two plain UK English sentences, at most 45 words, describing what moved and what slipped this week.',
   'feature', 'goals-scorecard', 'active', 'manual'),
  ('b8a567b0-23c4-476d-812b-387b94430180', 'instruction',
   'Write each promise follow-up as the user: warm, brief, UK English. For the user''s promise, suggest a message delivering or confirming it; for theirs, a light check-in.',
   'feature', 'meeting-preparation', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
