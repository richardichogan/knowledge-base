-- Script saves that should have succeeded were rejected three times and never saved. Asked for a training Script with
-- the user's own sections, or "a script for a training session" built on a few pilot facts, the reviewer demanded the
-- training format's default shape (objectives, practice, recall, feedback) and "concrete scenarios", then rejected the
-- examples and process steps written to satisfy it as invented. A rewrite following the user's pasted feedback ("short
-- sentences and plain words") was failed against the general script advice, and each re-review raised new preferences.
-- The save reviewer now also receives its previous findings. These additions tell the writer and both reviewers how to
-- treat the user's outline, sparse evidence and re-reviews. Each is appended once; wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$8. Outline and evidence: when the user names the sections or outline, that is the structure. Do not require extra sections, or a format's default shape such as objectives, practice, recall and feedback for training, beyond what fits naturally inside the sections they named. Judge specificity against the brief and the evidence actually supplied: never require examples, scenarios, mechanisms, consequences, process steps, frameworks or figures that neither contains, and never fail a piece for lacking detail its sources lack. When the evidence holds only a few facts, a piece that covers all of them accurately in the requested shape meets items 1, 3 and 5. Every finding must be fixable from the brief and evidence alone, without inventing anything.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-review'
  AND STRPOS(content, '8. Outline and evidence') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$previousFindings, when present, are your findings on the version this content corrects. Check each one and return it only if it is still unresolved. Raise a new finding only for a material failure the correction introduced, never for a part you already accepted or a fresh preference. Never make a demand that conflicts with a previous finding or with the rule that nothing is invented: if a fix would need content the brief and evidence do not contain, do not ask for it. The user's explicit instructions in the brief override the general rules supplied where they conflict, so never fail content for following them. Material means the user would say their brief was not met, a claim is unsupported, a placeholder or presenter direction appears in spoken text, or a requested section is missing; wording you would phrase differently is not material.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'content-quality-reviewer'
  AND STRPOS(content, 'previousFindings, when present') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$The user's explicit instructions in the current request, such as sentence length, plain words or a number of sentences per section, override the general script rules where they conflict; never fail content for following them. Read each requirement by its words and no more strictly: "end with one clear next step" is met by one clear next step, even with a sentence explaining it. Never require examples, scenarios, mechanisms or detail the brief and evidence do not contain. Material means the user would say their request was not met, a claim is unsupported, a placeholder or presenter direction appears in spoken text, or a requested section or its heading is missing; wording you would phrase differently is not material.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'script-edit-quality-reviewer'
  AND STRPOS(content, 'Read each requirement by its words') = 0;

UPDATE athena_memories
SET content = content || E'\n' || $add$SPARSE SOURCES. When the user's material gives only a few facts, write a concise script built from exactly those facts, in exactly the sections the user named. Practice in a training script can be the audience restating or applying the supplied facts. Do not add scenarios, mechanisms, consequences, examples, frameworks or process steps the material does not contain, and never put presenter or facilitation directions, such as "pause here" or "show the slide", into spoken text. The user's explicit instructions for this script, such as short sentences or a set number of sentences per section, override the general script advice and rules where they conflict.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'script-writing'
  AND STRPOS(content, 'SPARSE SOURCES.') = 0;
