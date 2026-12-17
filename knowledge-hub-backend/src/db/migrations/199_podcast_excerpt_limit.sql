-- The podcast blog excerpt is published to a 300-character CMS field. Tell the Show Notes skill the limit
-- so new Show Notes stay within it. Only the exact original phrase is replaced; other edits are preserved.
UPDATE athena_memories
SET content = REPLACE(
      content,
      $old$Excerpt (two to three sentences);$old$,
      $new$Excerpt (two to three sentences, 300 characters at most including spaces; count them);$new$
    ),
    updated_at = NOW()
WHERE scope_type = 'skill' AND scope_value = 'podcast-show-notes'
  AND STRPOS(content, $old$Excerpt (two to three sentences);$old$) > 0;
