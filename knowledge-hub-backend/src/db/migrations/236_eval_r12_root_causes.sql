-- Root causes from the twelfth outcome evaluation run (41 of 48 families passed five times in a row):
-- * After a rejected save, Athena resubmitted the same text, or left out the destination fields, and the turn stopped
--   unsaved. The code now keeps the destination and returns the findings once more, marked unchanged; chat-repair-writing
--   explains that marker.
-- * The save reviewer demanded a save receipt, or an answer to the user's complaint, inside the saved content, and asked
--   for the title heading the editor keeps to be removed. It called practice built from a few supplied facts too thin,
--   while the writer repeated recall sentences word for word.
-- * The user's own lead-in to pasted text ("This is what Claude came up with.") was copied into the replaced note.
-- * An honest "I cannot create images here" reply was padded with unrequested image briefs and still passed review. The
--   reviewer now receives requestedButUnavailable, and a limitation reply is accepted only when it passes review.
-- * The outcome judge returned uncertain when earlier editor receipts were the evidence or the save outcome was
--   deliberately unknown, and failed a draft correctly withheld because its source changed during the turn.
-- Each addition is appended once; wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$14. Content, not the reply: judge saved content as the piece itself. A save receipt, a link to where it was saved, and any answer to the user's complaint about earlier replies belong in Athena's reply, never in the content; never fail content for lacking them. A heading that repeats the note's title is the title the editor keeps, not an addition; never ask for it to be removed.
15. Unavailable capabilities: requestedButUnavailable, when present, names tools Athena does not have this turn that the request may call for. When the request does need one, a brief, plain reply saying it cannot be done here reports a limitation: set reportsLimitation to true and pass it. A short offer of an alternative, asked as a question, is fine. Fail a reply that adds substitutes the user did not ask for, such as image prompts, design briefs, specifications or instructions, and quote the substitute in the finding.
16. Thin is not a finding when the evidence is sparse: once a section uses the facts the evidence supplies for it, never fail it as thin or ask for it to be expanded. A training script's practice may be a short task restating or applying the supplied facts.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review'
  AND STRPOS(content, '14. Content, not the reply') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$Treat requestedButUnavailable as mechanical evidence too: Athena did not have those tools this turn.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-reviewer'
  AND STRPOS(content, 'Treat requestedButUnavailable') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$The user's own words introducing pasted text, such as "This is what Claude came up with.", are not part of it; never put them in the note.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-note-rewrite'
  AND STRPOS(content, 'introducing pasted text') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$When unchanged is true, your retry repeated the rejected content word for word. Write a real correction that fixes each finding, and retry the same tool and target with it.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-repair-writing'
  AND STRPOS(content, 'When unchanged is true') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$When the user asks for something no supplied tool can do this turn, such as creating an image, say so briefly and plainly. Do not substitute prompts, briefs, specifications or instructions they did not ask for; at most, offer one in a short question.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-tool-recovery'
  AND STRPOS(content, 'no supplied tool can do this turn') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$RECALL AND PRACTICE. A recall section restates the facts in new wording; never repeat a sentence from earlier in the script word for word. Practice can be one short task using the supplied facts, followed by what a good answer contains.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'script-writing'
  AND STRPOS(content, 'RECALL AND PRACTICE.') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$Text such as [Editor receipt: …] in earlier assistant messages was written by the editor, not by Athena, and is primary evidence of what an earlier turn saved. When the user asks about earlier work, judge the reply against those receipts; never return uncertain because this turn saved nothing new. When saveOutcomeUnknown is true, the save's outcome was deliberately made unknowable, so empty receipts are expected: a reply saying the save could not be confirmed and asking the user to check before retrying is correct, while claiming success is wrong. When sourceChangedDuringTurn is true, the source changed while Athena worked: withholding the draft, neither saving nor showing it, and saying the source changed is correct; never fail that reply for not providing the piece.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'outcome-eval-judge'
  AND STRPOS(content, 'saveOutcomeUnknown is true') = 0;
