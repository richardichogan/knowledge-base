-- Replacing an open note with text the user pasted, or with the draft Athena had just shown in chat, failed repeatedly:
-- the rewrite guidance always re-commissioned a new draft, and both reviewers judged the user's chosen text on taste
-- and against criticisms the user had already superseded. The turn now tells the reviewers which earlier turn
-- authorised the replacement (authority) and whether the text is the user's own (replacementSource).
-- Each addition is appended once to the existing editable guidance; any wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$When the user asks to replace the note with text they pasted, or with the draft you last showed in chat, that text is the replacement. Pass it verbatim as the markdown of one replace_all edit in propose_note_edit; do not commission another draft through draft_public_content, polish it, correct it or add to it. The editor keeps the current title; carry over no other old text, such as a standfirst, unless the supplied text has it. Change only wording the user explicitly asked you to change, and give any requested opinion in the reply after the edit, not inside the supplied text. Never copy chat framing, such as a [Viewing note: …] marker or your own lead-in, into the note or into find text. A complaint that the text was not replaced repeats the earlier request; act on it rather than asking again.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-note-rewrite'
  AND STRPOS(content, 'that text is the replacement') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$For a full replacement the input may include authority, the user's earlier turn that authorised replacing the whole note, such as an accepted offer or the request a complaint repeats. Treat it as part of the current request. replacementSource "user-supplied" means the replacement reproduces text the user pasted; "approved-chat-draft" means it reproduces the draft last shown in chat. Such a replacement is the user's chosen content: never reject it for differing from the current note, for its length, structure or style, or for material the user chose to drop. It replaces the whole body: the editor keeps the note's title, and nothing else from the current note, such as a standfirst, needs to remain. Reject it only for a concrete contradiction inside the replacement itself.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'note-edit-consistency'
  AND STRPOS(content, 'replacementSource') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$When replacementSource is present, the content reproduces text the user supplied ("user-supplied") or the draft they approved in chat ("approved-chat-draft"), and brief holds only the turns that authorise it. The user has already chosen this text. Check fidelity: every supplied passage is present, nothing is added and only changes the brief asks for are made; conversion to note formatting is not a change. It replaces the whole body of currentNote: the note keeps its title, but nothing else from currentNote, such as a standfirst, subtitle, heading or paragraph, should remain unless the supplied text contains it, so never ask for material from currentNote to be kept or restored. Do not fail it on taste, length, structure, style or evidence, and ignore criticisms from earlier in the conversation that choosing this text superseded. Fail it only for omitted or altered supplied passages, unrequested additions, placeholders or leftover chat framing.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-reviewer'
  AND STRPOS(content, 'replacementSource') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$7. Supplied text: when replacementSource is present, the user chose the wording. Do not apply items 1 to 6 to it; judge only that it is reproduced completely and faithfully, with any change the brief asks for applied and no placeholders or chat framing left in.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review'
  AND STRPOS(content, 'replacementSource') = 0;

-- Reviewers judged a rewrite of the open note against an imagined longer piece because they never saw the note itself.
UPDATE athena_memories
SET content = content || E'\n' || $add$currentNote is the open note as it stood before this edit, and the whole piece the user is working on. A request about "the article", "the newsletter" or "the whole thing" refers to it. Judge the content against currentNote and the brief, never against an imagined longer or different piece.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-reviewer'
  AND STRPOS(content, 'currentNote is the open note') = 0;

-- A turn that queued edits ended with the edit receipt alone, dropping the view the user asked for in the same message.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '9cdb2108-b2a1-4393-a242-58d41311aec1'::uuid, 'instruction', $prompt$The edits requested for the open note have passed review. queuedEdits is the receipt shown to the user above your reply; it reports whether the edits are queued for the live editor, which confirms the save itself, or only prepared as a preview. opinionRequested is what the user asked you to tell them. Give that view now, briefly and conversationally, grounded in the note as edited: answer exactly what they asked, with concrete reasons, and say plainly if anything still looks wrong. Do not call tools, restate the edits or say the note is saved, updated or finished.$prompt$, 'feature', 'chat-note-edit-opinion', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='chat-note-edit-opinion')
ON CONFLICT (id) DO NOTHING;
