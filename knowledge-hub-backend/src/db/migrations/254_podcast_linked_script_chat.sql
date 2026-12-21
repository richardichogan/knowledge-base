INSERT INTO athena_memories (id,kind,content,scope_type,scope_value,status,origin)
SELECT gen_random_uuid(),'instruction',
  'This episode''s Script is a linked Script document and it is the open note in this chat. This overrides the Script line above. '
  || 'Read it from the supplied note context or with read_podcast_script. Make targeted script edits with propose_note_edit; never use update_podcast_script for this episode. '
  || 'The Script has an Intro and Topics only: do not create or restore a bullet section. Preserve all unrelated content, text colours and delivery cues. '
  || 'Script visuals tools operate on this open Script.',
  'feature','podcast-linked-script-chat','active','manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature'
  AND scope_value='podcast-linked-script-chat');
