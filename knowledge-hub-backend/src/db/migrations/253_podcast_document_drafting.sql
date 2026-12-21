INSERT INTO athena_memories (id,kind,content,scope_type,scope_value,status,origin)
SELECT gen_random_uuid(),kind,
  replace(replace(content,
    'later paragraphs and supporting bullets', 'later paragraphs'),
    'Keep the supporting bullets selective and concise, not an exhaustive list or a repeat of the synopsis. Highlight',
    'Highlight') || E'\nDo not generate a bullet section.',
  'feature','podcast-document-drafting',status,origin
FROM athena_memories source
WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-script-drafting'
  AND NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature'
    AND scope_value='podcast-document-drafting');

INSERT INTO athena_memories (id,kind,content,scope_type,scope_value,status,origin)
SELECT gen_random_uuid(),kind,
  replace(replace(content,
    'Put a blank line between every sentence of the intro, synopses and bullet text for the Elgato presenter.',
    'Put a blank line between every sentence of the intro and synopses for the Elgato presenter.'),
    'Keep multiple sentences of a bullet in that same bullet array item. Write each bullet without a bullet symbol. These are real newline characters in the JSON string values.',
    'These are real newline characters in the JSON string values.') || E'\nDo not generate a bullet section.',
  'feature','podcast-document-draft-contract',status,origin
FROM athena_memories source
WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-script-draft-contract'
  AND NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature'
    AND scope_value='podcast-document-draft-contract');
