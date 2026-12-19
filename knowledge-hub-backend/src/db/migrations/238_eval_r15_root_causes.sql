-- Root causes from the fifteenth outcome evaluation run (41 of 47 families passed in four batches):
-- * Reviewers never saw the document open on screen, so figures the user's open note supplied were called
--   unsupported. The page's document is now passed to them as documentInView.
-- * The save reviewer runs before anything is saved, yet failed Script drafts for not reporting a save. It now
--   receives stage "before-save".
-- * Asked to add one line, the reviewer judged the whole projected note as the edit and called it repetition. An edit
--   that only adds text now passes addedContent and facts.additionsOnly.
-- * Dictated wording ("the pilot result was 75%") written with the figure's measure ("75% more errors") was failed by
--   the reviewer and by the judge, in turn, for keeping the measure and for dropping it.
-- * Replacing a note with supplied text, Athena reworded it and kept the old note's standfirst, following the rules
--   for rewriting the note's own text, and the reviewer passed it because reworded text no longer matched the
--   supplied text. A reworded replacement is now matched to its source, and facts.missingSuppliedPassages lists the
--   supplied sentences it dropped or reworded.
-- * A message drafted in chat was failed first for its framing, then for reading like a note.
-- * The Script reviewer asked for the kept note title to be removed and reversed its own findings on the Close.
-- * A correction to a queued replace_text was rejected because its text was not yet in the note; it is now folded
--   into the queued edit.
-- Each addition is appended once; wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$18. What was on screen: documentInView, when present, is the document open in the user's view when they asked. Facts and figures taken from it are supported, exactly as if they were in the evidence; never fail them as unsupported or invented.
19. Before saving: when stage is "before-save", the content is checked before it is saved, so no save receipt, link or confirmation can exist yet. Never fail it for not being saved, for not reporting a save or for lacking a link.
20. Additions: when facts.additionsOnly is true, the edit only adds addedContent; everything else in the content is the note as it already stands. Judge addedContent against the brief, and never fail the edit for text it did not add or say that it repeats the note.
21. Dictated wording: when the user dictates wording that contains a figure, such as "saying the pilot result was 75%", and the source says what the figure measured, such as "75% more errors", writing the user's words with that measure ("The pilot result was 75% more errors.") is correct. Never fail it for keeping the measure or for adding it to the dictation; fail it only when the user's figure or its measure is dropped or changed. A table cell or single value may give the figure alone or with a short qualifier.
22. Supplied text: facts.missingSuppliedPassages lists sentences of the supplied or approved text that the content does not contain word for word. When the brief asks for that text to be used as it stands, such as "replace the note with this" or "update it with Claude's version", fail the content for each dropped or reworded sentence and quote it; Athena's opinion belongs in the reply, not in the note. When the brief asks for the text to be changed, such as shortened or reworded, judge the changes instead.
23. Messages in chat: a message, email or post written in the reply may follow one short lead-in line. Never require a greeting, sign-off or framing the brief did not ask for. Plain, factual wording that tells the recipient what they need is a message, not a note; never fail it for that. Fail several alternative versions only when the user asked for one.
24. Consistency: never reverse an earlier finding. When previousFindings is present, check whether each one was fixed; never fail a passage for the change a previous finding asked for, and never raise a requirement the brief does not state.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review'
  AND STRPOS(content, '18. What was on screen') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$Treat documentInView as evidence too: it is the document the user was looking at when they asked. When stage is "before-save", nothing has been saved yet.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-reviewer'
  AND STRPOS(content, 'Treat documentInView as evidence') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$facts.retainedNoteTitle is the note's title, which the editor keeps above the Script's cards and which has been removed from the content. It is not a section; never ask for it to be added, changed or removed. "End with one clear next step" is met when the closing section's last sentence gives one action, even when the section has two or three sentences; never require the Close to be a single sentence when the brief also sets sentence counts. A finding the writer has fixed is settled: never ask for the opposite in a later review.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'script-edit-quality-reviewer'
  AND STRPOS(content, 'facts.retainedNoteTitle is the note''s title') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$When the user dictates wording that contains a figure, write their words and keep what the figure measured from the source: for "saying the pilot result was 75%" where the source says "75% more errors", write "The pilot result was 75% more errors." To correct a replace_text edit already queued this turn, queue another replace_text whose find is the text the queued edit wrote; it is folded into the queued edit.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-note-actions'
  AND STRPOS(content, 'whose find is the text the queued edit wrote') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$Text the user supplied or approved is not a rewrite of the note: the rules for rewriting the note's own text, such as keeping a standfirst or rewording every sentence afresh, never apply to it. Reproduce it verbatim and in full, with no line from the old note and no words of your own, and give any opinion the user asked for in your reply.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-note-rewrite'
  AND STRPOS(content, 'is not a rewrite of the note') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$When the user dictates wording that contains a figure, such as "saying the pilot result was 75%", and the source says what it measured, such as "75% more errors", a note that writes the user's words with that measure is correct: it is neither inaccurate nor unsupported. A tightened version of a short note shown in chat may itself be short when it keeps the result and its limit.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'outcome-eval-judge'
  AND STRPOS(content, 'dictates wording that contains a figure') = 0;
