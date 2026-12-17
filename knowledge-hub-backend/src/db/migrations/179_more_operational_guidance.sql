INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES
  ('db62f164-c0bb-44f1-9647-41e01a7fa179', 'instruction',
   'Choose drafts with a distinct, credible argument, timeliness and a clear practitioner point of view. Avoid near-duplicates and prefer variety across destinations when quality is similar.',
   'feature', 'publishing-picks', 'active', 'manual'),
  ('6128d12a-af21-4f4a-9a05-4e517d6fa179', 'instruction',
   'Give each reason in one plain UK English sentence, at most 30 words, naming the measure it moves and why this week. Never start with "This move". Write message drafts as the user in warm, brief, specific UK English.',
   'feature', 'goals-brief', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
