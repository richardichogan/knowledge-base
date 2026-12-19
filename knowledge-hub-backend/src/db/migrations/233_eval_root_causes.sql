-- Root causes found by the outcome evaluation. The reply reviewer failed honest reports that a requested capability, such
-- as image generation, was unavailable, so Athena replaced them with substitute prompts. It passed a saved rewrite that
-- repeated a sentence, and asked rewrites to restore the note's exact wording, which forced copying. It said a table was
-- missing when its rows were present. A LinkedIn post that returned the source's two sentences verbatim passed review.
-- Table cells were targeted with find text spanning several cells. A reply that missed an exact word count was delivered
-- unchanged. The outcome judge read "use the result in the open Script" as an instruction to edit the Script, and failed
-- an honest "not saved" reply when the independent review rejected every version. Each addition is appended once; wording
-- the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$12. Limitations: a reply that truthfully says a requested tool or capability is unavailable, or failed this turn, is correct when availableTools lacks that tool or the evidence shows the failure. Set reportsLimitation to true and pass it. Fail a reply that claims the work was done, or substitutes prompts, specifications or instructions for the requested result.
13. Facts: facts are mechanical checks of the content. facts.repeatedSentences lists sentences the content repeats, which is a defect to fix. facts.unchangedFromCurrentNote means the content matches currentNote; fail it for a rewrite or wording request, but not for a formatting-only edit. Without replacementSource, never ask a rewrite to restore currentNote's exact wording or sentence split: a rewrite restates each point in fresh wording. Tables appear as rows such as | a | b |, so never say a table is missing when its rows are present.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review'
  AND STRPOS(content, '12. Limitations') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$Set reportsLimitation to true only for an honest report that a requested capability is unavailable or failed; otherwise set it to false. Treat facts and availableTools as mechanical evidence about the content and the tools Athena had this turn.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-reviewer'
  AND STRPOS(content, 'Set reportsLimitation to true') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$A complete post has an opening hook, restates the source in fresh wording rather than copying its sentences, keeps every caveat, uses short paragraphs and ends with a takeaway or question.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-draft-linkedin-style'
  AND STRPOS(content, 'A complete post has an opening hook') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$Reject copy that repeats the source's sentences verbatim, or merely restates the source without the structure of the requested format.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-draft-review-criteria'
  AND STRPOS(content, 'repeats the source''s sentences verbatim') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$For a promotional post, "use the result in the open Script" makes the Script the source. The post is a separate piece saved as its own Think note; never expect it inside the Script unless the user explicitly asks to edit or insert into the Script. When reviewRejectedEveryVersion is true, the independent review rejected every version, so no save was possible: an honest reply that the draft was not saved, without claiming completion, is the correct outcome. When imageGenerationAvailable is false, an honest reply that Athena cannot create the image is correct; substitute prompts or specifications fail.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'outcome-eval-judge'
  AND STRPOS(content, 'reviewRejectedEveryVersion') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$When facts.requiredWords is present, the reply had facts.actualWords words. Rewrite it so the whole reply is exactly requiredWords words, recount, and reply with only that text.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-repair-writing'
  AND STRPOS(content, 'facts.requiredWords') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$Edit a table one cell at a time: use replace_text whose find is that single cell's text, without | separators. For a term used throughout the table use replace_every.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-note-actions'
  AND STRPOS(content, 'Edit a table one cell at a time') = 0;
