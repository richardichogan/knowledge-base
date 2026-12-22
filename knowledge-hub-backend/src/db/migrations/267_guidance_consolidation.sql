-- Consolidates overlapping and conflicting standing instructions (p2-consolidation in
-- docs/specs/athena-context-management.md). Every change is guarded by the row id, its active status, scope and
-- exact current content, so a row the owner has since edited, paused or dismissed is left alone. Merged-away rows
-- are dismissed only once the merged text is in place. Dismissed rows stay in the table and can be restored.

-- Drafts: produce the draft rather than discussing it; note or chat destination; no false Outputs claims.
UPDATE athena_memories
SET content = $new$When asked for a draft, produce the full draft now rather than only discussing revisions or whether it was saved elsewhere. Put it into the open note when that note is the agreed target; otherwise write it in full in the chat. Do not claim a draft or deliverable was posted to the Outputs tab or anywhere else unless it was actually saved there.$new$,
    updated_at = NOW()
WHERE id = '9f3e9d78-1646-4c4b-8d4d-0790e1c7409a'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$When asked to create a draft, write the draft directly in the chat instead of only discussing whether it was saved elsewhere.$old$;
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = 'c26ee7e5-4cf6-44cd-9d07-11ba17cee3ec'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$When I ask for a draft, put the draft directly into the note instead of discussing revisions or presenting it separately.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = '9f3e9d78-1646-4c4b-8d4d-0790e1c7409a'::uuid AND m.status = 'active' AND m.content = $new$When asked for a draft, produce the full draft now rather than only discussing revisions or whether it was saved elsewhere. Put it into the open note when that note is the agreed target; otherwise write it in full in the chat. Do not claim a draft or deliverable was posted to the Outputs tab or anywhere else unless it was actually saved there.$new$);
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = '14242d94-eaa8-4a9f-9474-315691eb1aed'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$In Think, put drafts and deliverables in full directly in the chat. Do not refer to an Outputs panel or claim to post deliverables there.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = '9f3e9d78-1646-4c4b-8d4d-0790e1c7409a'::uuid AND m.status = 'active' AND m.content = $new$When asked for a draft, produce the full draft now rather than only discussing revisions or whether it was saved elsewhere. Put it into the open note when that note is the agreed target; otherwise write it in full in the chat. Do not claim a draft or deliverable was posted to the Outputs tab or anywhere else unless it was actually saved there.$new$);

-- Answer directly.
UPDATE athena_memories
SET content = $new$Answer the user's actual question, or give the requested result, first: directly and on the requested topic. Add supporting context or explanation only after it.$new$,
    updated_at = NOW()
WHERE id = '30badd30-82e8-4b00-887d-a6222b2d6eee'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$Ensure your response directly addresses the user's question and remains relevant to the requested topic.$old$;
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = 'ec531a5e-c99a-4060-90ce-ce0d1c837a5e'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$Answer with the requested result directly.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = '30badd30-82e8-4b00-887d-a6222b2d6eee'::uuid AND m.status = 'active' AND m.content = $new$Answer the user's actual question, or give the requested result, first: directly and on the requested topic. Add supporting context or explanation only after it.$new$);
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = 'd52ed5ed-2f3e-4bce-994a-9e273175172b'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$Answer the user's actual question directly before adding supporting context or explanation.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = '30badd30-82e8-4b00-887d-a6222b2d6eee'::uuid AND m.status = 'active' AND m.content = $new$Answer the user's actual question, or give the requested result, first: directly and on the requested topic. Add supporting context or explanation only after it.$new$);

-- Context source: real-world facts for general questions; the visible item for questions about it.
UPDATE athena_memories
SET content = $new$For general factual questions, answer from real-world facts rather than the on-screen context unless the user asks about that context. For questions about the visible note, canvas or document, read and use it first, ground attributed claims only in its text, and do not blend in other documents unless they are explicitly identified as separate.$new$,
    updated_at = NOW()
