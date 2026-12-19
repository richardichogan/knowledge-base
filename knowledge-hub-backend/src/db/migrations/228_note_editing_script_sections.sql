-- Athena told the user a note was read-only, or to paste text in themselves, when the open note could be edited: the
-- runtime line saying whether the note can change was fixed wording in code. It is now editable guidance read with a
-- noteEditing state each turn.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'e3fd4c67-bd72-420d-8b20-d5bc7146788c'::uuid, 'instruction', $prompt$noteEditing says whether this turn can change the open note. available: propose_note_edit is supplied, and explicitly requested edits apply and save automatically through the live editor. Use delivery=preview only when the user explicitly asks for a preview. Accepting the tool call is not a save receipt; the editor reports whether the save succeeded. Never tell the user to click Apply, paste the text in themselves or open another editor, and never say the note is read-only, locked or cannot be edited from chat. show-in-chat: the user asked to see the text here, so give it in the reply and leave the note unchanged. discussion: the user is discussing the note, not asking for a change, so answer in chat and leave it unchanged. elsewhere: this turn's writing goes to the destination in writingDestination, not the open note. unavailable: no editable note is open or this turn is read-only, so make no claim that the note changed.$prompt$, 'feature', 'chat-note-editing', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='chat-note-editing')
ON CONFLICT (id) DO NOTHING;

-- Scripts written from chat marked sections with numbered or bold title lines, so the Script note showed one card for the
-- whole script and no slide could be attached to a section.
UPDATE athena_memories
SET content = content || E'\n' || $add$SECTION HEADINGS. A Script note shows one card per section, and each card can carry a slide. Start every section with its own level-two heading (## Section name) followed by its spoken text. Never mark sections with numbered or bold title lines, and never use a heading for a sub-point or list item.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'script-writing'
  AND STRPOS(content, 'SECTION HEADINGS') = 0;

-- Drafts failed to save because the draftRef was quoted, labelled or replaced by retyped copy, and read originals were
-- passed as the user's own material.
UPDATE athena_memories
SET content = content || E'\n' || $add$Pass the draftRef exactly as returned, as the whole content or markdown value, with no quotation marks, formatting, labels or surrounding text, and never retype the copy instead. List read originals in sources by the ids the read tools returned. userMaterial is only for the user's own supplied wording.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-public-draft'
  AND STRPOS(content, 'exactly as returned') = 0;
