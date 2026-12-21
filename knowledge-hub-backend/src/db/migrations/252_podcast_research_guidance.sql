INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '83ba9914-85fb-4ac3-928d-4ad3ffdad52a'::uuid, 'instruction', $guidance$Microsoft Copilot agents digital workers identity accountability oversight enterprise
Microsoft AI governance responsible AI code of conduct regulation enterprise
Microsoft OpenAI AI provider dependency concentration risk sovereignty lock-in
Microsoft 365 Copilot enterprise adoption value pricing licensing operating model$guidance$,
  'feature', 'podcast-research-searches', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-research-searches');

UPDATE athena_memories
SET content = content || E'\n' || 'Do not invent omissions or speaker names.'
WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-coverage-summary'
  AND position('Do not invent omissions or speaker names.' in content)=0;