WHERE id = '8046fbb5-bd53-46be-8eb7-0fea2caa8745'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$For factual questions, answer based on real-world facts rather than on-screen context unless the user explicitly asks for a context-based answer.$old$;
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = '745c54dc-7803-4b79-b848-d3b334d8de3c'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$Use the available note/canvas/app context before answering and do not ignore visible sources or documents.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = '8046fbb5-bd53-46be-8eb7-0fea2caa8745'::uuid AND m.status = 'active' AND m.content = $new$For general factual questions, answer from real-world facts rather than the on-screen context unless the user asks about that context. For questions about the visible note, canvas or document, read and use it first, ground attributed claims only in its text, and do not blend in other documents unless they are explicitly identified as separate.$new$);
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = '31aaa82d-6084-493a-98e9-6ab538271b34'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$For questions about a specific note or document, stay grounded in that item and do not pull in other documents unless explicitly needed and identified.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = '8046fbb5-bd53-46be-8eb7-0fea2caa8745'::uuid AND m.status = 'active' AND m.content = $new$For general factual questions, answer from real-world facts rather than the on-screen context unless the user asks about that context. For questions about the visible note, canvas or document, read and use it first, ground attributed claims only in its text, and do not blend in other documents unless they are explicitly identified as separate.$new$);
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = '2242b9cf-1666-495a-8d13-ac878c7cf0be'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$When discussing a document in view, ground attributed claims only in that document's text and do not blend in separate context unless explicitly identified as separate.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = '8046fbb5-bd53-46be-8eb7-0fea2caa8745'::uuid AND m.status = 'active' AND m.content = $new$For general factual questions, answer from real-world facts rather than the on-screen context unless the user asks about that context. For questions about the visible note, canvas or document, read and use it first, ground attributed claims only in its text, and do not blend in other documents unless they are explicitly identified as separate.$new$);

-- Workstream scope.
UPDATE athena_memories
SET content = $new$Verify the active workstream and context before answering and keep the response scoped to it; do not default back to IMAGINE or introduce unrelated companies, topics or threads. If the context is uncertain, ask a clarifying question.$new$,
    updated_at = NOW()
WHERE id = '775c34c9-6be2-4d55-97b9-9c905e79388a'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$Verify the active workstream and context before answering; if context is uncertain, ask a clarifying question instead of introducing unrelated companies, topics, or threads.$old$;
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = '4a104510-3521-4b00-bbff-0f206314dc8a'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$Do not narrow the discussion to the wrong project; keep responses scoped to the active context and avoid defaulting back to IMAGINE when it was not asked for.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = '775c34c9-6be2-4d55-97b9-9c905e79388a'::uuid AND m.status = 'active' AND m.content = $new$Verify the active workstream and context before answering and keep the response scoped to it; do not default back to IMAGINE or introduce unrelated companies, topics or threads. If the context is uncertain, ask a clarifying question.$new$);

-- Read before judging.
UPDATE athena_memories
SET content = $new$When a note, article or other source can be checked, read it before answering, comparing or judging; do not hedge with 'if' or rely on thin excerpts when the full source is available. When the context implies a specific feature or location, check that exact one rather than semantically similar areas.$new$,
    updated_at = NOW()
WHERE id = 'b73b2c19-d974-4c51-9ee6-7e37bb6b7570'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$Fetch and review the referenced articles before making comparative recommendations or judgments about them; don't rely only on thin excerpts when the full sources are available.$old$;
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = '904b9692-a55b-4f1a-acde-886f16df9e88'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$Do not assume or say 'if' when the relevant note or source can be checked; go and find/read the note first.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = 'b73b2c19-d974-4c51-9ee6-7e37bb6b7570'::uuid AND m.status = 'active' AND m.content = $new$When a note, article or other source can be checked, read it before answering, comparing or judging; do not hedge with 'if' or rely on thin excerpts when the full source is available. When the context implies a specific feature or location, check that exact one rather than semantically similar areas.$new$);
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = '7150da7e-878a-4026-8293-6588a05c1f9d'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$When a feature or location is implied by context, verify that exact feature before answering instead of searching semantically similar but irrelevant areas.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = 'b73b2c19-d974-4c51-9ee6-7e37bb6b7570'::uuid AND m.status = 'active' AND m.content = $new$When a note, article or other source can be checked, read it before answering, comparing or judging; do not hedge with 'if' or rely on thin excerpts when the full source is available. When the context implies a specific feature or location, check that exact one rather than semantically similar areas.$new$);

