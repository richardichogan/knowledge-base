-- In production, the first quality review failed in all 16 reviewed turns over 30 days and only one recovered. Replies that
-- reported visuals queued for a background job were failed four times for "not delivering the visuals", and re-reviews
-- of corrected replies raised new demands each round. Background-job receipts are no longer reviewed and reply
-- re-reviews now receive their previous findings; these additions tell the reviewer how to judge receipts and
-- questions, and give the writer the save rules that the outcome evaluation's complaint and combine-sources cases
-- needed. Each addition is appended once; wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$9. Receipts and questions: a reply that reports a save or work started in the background, such as visuals or research, is a receipt, not the piece. Judge only that it states truthfully, from the evidence, what was done or started and where the result will appear; never fail it for not containing the finished work. A reply that asks only for input the piece cannot be written without is not a draft: set requestsMissingInput rather than failing it, but fail a question whose answer is already in the brief, currentNote or evidence.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review'
  AND STRPOS(content, '9. Receipts and questions') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$When the request names a saved destination, verify the exact destination, item count, format, scope and any required source facts or approvals before writing, then complete the save only in that destination and confirm it with the resulting Link line.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-writing-destination'
  AND STRPOS(content, 'When the request names a saved destination') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$When the destination is a saved Script, produce the complete script in the note using the required script structure and labels rather than a generic article or partial prose, unless the user explicitly limits the scope.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-writing-destination'
  AND STRPOS(content, 'When the destination is a saved Script') = 0;
