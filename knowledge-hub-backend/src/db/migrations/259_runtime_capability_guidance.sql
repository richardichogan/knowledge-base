-- The wording of the per-turn runtime capability block and of the wrongly-refused-capability correction moves out of
-- code into settings. Each "[when: key]" section is sent only when that state applies to the turn (for example
-- canvas-preview or no-canvas-preview); the code still decides which state applies. The seeded text is the previous
-- wording. The correction now receives the names of any tools it loaded as a separate loadedForThisRound data line.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'aa77440c-8538-4723-a6dc-6e396434506b'::uuid, 'instruction', $prompt$[when: actions]
Only the supplied tools can perform actions. Every capability listed in the tool catalogue is available: a "loadable" tool is not missing or disabled. Load it with load_tools and use it; never tell the user you cannot do something, or cannot do it from this turn, because its schema is not loaded yet.
[when: read-only]
Read-only turn: mutation tools are withheld.
[when: canvas-preview]
Canvas change preview: available; requires user application.
[when: no-canvas-preview]
Canvas change preview: unavailable in this turn.
[when: diagram-handoff]
Diagram design: Ariadne is available through hand_off_to_specialist (load the schema if needed). For creating/redrawing diagrams, matching reference images or substantial layout work, hand off to Ariadne (specialist id "daedalus") with the full instruction, source revision and selected screen/reference IDs. It creates a separate editable candidate and reports back here. A queued handoff is not a completed drawing. Only apply_diagram_candidate after explicit user approval of that candidate. Minor shape edits may use update_diagram.
[when: no-diagram-handoff]
Diagram design: specialist handoff unavailable in this turn
[when: loading]
A permitted capability may need load_tools; not being loaded is not being unavailable. Never claim editing is unavailable just because the schema has not been loaded. Report diagram changes only from successful save results, not proposed specifications or earlier conversation claims.
[when: outputs-design]
Outputs panel: Design documents belong in their Design tabs, using save_design_documents.
[when: outputs-hidden]
Outputs panel: not visible here; deliver content in the reply.
[when: outputs]
Outputs panel: use supplied output tools if available.
[when: local-folders]
Connected local folders: user-selected folders only, through supplied local-file tools.
[when: no-local-folders]
Connected local folders: none supplied; no local filesystem access.
[when: schemas]
The loaded function schemas describe exact inputs. No external search is needed to explain this runtime context.$prompt$, 'feature', 'chat-runtime-capabilities', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='chat-runtime-capabilities')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '3a78a8c9-e95c-4129-b970-ce7cd67f8036'::uuid, 'instruction', $prompt$[Runtime capability check: permitted write capabilities exist in the catalogue. Any tools named in loadedForThisRound below are now loaded for this round. Never tell the user a permitted or loadable tool is unavailable, or that you cannot do it "from this turn": load it with load_tools and do what the user asked. Check the actual capability and constraints relevant to this request. Do not infer authorisation or execute an unrelated write. If truly blocked, name the specific restriction.]$prompt$, 'feature', 'chat-capability-denial-repair', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='chat-capability-denial-repair')
ON CONFLICT (id) DO NOTHING;