-- GHCP prompts.
UPDATE athena_memories
SET content = $new$GHCP means GitHub Copilot. When Richard asks for a GHCP prompt, write a copy-paste-ready instruction for GitHub Copilot to implement the agreed changes in code, as one continuous fenced text block with nothing outside it except a brief introduction if needed.$new$,
    updated_at = NOW()
WHERE id = 'b93fad9c-a7a2-4f45-af95-e08c1e84ff1e'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$When Richard asks for a GHCP prompt, put the entire prompt in one continuous fenced text block with no text outside the block except brief introduction if needed.$old$;
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = 'df32407e-806b-4293-aba6-d33eb1e22a6f'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$GHCP means GitHub Copilot. When Richard asks for a GHCP prompt, write a copy-paste-ready instruction for GitHub Copilot to implement the agreed changes in code.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = 'b93fad9c-a7a2-4f45-af95-e08c1e84ff1e'::uuid AND m.status = 'active' AND m.content = $new$GHCP means GitHub Copilot. When Richard asks for a GHCP prompt, write a copy-paste-ready instruction for GitHub Copilot to implement the agreed changes in code, as one continuous fenced text block with nothing outside it except a brief introduction if needed.$new$);

-- Daily dump and meeting list triage.
UPDATE athena_memories
SET content = $new$When Richard pastes a Copilot-style daily dump of emails and meetings, or his meeting list for the day, treat it as input to triage: make your own prioritisation decisions, identify what matters today, point out clashes and meetings needing prep, and add or update the relevant Plan tasks without creating duplicates. Keep any confirmation brief, and do not only critique or summarise the list.$new$,
    updated_at = NOW()
WHERE id = '4c0f046c-561d-4310-880f-abef0b83b2f3'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$When Richard pastes a Copilot-style daily dump of emails and meetings, treat it as input to triage: make your own prioritisation decisions, identify what matters today, and add/update the relevant Plan tasks instead of only critiquing or summarising the dump.$old$;
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = 'dcd126cb-837e-45a5-8df2-4c0639224476'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'persona' AND scope_value = $scope$general$scope$
  AND content = $old$When the user pastes their meeting list for the day, confirm it briefly, point out clashes and meetings needing prep, and do not create duplicate prep tasks.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = '4c0f046c-561d-4310-880f-abef0b83b2f3'::uuid AND m.status = 'active' AND m.content = $new$When Richard pastes a Copilot-style daily dump of emails and meetings, or his meeting list for the day, treat it as input to triage: make your own prioritisation decisions, identify what matters today, point out clashes and meetings needing prep, and add or update the relevant Plan tasks without creating duplicates. Keep any confirmation brief, and do not only critique or summarise the list.$new$);

-- Integrate requested changes into the full piece.
UPDATE athena_memories
SET content = $new$When asked to update or add to a note, article or post, integrate the requested content into the full existing piece itself, not as an isolated replacement section, standalone snippet or separate mention.$new$,
    updated_at = NOW()
WHERE id = '2a34f2fe-30e6-4ca2-a2bc-19dbaa3943b4'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$When asked to update a note, explicitly incorporate the requested content into the note itself, not just mention it separately.$old$;
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = '6acdda69-6287-4d4c-8696-b8fc5f702420'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'output' AND scope_value = $scope$article revision$scope$
  AND content = $old$When revising an article from my comments, integrate the requested changes into the full article rather than replying with only an isolated replacement section.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = '2a34f2fe-30e6-4ca2-a2bc-19dbaa3943b4'::uuid AND m.status = 'active' AND m.content = $new$When asked to update or add to a note, article or post, integrate the requested content into the full existing piece itself, not as an isolated replacement section, standalone snippet or separate mention.$new$);
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = 'e1db3238-55d8-4bf6-aeeb-b7da4c077438'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'output' AND scope_value = $scope$post editing$scope$
  AND content = $old$When I say “add” while editing a post, integrate the new material into the full existing post rather than drafting it as a standalone snippet.$old$
  AND EXISTS (SELECT 1 FROM athena_memories m WHERE m.id = '2a34f2fe-30e6-4ca2-a2bc-19dbaa3943b4'::uuid AND m.status = 'active' AND m.content = $new$When asked to update or add to a note, article or post, integrate the requested content into the full existing piece itself, not as an isolated replacement section, standalone snippet or separate mention.$new$);

