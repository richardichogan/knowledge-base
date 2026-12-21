-- The capability catalogue's direction moves out of code into settings. Entries outside the routed capability
-- areas are now listed compactly, so the direction explains that they are still permitted and loadable.
INSERT INTO athena_memories (id,kind,content,scope_type,scope_value,status,origin)
SELECT gen_random_uuid(),'instruction',
  'Interpret the request from its meaning, conversation history and application state, including negation and corrections. No keyword selects a tool for you.'
  || E'\n' || 'Choose tools only when needed. A mention of editing, a document, a diagram or a source is not an instruction to act or a restriction to that collection.'
  || E'\n' || 'The catalogue lists every permitted capability. An entry marked [loaded] already has its full schema supplied; call load_tools for any other entry, then invoke it in a later round.'
  || E'\n' || 'Entries outside the areas predicted for this request show a short description or only their name. They are equally permitted: load_tools returns the full schema and description. Never say you cannot do something because its entry is short or not loaded.'
  || E'\n' || 'Loading a capability does not execute it, authorise a write, create a tag or create an approval task. Existing action and preview safeguards still apply.'
  || E'\n' || 'For an explicit user-imposed collection, date or workstream boundary, declare retrievalScope through load_tools before retrieving. Do not declare a hard boundary merely because a collection was mentioned.'
  || E'\n' || 'Preserve explicit constraints on retries. Use per-query filters for intermediate lookups in a broader comparison. Do not silently widen an explicit boundary after an empty result.',
  'feature','chat-capability-catalogue','active','manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature'
  AND scope_value='chat-capability-catalogue');
