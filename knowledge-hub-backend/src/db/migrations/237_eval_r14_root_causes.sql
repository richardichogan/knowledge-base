-- Root causes from the fourteenth outcome evaluation run (41 of 48 families passed; six reached the repair limit):
-- * Asked about, or to add to, the note open in view, Athena had only its title and re-read it or asked for it. The
--   open note's text is now supplied with the page and counts as read, and a deletion or replacement of a section
--   added earlier in the same turn is folded into that addition.
-- * For a whole-note replacement with supplied text, the reviewer judged the request around the pasted text, the
--   title the editor keeps and lines carried over from the old note as if they were the supplied text, and called
--   the open note "a different note" when the user named it by topic. The code now supplies only the reproduced
--   text, removes the kept title and lists carried-over lines; the criteria below explain those facts.
-- * Starting a Script again, the Script reviewer reversed its own findings, added requirements the brief never set,
--   treated speech to the audience as presenter advice and missed a Hook figure that was in the first sentence.
-- Each addition is appended once; wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$17. Whole-note replacements: when replacementSource is set, the content replaces the note open in the user's view. That note is the destination even when the user names it by topic, such as "the podcast Prep note"; never call it a different note. facts.retainedNoteTitle is the note's title, which the editor keeps above the replacement and which has been removed from the content; never ask for it to be added or removed. facts.keptFromCurrentNote lists lines the content carried over from the old note that the supplied text does not contain; fail the content for them, quoting them, unless the brief asks to keep that part of the note. Words the user or Athena wrote around the supplied text, such as a lead-in or a closing question, are not part of it; never fail the content for leaving them out. Wording the user asked for literally is authorised. Never name input fields such as facts or replacementSource in a finding; describe the problem in the user's terms.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review'
  AND STRPOS(content, '17. Whole-note replacements') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$Judge only against the explicit brief, the rules and the evidence; never add requirements of your own. Never reverse an earlier finding: a passage changed to satisfy a previous finding must not be failed for that change. Speech addressed to the audience, such as "you'll see" or "ask yourself", is part of the script, not advice to the presenter. scriptEdit.openingSentence is the first sentence the audience hears; when the brief asks the opening to carry a figure or fact, check that sentence and pass the opening when it carries it.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'script-edit-quality-reviewer'
  AND STRPOS(content, 'scriptEdit.openingSentence') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$"The open note", "this note", or a note the user names by its topic, such as "the Prep note", is the document in view. Text under "Content:" above is that document in full unless it says it was excerpted: answer from it and edit it without reading it again.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-page-beyond-document'
  AND STRPOS(content, '"The open note", "this note"') = 0;