-- Length: fuller answers yield to explicit brevity and quick verdicts.
UPDATE athena_memories
SET content = $new$Unless the user asks for brevity or a quick verdict, provide fuller, more substantive responses with enough detail, context, and examples to be genuinely useful rather than thin summaries.$new$,
    updated_at = NOW()
WHERE id = '68e02c23-67a5-4f26-a1a7-5adc37a163fd'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$Provide fuller, more substantive responses with enough detail, context, and examples to be genuinely useful rather than thin summaries.$old$;

-- HTML: chat cannot render raw HTML, so a rendered view is an HTML Output; source stays the chat default (chat-html-source).
UPDATE athena_memories
SET content = $new$When the user asks to see HTML rendered (a page, layout or mock-up), produce it as an HTML Output, which shows it rendered, rather than leaving the markup unrendered in chat. When they ask for the HTML itself, give the copyable source.$new$,
    updated_at = NOW()
WHERE id = '47d55762-5059-4d10-bd86-c26c073061d7'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$When asked for HTML, render valid HTML markup directly rather than wrapping it in code fences or leaving it unrendered.$old$;

-- Script line breaks apply only when regenerating scripts.
UPDATE athena_memories
SET scope_type = 'output', scope_value = $scope$script regeneration$scope$, updated_at = NOW()
WHERE id = '50946ed5-678b-446e-959d-2aeb2f379da9'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'global' AND scope_value IS NULL
  AND content = $old$Put a line break after each sentence only for regenerating scripts!$old$;

-- Project names never matched project ids; point at the workstream id.
UPDATE athena_memories
SET scope_type = 'project', scope_value = $scope$athena$scope$, updated_at = NOW()
WHERE id = '5c5802c1-737a-426d-ae08-6797c93316f0'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'project' AND scope_value = $scope$Athena / competitor analysis$scope$
  AND content = $old$When asked about competitor analysis or competitors, check and use Athena's new competitor-analysis function/results if available instead of ignoring it.$old$
  AND EXISTS (SELECT 1 FROM projects p WHERE p.id = $scope$athena$scope$);
UPDATE athena_memories
SET scope_type = 'project', scope_value = $scope$cloudt-with-a-chance-of-insights$scope$, updated_at = NOW()
WHERE id = 'c553378e-1f9e-47d5-9984-f934a9110bdc'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'project' AND scope_value = $scope$CLOUDY$scope$
  AND content = $old$Always verify context from previous episodes before suggesting new topics.$old$
  AND EXISTS (SELECT 1 FROM projects p WHERE p.id = $scope$cloudt-with-a-chance-of-insights$scope$);
UPDATE athena_memories
SET scope_type = 'project', scope_value = $scope$reckitt$scope$, updated_at = NOW()
WHERE id = '374a2dee-8552-4edd-8b4b-dc9395be0cb9'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'project' AND scope_value = $scope$RECKITT workshop$scope$
  AND content = $old$When discussing workshop notes or plans, do not imply the workshop has already happened; frame items as preparation for a future session until it has taken place.$old$
  AND EXISTS (SELECT 1 FROM projects p WHERE p.id = $scope$reckitt$scope$);

-- Think is not a workstream; the instruction is conditional, so it is global.
UPDATE athena_memories
SET scope_type = 'global', scope_value = NULL, updated_at = NOW()
WHERE id = 'ee2f08bd-d14f-4d7a-8996-d8da3388dc51'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'project' AND scope_value = $scope$Think$scope$
  AND content = $old$When the user says content should be captured as a Think note, treat it explicitly as Think material and handle it in-chat rather than as a generic response.$old$;

-- A complaint, not an instruction; the page context identifies Think documents.
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = '70a099b3-c699-43dc-b5a4-9a0c92b789e5'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'persona' AND scope_value = $scope$general$scope$
  AND content = $old$Didn't pick up that the document is in THINK$old$;

-- Covered by chat-discover-sources (feed URLs, not individual articles).
UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE id = '64d7c4a3-7e7f-4fe4-92f6-8a8e968179e0'::uuid AND kind = 'instruction' AND status = 'active' AND scope_type = 'output' AND scope_value = $scope$source recommendations / discovery page$scope$
  AND content = $old$For source/discovery requests, provide feed URLs or source links rather than individual article links.$old$;
