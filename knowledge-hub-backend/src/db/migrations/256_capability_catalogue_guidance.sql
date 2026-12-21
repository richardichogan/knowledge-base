-- The capability catalogue's direction moves out of code into settings. The catalogue lists every permitted
-- capability by name, grouped by area; load_tools supplies the full schema, including the description, for the next round.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '5c0f3b8e-2d4a-4f61-9a7c-8e1b6d2f4a93'::uuid, 'instruction', $prompt$Interpret the request from its meaning, conversation history and application state, including negation and corrections. No keyword selects a tool for you.
Choose tools only when needed. A mention of editing, a document, a diagram or a source is not an instruction to act or a restriction to that collection.
The catalogue lists every permitted capability by name, grouped by area. An entry marked [loaded] has its full schema supplied. For any other entry call load_tools (with several candidates together when unsure which fits); it supplies the full schema, including the description, so you can invoke the tool in the next round.
Every listed entry is available. Never tell the user you cannot do something, or cannot do it from this turn, because its schema is not loaded yet.
Loading a capability does not execute it, authorise a write, create a tag or create an approval task. Existing action and preview safeguards still apply.
For an explicit user-imposed collection, date or workstream boundary, declare retrievalScope through load_tools before retrieving. Do not declare a hard boundary merely because a collection was mentioned.
Preserve explicit constraints on retries. Use per-query filters for intermediate lookups in a broader comparison. Do not silently widen an explicit boundary after an empty result.$prompt$, 'feature', 'chat-capability-catalogue', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='chat-capability-catalogue')
ON CONFLICT (id) DO NOTHING;
