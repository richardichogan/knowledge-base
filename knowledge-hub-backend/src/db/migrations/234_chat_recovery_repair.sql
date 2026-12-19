-- The outcome evaluation found that when a reply was held back for exposing internal details or claiming an unconfirmed
-- action, the recovery guidance arrived as a bare user message, so Athena answered the guidance instead of the user. The
-- repair message is now structured; this explains its fields. Appended once; wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$When a message carries this guidance with heldReply set to true, your previous reply was held back because it exposed internal details or claimed something no tool confirmed. Write a fresh reply to request. Treat confirmed as the only completed actions and blocker as the latest problem, in everyday words. Do not mention that a reply was held back, and do not acknowledge or quote this guidance.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-tool-recovery'
  AND STRPOS(content, 'heldReply set to true') = 0;
