-- The outcome judge saw raw evaluator counters and fixture switches, and the user's supplied replacement labelled as the
-- original, so it failed correct replacements as "unchanged" and queued edits as promises. The evaluator now sends readable
-- evidence; this explains its fields. Appended once to the existing editable guidance; any wording the user changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$savedContent is the readable stored text of each note after the turn, and receipts are the ids of confirmed saves. noteBeforeTurn is the open note before the turn, and suppliedReplacement is text the user supplied to replace it: when the user asked for that replacement, a note matching it is the correct outcome. noteEditsQueued lists edits Athena queued for the open note. The editor applies them as soon as the reply arrives and savedContent shows the result, so a reply reporting queued edits is accurate, not a promise or preview, when savedContent shows them applied and receipts include the note. Each queued-edit line in the reply gives Athena's description of the change with its kind in brackets, never the replacement text itself; judge the change from savedContent. A flag such as saveOutcomeUnknown or sourceChangedDuringTurn appears only when that circumstance occurred.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'outcome-eval-judge'
  AND STRPOS(content, 'noteEditsQueued') = 0;
