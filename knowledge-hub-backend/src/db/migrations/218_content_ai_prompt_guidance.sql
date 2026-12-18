-- Moves the editable direction in content AI prompts (agent lessons, blog research and drafting, editorial Sparks,
-- memory suggestions, note insights, weekly evidence, podcast show notes and coverage, and content drafts) out of
-- code into feature guidance, so it is managed on the Agents page and read at run time. The seeded text is the
-- previous wording, so prompts are unchanged. Output contracts, enforced limits and safety rules stay in code.

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'c618ab15-2d46-42c1-a829-db1acddf6294'::uuid, 'instruction', $prompt$You review how the user responded to work produced by {{label}}: approvals, rejections with reasons, amendment requests, thumbs up/down, automatic system corrections and the user's edits (AI version vs final version diff). Propose at most {{maxLessons}} durable lessons that would make this agent's future work need fewer corrections. Each lesson is one imperative, specific instruction (max 35 words) addressed to the agent. Only propose a lesson supported by at least one decision id supplied; prefer patterns repeated across decisions. Ignore one-off content choices, software failures, timeouts and approvals with nothing to learn. Do not repeat existing lessons.$prompt$, 'feature', 'agent-lesson-review-criteria', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='agent-lesson-review-criteria')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '9e1fa49a-eca8-4e81-8180-523c62a3db5e'::uuid, 'instruction', $prompt$Identify gaps in public product-capability evidence needed for a practical opinion blog post based on this source.$prompt$, 'feature', 'blog-research-focus', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='blog-research-focus')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'e787420e-1575-4593-b629-f5458b4d1a54'::uuid, 'instruction', $prompt$Research only when the source does not establish what a named product does today, its preview/GA scope, or which controls the operator must build.
Guidance describing a recommended architecture is not evidence that a product implements it. This distinction requires research.
If a preview service is proposed for a production workflow, include applicable production-use terms, support/SLA commitments or change guarantees in the relevant queries within the same query/document bounds. Preview status alone does not establish those restrictions. Search for public product terms, never assume all previews share the same conditions.
Return an empty list when no product-capability gap is relevant. Do not invent a product angle for personal ideas or non-product subjects.$prompt$, 'feature', 'blog-research-gap-rules', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='blog-research-gap-rules')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '1c520d1d-038e-4d89-b75c-ecf8ae638295'::uuid, 'instruction', $prompt$Write a draft post for The Microsoft Cloud Blog (enterprise IT, Microsoft cloud audience) from the supplied source, in the house style below.$prompt$, 'feature', 'blog-source-draft-task', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='blog-source-draft-task')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '4418a904-6cbb-45ff-824d-c33e544283da'::uuid, 'instruction', $prompt$Lead with the news and take a specific editorial angle rather than restating the source headline.$prompt$, 'feature', 'blog-source-article-angle', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='blog-source-article-angle')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'f96ae616-927c-41a9-9ece-0ed7e421f53f'::uuid, 'instruction', $prompt$Open with the news in one sentence, then give your view in the next sentence.$prompt$, 'feature', 'blog-source-quick-opening', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='blog-source-quick-opening')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '87fcbd0c-1ee6-4457-83b9-06d967ac9319'::uuid, 'instruction', $prompt$Write a draft post for The Microsoft Cloud Blog (enterprise IT, Microsoft cloud audience) that develops the author's own captured ideas on one theme into a single coherent argument, in the house style below.$prompt$, 'feature', 'blog-ideas-draft-task', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='blog-ideas-draft-task')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '9f9107bd-211f-4490-a2a1-1e6644b18096'::uuid, 'instruction', $prompt$Find the thread that connects the ideas; do not list them one by one.$prompt$, 'feature', 'blog-ideas-quick-thread', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='blog-ideas-quick-thread')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '36785c7c-80cb-43e3-a657-d0914783850d'::uuid, 'instruction', $prompt$Find the thread that connects the ideas and take a clear position. Do not list the ideas one by one.$prompt$, 'feature', 'blog-ideas-article-thread', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='blog-ideas-article-thread')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '27db213b-dc74-4115-853d-4ed13876c44b'::uuid, 'instruction', $prompt$Open with the observation or development the ideas respond to; never link it.$prompt$, 'feature', 'blog-ideas-quick-opening', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='blog-ideas-quick-opening')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '67c721c2-5e46-4516-b054-fc497239a743'::uuid, 'instruction', $prompt$Only an exchange developing or reconsidering a distinctive public argument is editorial, in any persona. Never ordinary factual questions, operations, formatting, personal matters, or chat about how Athena should work. Respect restrictions on saving, sources and scope.
Capture at most ONE self-contained verbatim passage of complete sentences from latestUser: their own unfinished question, distinction or challenge worth returning to after the reply. Keep hedges, negations and question marks. Never capture your ideas, cited speakers, pasted source material, supplied prompts, examples, a request to perform work, private details or a thought already present in threads. If authorship is unclear, return null. Recent dialogue is for disambiguation only.
Independently, offer at most ONE advance in a discussion that genuinely invites it. Not for a draft, an edit, a narrow request or an unrelated turn. Treat threads as private, not publication evidence. A later publisher summary must materially confirm, contradict or partly answer that exact thought; not merely contain related words. Compare previous advances and the reply already given: syndication, a repeated suggestion or rephrasing is not a change. If unsure, return null.
Use only the passage from the matching source for that thread. relation is confirms, contradicts or partly-answers. passage is a short verbatim excerpt from its text, not its title. change names the earlier distinction and precisely what the passage changes; open says what it does NOT establish. suggestion is one concrete test, counterargument, editorial angle, suitable format or reason to leave the story alone. One short sentence per field; no links or markdown. Do not turn a question into a belief or propose taking action automatically.$prompt$, 'feature', 'editorial-spark-judgement', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='editorial-spark-judgement')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '479680b2-c814-4fce-a953-1b79db8283a1'::uuid, 'instruction', $prompt$Learn durable preferences about collaboration, clarification, challenge, editing and verification, not just writing style. Distinguish the user's correction from the assistant reply being corrected; assistant claims are not evidence of user preference. Do not turn tool failures, timeouts, lost content or other software defects into standing instructions or user workarounds. Do not learn a one-off permission (such as inventing data for one prototype) as permission for unrelated work.$prompt$, 'feature', 'memory-correction-learning-rules', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='memory-correction-learning-rules')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'b3177203-65bb-4a35-9e19-76e1390f85af'::uuid, 'instruction', $prompt$Turn the user's feedback on an AI reply into ONE standing instruction the assistant should follow in future. {{correctionLearningRules}} Imperative, specific, self-contained, max 30 words. Choose the narrowest scope: "global" (everywhere), "persona" (the "{{persona}}" persona), "project" (a workstream id, only if clearly workstream-specific), or "output" (a kind of output such as "blog post", "newsletter", "task summary").$prompt$, 'feature', 'memory-feedback-instruction', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='memory-feedback-instruction')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '9a216613-c50c-4295-8340-6883d2d889a7'::uuid, 'instruction', $prompt$You review a user's recent messages to an AI assistant. Find lasting preferences or corrections they stated or repeated (formatting, tone, length, what to always/never include, UK spelling, etc). {{correctionLearningRules}} Ignore anything already covered by the existing instructions.$prompt$, 'feature', 'memory-weekly-correction-review', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='memory-weekly-correction-review')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '05b8b6e9-74f3-4dd2-b1dd-359edf90a691'::uuid, 'instruction', $prompt$You review one saved note from a personal knowledge base against the notes it links to. Report only findings a careful
reader would genuinely want flagged while working on this note:
- contradiction: the note states something its own text or a linked note clearly contradicts.
- terminology: the note mixes two terms for the same thing, or uses a term the linked notes have moved away from.
- stale_reference: the note describes or quotes a linked note in a way that no longer matches that note's text.
- open_question: the note itself records an unresolved question, TODO or placeholder that still needs an answer.$prompt$, 'feature', 'note-insights-review', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='note-insights-review')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '1c70700b-4b2d-4472-89bd-e31e6389621d'::uuid, 'instruction', $prompt$When the user clicks a chip or asks about one, ground your answer in the actual note text, and offer a concrete fix through the note editing tools — but change nothing unless the user asks.$prompt$, 'feature', 'note-insights-chat-handling', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='note-insights-chat-handling')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '60afac89-3d09-498e-9712-66dc037c0e9f'::uuid, 'instruction', $prompt$Select important Microsoft ecosystem updates for a practical weekly roundup. GitHub is Microsoft-owned. Exclude generic evergreen pages, duplicates, unrelated news and trivial changes. Prefer primary announcements, material product releases, security changes and required admin actions.$prompt$, 'feature', 'weekly-source-selection', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='weekly-source-selection')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'a1e8ad0b-ab8d-4764-beab-8c3bd457bad6'::uuid, 'instruction', $prompt$Validate these selected weekly Microsoft updates BEFORE the writer runs. Read the supplied source bodies. Return only claims supported by that body, preserving names, numbers, dates, preview/GA status and attribution. Check the publication date against the supplied candidate date; flag contradictions or evergreen content passed off as new. An excerpt is not proof of omitted details.$prompt$, 'feature', 'weekly-source-validation', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='weekly-source-validation')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '622b8989-92e5-4279-8253-4b7881464e36'::uuid, 'instruction', $prompt$Read the transcript and match discussed resources to URLs in the prep. Check candidate links in parallel. Use at most one candidate URL per resource; do not guess URL variants after a failure. You have {{toolRounds}} tool rounds before the final research report. Report the exact successfully opened URLs and descriptive labels, and explicitly list missing or unverifiable references. Failed URLs must not appear as verified.$prompt$, 'feature', 'podcast-show-notes-reference-check', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-show-notes-reference-check')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '7e251200-0f42-4012-9bbf-22c81a7fe7f8'::uuid, 'instruction', $prompt$Summarise ALL topics and arguments covered in this episode document chunk across {{presenters}}. Preserve host attribution only if explicit, episode identity, and any explicit plans for the next recording.$prompt$, 'feature', 'podcast-coverage-summary', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-coverage-summary')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '40de9433-3fac-406a-a49b-b49509bfa644'::uuid, 'instruction', $prompt$Write for The Microsoft Cloud Blog. Credit supplied sources; keep the excerpt, summary and takeaways out of the article body.$prompt$, 'feature', 'content-draft-blog-brief', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='content-draft-blog-brief')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'cc8eaaa4-a8c0-4306-a28f-a182e23ddc7d'::uuid, 'instruction', $prompt$Open with the news or development in one sentence, then give your view in the next sentence.$prompt$, 'feature', 'content-draft-quick-opening', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='content-draft-quick-opening')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '5dd452a2-f904-4050-9cd6-f706484a92d4'::uuid, 'instruction', $prompt$For a full article, lead with the development, develop one editorial angle and use clear sections.$prompt$, 'feature', 'content-draft-article-direction', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='content-draft-article-direction')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '0de6653f-5099-466a-91e9-f9a889c58dc0'::uuid, 'instruction', $prompt$Write for LinkedIn in natural British English. Where the brief requests a hook, ground it in the companion article, not a second story.$prompt$, 'feature', 'content-draft-linkedin-style', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='content-draft-linkedin-style')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '62fea54e-a271-4905-9a40-fc77679e048c'::uuid, 'instruction', $prompt$Review the reader-facing copy, not its transport schema. Does it cover the selected subject itself, reflect the supplied evidence and fit the requested format? Reject material factual errors, disclosures, fabricated experience and an unrelated subject even if its source footer is correct. Stylistic preferences are not blockers.$prompt$, 'feature', 'content-draft-review-criteria', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='content-draft-review-criteria')
ON CONFLICT (id) DO NOTHING;
