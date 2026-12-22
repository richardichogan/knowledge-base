-- Think navigation (the list, filters and tag folders beside the open item) moves out of the note's text into its own
-- per-turn section, and its wording moves out of the web app into settings. The data now lists every tag folder by
-- path without ids, so the folder ids line is updated. The attached-documents sentence is not carried over: the
-- attachments block already sends it whenever a note is open.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '2a23b8bd-7228-4ccb-b513-b2220082c7e7'::uuid, 'instruction', $prompt$This is what the Think list and its filters show beside the open item; it is not the item's content. The Filters section combines a content-type filter and tag folders; both apply to the list together. Tag folders are filters over existing tags, not physical folders. Parent folders include child tags. selectedContentType restricts the list to one content type. folders lists every tag folder by path, without ids. Listed notes are titles only, not evidence that their bodies were read. Read saved records before making content-specific claims. Use read_note_tags for current filing and paginated folder ids, and set_note_tags for requested filing changes.$prompt$, 'feature', 'chat-think-navigation', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='chat-think-navigation')
ON CONFLICT (id) DO NOTHING;
