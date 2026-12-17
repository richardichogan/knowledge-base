-- Editable content/task direction for prompts the web app sends to Athena; item data, safety rules and format contracts stay in code.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('4ee278cf-1704-4c98-9cfd-2e16c6965ca0', 'instruction', $prompt$Find the thread that connects them and the strongest angle, tell me what is missing or worth checking, and recommend the best thing to turn this into (a note, a blog post, a canvas or a workstream) with a first outline.$prompt$, 'feature', 'spark-theme-development', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('a47dff96-6668-4b11-9b44-36a639e0da8f', 'instruction', $prompt$Connect it to what I have written recently and to my active workstreams. Tell me what I could argue that most coverage will miss, whether it is worth a standalone piece or better as supporting evidence, and which format suits it best.$prompt$, 'feature', 'discover-angle-finding', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('d3a54055-94cd-49cd-a0e2-9a5ea7633edf', 'instruction', $prompt$Help me shape a social post from this article using the suggested angle.$prompt$, 'feature', 'discover-pick-social-post', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('164769ea-0db4-4935-9b80-a8fe72af8c28', 'instruction', $prompt$Preserve conversational British English and the enterprise angle.$prompt$, 'feature', 'podcast-passage-edit-style', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
