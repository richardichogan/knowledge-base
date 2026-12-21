-- chat-page-budget: under context selection, automatic background retrieval and recalled past chats are optional page
-- content. When they do not fit in the page budget left by the document in view and the content always sent with it,
-- recalled chats and then retrieval items are left out lowest-ranked first (ai/contextBuilder.ts fitBackground;
-- docs/specs/athena-context-management.md §8). This text tells the model so; a JSON fact after it counts what was
-- left out and names the searches that find it. Without it, nothing is left out and the document gives way instead.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'b3f0d1a6-5c4e-4b8a-9e27-7d1c2f8a4e90'::uuid, 'instruction', $prompt$Some automatic background matches from the knowledge base or from past chats were left out of this request to keep it within its budget; the fact below counts them. You have not seen them, so do not guess what they say or conclude that nothing related exists. If your answer depends on related material beyond what is in front of you, search for it with the tools named in searchWith.$prompt$, 'feature', 'chat-page-budget', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='chat-page-budget')
ON CONFLICT (id) DO NOTHING;
