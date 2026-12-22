-- chat-tool-result-placeholder: once a chat turn's tool results are over the page budget, an earlier result the model
-- has already seen in full is sent in later calls as a placeholder naming the tool and its arguments, so the model can
-- call it again (ai/toolResultBudget.ts; docs/specs/athena-context-management.md §5 item 4 and §8). This text is the
-- placeholder's note; {{tool}} is the tool's name and {{tokens}} the size of the result it stands for. Without it,
-- nothing is replaced.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '4cecb6a4-13f5-476e-88e0-0b92629596a7'::uuid, 'instruction', $prompt$This earlier result of {{tool}} (about {{tokens}} tokens) was shown to you in full earlier in this turn and is left out here to keep the request small. If you need its content again, call {{tool}} with these arguments rather than relying on your recollection of it.$prompt$, 'feature', 'chat-tool-result-placeholder', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='chat-tool-result-placeholder')
ON CONFLICT (id) DO NOTHING;
