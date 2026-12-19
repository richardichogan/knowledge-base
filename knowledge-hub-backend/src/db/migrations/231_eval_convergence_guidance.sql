-- The outcome evaluation's start-again, retry, chat-draft and combine-sources families kept failing after their repairs.
-- A note opened from the context menu arrived with its title only, and Athena told the user it could see only the
-- title; page context now names the read that returns the content. Rewrites of the open note were failed for adding
-- headings or connective sentences, as if a rewrite had to reproduce the note. Script re-reviews raised new findings on
-- sections they had already accepted and miscounted sentences, so the repair broke one rule while fixing another;
-- re-reviews now receive mechanical sentence and word counts and the sections unchanged since the last review. New
-- Scripts were saved with the whole script under one heading, which cannot be divided into slides; saving one is now
-- refused. Each addition is appended once; wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$When the document context says contentInContext is false, only the document's title is here. Read the document with the tool and arguments named in readWith before you answer about it or draft from it. Never say you can only see the title, and never ask the user to paste its content.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-page-beyond-document'
  AND STRPOS(content, 'contentInContext is false') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$10. Rewriting the open note: without replacementSource, a rewrite of currentNote is a new version of it. It may reorder and restructure the note, add headings, and add connective or explanatory sentences that restate, explain or apply facts in currentNote or the evidence; never require it to keep currentNote's wording, and never forbid structure the brief does not forbid. Fail it only for a fact, figure, mechanism, outcome or source that neither currentNote nor the evidence contains, a point of currentNote dropped without the user asking, or a miss against the brief. Item 7 applies only when replacementSource is present.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review'
  AND STRPOS(content, '10. Rewriting the open note') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$A whole rewrite of the open note turns its points into complete, finished prose in the requested shape. You may add headings and connective wording, but never a fact, figure, interpretation or source line that the note and the evidence do not contain, and keep every point of the note unless the user asked to drop it.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-note-rewrite'
  AND STRPOS(content, 'A whole rewrite of the open note') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$unchangedSections, when present, lists the sections whose text is identical to the version you last reviewed. You accepted them then unless a previousFindings item names them, so raise no new finding on them. sectionStats gives each section's sentence and word counts, measured mechanically: use them for any sentence-count or length requirement and never recount. A connective, framing or audience-facing sentence that restates, explains or applies supplied facts is not an unsupported claim; flag only a new fact, figure, mechanism, comparison, outcome or source.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'script-edit-quality-reviewer'
  AND STRPOS(content, 'unchangedSections, when present') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$Fix each finding without breaking any other requirement of the brief, such as the number of sentences per section. Change only the sections the findings name and leave every other section exactly as it is.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review-repair'
  AND STRPOS(content, 'Fix each finding without breaking') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$SECTIONS IN A NEW SCRIPT. A new Script has at least two headed sections, each with its own spoken text, because a script under one heading cannot be divided into slides. Even when the material holds only a few facts, give the opening and the close, or each part of the format's shape, a section of its own. Never put the whole script under one heading.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'script-writing'
  AND STRPOS(content, 'SECTIONS IN A NEW SCRIPT') = 0;
