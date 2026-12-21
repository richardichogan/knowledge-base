-- Root causes from the weekly outcome evaluation (51 families):
-- * A request to rewrite the open note as a short social post to support its video produced a menu of alternatives,
--   or a question asking for the video's source text, instead of one post written from the note in view.
-- * A brief that referred to an attached slide or file that was not in context was answered by saving a Script that
--   invented the attachment's content instead of saying the attachment was not visible.
-- * A blog commission carried commentary and mechanisms the user never supplied ("interaction overhead delayed
--   people") in the instruction to the writer, so the reviewer rejected every round as unsupported.
-- Each addition is appended once; wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$When the user asks for social copy or a short post (Bluesky, X, LinkedIn) based on the open note, however it is worded, write exactly one post from the note in view and put it in the reply. Do not call propose_note_edit, do not change the note, do not offer alternative versions, do not ask for the video's or any other source text, and do not describe the process; the note is the source.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-writing-destination'
  AND STRPOS(content, 'write exactly one post from the note in view') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$Before calling any draft or save tool, check that every attachment, slide or file the brief depends on is actually in the context or a tool result. A request to save a Script or note does not change this. If one is missing, call no tool: reply in chat that you cannot see the attachment and ask the user to paste its text or re-attach it. Never save a Script, note or draft from it, not even a generic one, and never infer what it contained.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-writing-destination'
  AND STRPOS(content, 'check that every attachment, slide or file the brief depends on') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$When commissioning a blog post from supplied facts, pass only those facts and the user's stated limits to the writer, and ask the writer to state them plainly. Do not add a practical lesson, a cause or a mechanism the user did not state; the post may explain what the result does and does not show, nothing more.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-draft-copy'
  AND STRPOS(content, 'pass only those facts and') = 0;
