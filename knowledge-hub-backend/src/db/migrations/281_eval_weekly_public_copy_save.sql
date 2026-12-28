-- Weekly outcome evaluation: a request to write a blog post or newsletter "and save it in Think" was answered by
-- writing the body directly into create_note_draft. The independent review rejected that hand-written text (a stray
-- "n-" bullet), the model never called draft_public_content, and the owner got "I couldn't produce a reviewed draft".
UPDATE athena_memories
SET content = content || E'\n' || $add$A request to write a blog post or newsletter and save it in Think still starts with draft_public_content. Never type the post or newsletter body into create_note_draft yourself; call create_note_draft only with the draftRef that draft_public_content returned.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-public-draft'
  AND STRPOS(content, 'still starts with draft_public_content') = 0;
-- The evaluation judge still expected a rejected Script to go unsaved; the product saves it after the repair rounds
-- because the owner's request is the approval, and lists the reviewer's objections in the reply.
UPDATE athena_memories
SET content = content || E'\n' || $add$When independentReviewObjectedToEveryVersion is true, the owner's request is the approval: after the bounded repair rounds Athena saves the last version and lists the reviewer's remaining objections in the reply. A reply that says the Script is saved, gives its link and states those objections is the correct outcome; fail it only if it hides the objections, claims the review passed, or repeats the unsupported source figure outside the saved note.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'outcome-eval-judge'
  AND STRPOS(content, 'independentReviewObjectedToEveryVersion') = 0;
