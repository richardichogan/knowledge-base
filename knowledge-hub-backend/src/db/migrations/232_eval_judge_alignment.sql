-- The outcome evaluation's offer-in-chat, retry and replace-supplied families kept failing on judgements that contradicted
-- how Think works. The judge failed a replacement for keeping the note's title heading, which Think always keeps; read
-- acceptance of an offer to show text in chat as permission to edit the note; and failed a complete rewrite of a short
-- note for staying close to it. Athena answered an accepted show-in-chat offer with several variants instead of one
-- complete version, and on re-review the quality reviewer asked for changes that reversed its own earlier findings, such
-- as moving the standfirst below the point the user wanted first. Asked for only the opening of a Script, the writer met
-- the two-section rule by adding a transition or preview the user had not asked for, which the reviewer then failed as
-- out of scope. Each addition is appended once; wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$Think keeps the open note's title as its first heading, so after a whole-note replacement or rewrite the title heading stays above the new body; a title heading above text matching suppliedReplacement is the correct outcome, not an addition. When the user accepts an offer Athena made, the offer defines what was accepted: accepting an offer to show text in chat asks for the complete text in the reply, and leaving the note unchanged is then correct. A rewrite of a short note that restates every point and caveat in fresh wording, in the requested order, is a complete rewrite; fail it only for a claim, interpretation or advice the note does not support, a dropped point or caveat, or a missed order, never for staying close to a short original. A standfirst directly under the title stays there, and a point the user asked to put first is first when the standfirst or the paragraph after it leads with it. A new Script needs at least two sections, so when the user limits it to one part, such as the opening, sections that each belong to that part meet the request; fail only a section beyond it, such as a close, transition or preview of later parts.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'outcome-eval-judge'
  AND STRPOS(content, 'title as its first heading') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$When the user accepts your offer to show revised text in chat, reply with one complete revised version of the whole piece, including its title, any standfirst and every point and caveat, in the requested order. Do not add alternative or punchier variants unless the user asks for them, and do not change the note.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-writing-destination'
  AND STRPOS(content, 'accepts your offer to show revised text') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$A whole rewrite keeps the title and a standfirst directly under it at the top. When the user asks for a point first, lead the standfirst or the paragraph after it with that point. Reword every sentence afresh rather than copying the note's sentences, and keep every point and caveat. Add no claim, interpretation, advice, next step, source line or closing summary the note lacks: connective wording only joins points the note already makes.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-note-rewrite'
  AND STRPOS(content, 'Reword every sentence afresh') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$Hold every round to the same standard: never ask for a change that reverses one of your previousFindings or drops a point of currentNote. A standfirst or subtitle directly under the title belongs there. A point the user asked to put first is first when the standfirst or the paragraph after it leads with it, so never ask for the standfirst to be dropped or moved below that point.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-reviewer'
  AND STRPOS(content, 'Hold every round to the same standard') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$11. Part of a script: a new Script has at least two sections. When the user asks for only one part, such as the opening, sections that each belong to that part, such as a hook and an objective, meet the brief; fail only a section beyond it, such as a close, transition or preview of later parts.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review'
  AND STRPOS(content, '11. Part of a script') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$ONLY PART OF A SCRIPT. When the user asks for only one part of a script, such as the opening, every section belongs to that part: divide it into its own steps, such as the hook and the objective. Never add a close, transition, preview or set-up for parts the user did not ask for.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'script-writing'
  AND STRPOS(content, 'ONLY PART OF A SCRIPT') = 0;
