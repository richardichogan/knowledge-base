-- Root causes from the eighteenth outcome evaluation run (the full regression of all 48 families in four batches):
-- * A whole-note rewrite opened with a plain line repeating the kept title. The applier now drops that line, but the
--   repair round then patched the queued rewrite with replace_text edits that cannot remove a line or span paragraphs,
--   so every correction was rejected and nothing was saved.
-- * The reviewer alternately demanded that a one-line standfirst ("A field report.") be dropped, restored and moved.
--   The standfirst rule covers rewrites of the note's own text only: replacing a note with supplied text keeps no line
--   of the old note, and criterion 17 still fails a standfirst carried over from it.
-- * The reviewer asked for a caveat Athena had correctly kept ("in one team", "we can't generalise that result") to be
--   removed as an unrequested addition, and the save then lost it.
-- * New training Scripts ran out of review rounds: the reviewer failed "a 93% increase in errors" for "93% more errors",
--   failed sentences that restate a supplied limit ("no budget figures were collected, so you cannot claim a budget
--   benefit") and the link to the audience's own work that the training rules ask for, and then failed wording that
--   its own previous finding had suggested.
-- * A blog draft passed review while presenting an unstated mechanism as what the result showed; the evaluation judge
--   also failed the first-person recommendation and scenario that the user's blog guidance requires.
-- * The evaluation judge failed correct "start again" Script rewrites on misread section structure, sentence counts,
--   direct address and where the figure sat in the opening sentence, and called values taken from a use case's own
--   record unsupported.
-- Each addition is appended once; wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$When the findings concern a whole-note rewrite queued earlier this turn, make every correction inside one complete replace_all of the whole corrected note, which replaces the queued rewrite. Never patch a queued rewrite with replace_text: it cannot remove a line or change text across paragraphs. Keep everything the findings do not name as it was in the rewrite.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review-repair'
  AND STRPOS(content, 'make every correction inside one complete replace_all') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$27. Standfirst: when content rewrites the note's own text, a one-line standfirst directly under the kept title, such as "A field report.", labels the piece; it is not one of its points. Keeping it there, rewording it or leaving it out is never a dropped point or a finding, and a point the user asked to put first is first when the line after the standfirst leads with it. Never ask for that standfirst to be removed, moved or restored. A whole-note replacement with supplied text is not a rewrite: when replacementSource is set, criterion 17 applies instead, and a standfirst listed in facts.keptFromCurrentNote is a finding.
28. Source caveats: when content restates a result, the limit or scope its source attaches to it, such as "in one team" or "we cannot generalise to other teams or to cost savings", belongs with it. Keeping it is never an unrequested addition; never ask for it to be removed. Fail content that drops it, unless the user asked for that.
29. Equivalent wording of a figure: the same figure, measure and scope in other words, such as "a 93% increase in errors" or "errors were 93% higher" for "93% more errors", is the same fact. Never fail it as changed wording unless the user asked for those exact words to be used as they stand.
30. Limits and training structure: saying what a supplied limit rules out, such as "no budget figures were collected, so you cannot claim a budget benefit" or "finance did not take part, so you cannot say finance supported it", restates that limit; it is not a new claim or interpretation. In a training Script, a recall or practice section that restates or asks learners to say back the supplied facts, and an opening that links the subject to the audience's own work, such as "you already work with document approvals", are the structure the training rules ask for, not unsupported content. Flag only a new fact, figure, cause, mechanism, outcome or event.
31. Your own examples: when a previous finding suggested wording, content that uses that wording or close to it has applied the fix. Never fail it in a later round.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review'
  AND STRPOS(content, '27. Standfirst') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$The user's blog guidance asks for a first-person recommendation and a concrete scenario with its failure mode and owner. Accept them when they are framed as the author's judgement or as a hypothetical and stay within the source's results and caveats. Reject a cause, mechanism or outcome presented as what the result shows when the source does not state it, such as "it tells me the form is easier to route", and any claim beyond a caveat the source states, such as savings when costs were not measured.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-draft-review-criteria'
  AND STRPOS(content, 'framed as the author''s judgement or as a hypothetical') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$A replace_all replaces the body under the kept title, so start its markdown with the body, never with the title.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-note-actions'
  AND STRPOS(content, 'A replace_all replaces the body under the kept title') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$materialsGivenToAthena, when present, is the record and labelled sources Athena drafted from, such as a use case's title, kind, repository and source labels; content drawn from it is grounded, not invented. Its requiredHeadings are the template Athena must follow: judge what is written under each heading, never the heading itself, and a short honest statement that the sources do not yet cover a heading is correct.
A blog follows the user's blog guidance, which asks for a first-person recommendation and a concrete scenario showing a failure mode and who owns the response. Framed as the author's judgement or as a hypothetical and consistent with the source's results and caveats, these are not unsupported claims. Fail a cause, mechanism or outcome presented as measured or reported fact that the source does not contain, or a claim beyond a caveat the source states.
When the user asks to remove all the sections and start again with sections they name, the named sections are the new structure. Count each section's sentences before judging a sentence count: a section with two or three sentences meets "two or three sentences". "Lead with the result" is met when the first sentence states it; the figure need not be its first word. Speech that addresses the audience as "you" meets a request to speak directly to them, and "end with one clear next step" is met when the last sentence gives one action.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'outcome-eval-judge'
  AND STRPOS(content, 'materialsGivenToAthena, when present') = 0;
