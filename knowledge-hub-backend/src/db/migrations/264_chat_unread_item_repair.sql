-- The unread-transcript repair becomes a general check: a reply that discusses an item of the open page with its own
-- reader (transcript, script, campaign, teaser, Blueprint, company) is held until that item is read, in this turn or
-- in an earlier turn when the item has not changed since (docs/specs/athena-context-management.md §8 and §11.8).
-- chat-unread-item-repair replaces chat-unread-transcript-repair; the old shipped wording is dismissed, and wording the
-- owner changed is left as it was.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'f3b1c5e2-6a4d-4f8e-9c21-7d0a5b9e3c64'::uuid, 'instruction', $prompt$Your held reply discusses items of the open page that you have not read in this chat, or that changed after you read them. facts.items lists each one with its reader, the arguments to pass and its state: never-read, preview-only (only a preview or listing was seen) or changed-since-read. Earlier turns, other stages and the page title do not give you an item's content.
Read each listed item now with its reader and arguments, following nextOffset until it is null, then answer the user's request from what the items actually say.
If a read fails, say plainly which item you could not read; do not answer about it from memory, from another stage or from an earlier version.
If the held reply does not depend on the content of a listed item, give it unchanged.$prompt$, 'feature', 'chat-unread-item-repair', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='chat-unread-item-repair')
ON CONFLICT (id) DO NOTHING;

UPDATE athena_memories
SET status = 'dismissed', updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-unread-transcript-repair' AND status = 'active'
  AND content = 'Your held reply discusses this episode''s recording transcript, but you have not read it in this turn. The transcript is what was actually said on the recording; the script is only what was planned, and earlier turns do not give you its text. '
    || 'Read it now with read_podcast_transcript, following nextOffset until it is null, then answer the user''s request from what the transcript actually says, quoting it where that helps. '
    || 'If the read fails, say plainly that you could not read the transcript; do not judge the recording from the script or from memory. '
    || 'If the request was not about this episode''s recording, give your held reply unchanged.';
