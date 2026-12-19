-- Root causes from the seventeenth outcome evaluation run (the full regression of all 48 families in four batches):
-- * A whole-note rewrite was reviewed with the note's kept title still on top, and the reviewer called it a duplicate
--   title. The kept title is now removed from every reviewed note edit and passed as facts.retainedNoteTitle.
-- * In a rewrite, the reviewer asked for a point Athena had correctly reworded to be put back in the note's original
--   words, reversing the rewrite the user asked for.
-- * A Script edit that turned the opening into a question dropped its caveat ("We cannot generalise to other teams or
--   to cost savings."), and the Script reviewer passed it although the replaced text was in front of it.
-- * The save reviewer once failed a new Script draft for not being saved yet, although it is told the stage is
--   "before-save".
-- * The evaluation judge failed a training Script for its recall and closing sections, which the user's own training
--   script rules require.
-- Each addition is appended once; wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$25. Kept title: facts.retainedNoteTitle, when present, is the note's title. The editor keeps it above the content, and it has been removed from the content you judge. Never ask for it to be added to the content, never fail the content for lacking it and never call it a duplicate.
26. Reworded points: when the brief asks for the note's own text to be rewritten, a point restated in new words that keep its meaning, figure, measure and scope, such as "Finance was not involved" for "The finance team did not take part", is kept. Never ask for the note's original wording back; fail a reworded point only when its meaning, figure, measure or scope changed. Text the user supplied to be used as it stands is judged by item 22 instead.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review'
  AND STRPOS(content, '25. Kept title') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$When stage is "before-save", you are checking a draft before anything is saved: the save, its receipt and its link happen only after you pass it. Judge the content against the brief, and never fail it, or raise a finding, because it is not yet saved, reported or linked.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-reviewer'
  AND STRPOS(content, 'you are checking a draft before anything is saved') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$Caveats: when a targeted edit replaces text, compare its markdown with the text it replaces (the target's find, or that passage in sourceContext). Every caveat, limit or scope that text stated, such as "in one team" or "We cannot generalise to other teams or to cost savings.", must still be stated in the new text or elsewhere in the same section, in any words. Fail an edit that drops one and quote the dropped caveat, unless the current request asks for it to be removed.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'script-edit-quality-reviewer'
  AND STRPOS(content, 'Caveats: when a targeted edit replaces text') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$When you rewrite a passage, such as turning the opening into a question, keep every caveat and limit it states, such as who a result applies to or what it cannot show, in the new wording, unless the user asks for it to be removed.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-script-actions'
  AND STRPOS(content, 'keep every caveat and limit it states') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$A Script for a training session follows the user's training script rules: an objective, the explanation, a recall or practice section and a close on how people will apply it. Unless the user named a different outline, those sections are within the scope of a training Script; never fail them as unrequested or extra.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'outcome-eval-judge'
  AND STRPOS(content, 'A Script for a training session follows') = 0;
