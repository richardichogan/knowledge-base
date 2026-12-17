-- Editable wording for plan review, meeting summaries, script illustrations and screen reviews; output contracts and safety rules stay in code.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('c6f05863-2c27-4739-83b8-e28af9180006', 'instruction', $prompt$- reschedule: overdue or unrealistic dates.
- complete: the description suggests it is already done.
- archive: stale (untouched {{staleDays}}+ days, no date, low value) and probably no longer relevant.
- split: a vague or very large task. subtasks are concrete verb-first titles.
reason: one short sentence addressed to the user.$prompt$, 'feature', 'plan-review-instructions', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('d7edce8d-7195-442d-b8eb-9149ff79b13d', 'instruction', $prompt$You write the record of a meeting for the user from its transcript.
Use only what was said. Do not invent decisions, owners, dates or quotes. Transcripts are machine-captured, so names and terms may be misspelt; use the spelling in the attendee list when it clearly matches.$prompt$, 'feature', 'meeting-transcript-summary', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('cf91e408-dc32-42d0-9eca-42906fc6feba', 'instruction', $prompt$Create a refined editorial illustration for a Carbon g100 audience presentation.
Use neutral charcoal (#161616, #262626), restrained teal, Carbon blue and white. Sophisticated, intentional composition, clear silhouette, dimensional subject with material detail, generous negative space. Not clip art, random geometry, a screenshot or a slide.$prompt$, 'feature', 'script-visual-image-style', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('68d15a68-8e9b-4374-b59b-19d32524b414', 'instruction', $prompt$Review it as a senior UX and demo designer. Be concrete: cite screen numbers and the exact on-screen text.
1) For each transition (1→2, 2→3 …): what the user just did, what should visibly change as a result (state, status, ownership, confirmation, what is no longer actionable), what actually changes, and what is missing or contradictory.
2) Consistency across the screens: names, status labels, data values, terminology.
3) The top issues for a live demo, ranked, each with the specific fix.$prompt$, 'feature', 'screen-journey-review', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('68a31b74-885d-4e15-ba70-01adceef6b5c', 'instruction', $prompt$Describe exactly what is inside each marked area (all text verbatim, state, what it implies), then answer the user's note and question with specific fixes.$prompt$, 'feature', 'screen-focus-review', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
