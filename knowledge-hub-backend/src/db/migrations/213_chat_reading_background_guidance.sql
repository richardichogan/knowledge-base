INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT guidance.id, 'instruction', guidance.content, 'feature', guidance.scope_value, 'active', 'manual'
FROM (VALUES
  ('1e818d4a-1127-4e10-8fbd-76380e9b9bbf'::uuid,
   $prompt$Preserve concrete facts, conflicts and useful record IDs for original-source retrieval. Do not infer lessons or article contents from titles, or treat operational notifications as substantive findings.$prompt$,
   'chat-structured-reading'),
  ('1928d055-60f0-4fe5-b5c4-57d041e75b53'::uuid,
   $prompt$These earlier requests are still being worked on separately; their replies will appear when they finish. Don't redo them. If the user asks about one, say it's still going and what it's doing.$prompt$,
   'chat-background-tasks')
) AS guidance(id, content, scope_value)
WHERE NOT EXISTS (
  SELECT 1
  FROM athena_memories existing
  WHERE existing.kind = 'instruction'
    AND existing.scope_type = 'feature'
    AND existing.scope_value = guidance.scope_value
)
ON CONFLICT (id) DO NOTHING;
