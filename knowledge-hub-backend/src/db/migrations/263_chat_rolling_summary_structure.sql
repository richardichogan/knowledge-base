-- The chat's rolling summary becomes structured JSON (goal, decisions, open questions, narrative and the items the
-- conversation says were read), and each read claim is checked against the chat's read record before it is stored
-- (docs/specs/athena-context-management.md §8 and §11.8). The summariser's last fixed sentence and the two history
-- lead-ins move here from code.
-- chat-rolling-summary: the shipped seed is replaced; wording the owner has changed is kept and the new text is
-- appended once to the latest active entry.
UPDATE athena_memories
SET content = $new$Fold the older messages into this conversation's rolling summary. The input is a JSON object: previousSummary is the summary so far (null when there is none yet), messages are the older messages to fold in, oldest first, and limits gives the most decisions, open questions and read claims to keep and the longest narrative in characters.
Return the summary's fields:
- goal: what the user is trying to achieve in this conversation now, or an empty string when that is unclear.
- decisions: what the user has agreed or decided. A proposal or an assistant suggestion becomes a decision only once the user agreed to it.
- openQuestions: questions still waiting for an answer.
- narrative: concise plain prose covering the rest of the relevant discussion and the work created.
Preserve user corrections and constraints, explicit source identities and provenance, and unresolved uncertainty. Distinguish proposals and assistant claims from confirmed decisions or verified facts.
Merge previousSummary with the new messages: keep what still matters, drop decisions and questions that were superseded or answered, and stay within limits, keeping the newest items when something has to go.
Do not invent missing facts or imply that a summary is the complete original conversation.
[when: read-record]
readRecord is the server's record of the items actually read in this chat, newest first. In readClaims, list each item the conversation says was read, keeping earlier claims from previousSummary unless they were superseded. Give the item's kind and id from readRecord when it is listed there; otherwise give null for both. A claim is not evidence: the server checks every claim against the read record and marks any it cannot confirm with verified: false. Do not state what was read in the narrative or decisions.
[when: user-only]
messages holds only the user's messages. The assistant's replies are withheld because sources are excluded from this chat; do not guess what the assistant said.$new$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-rolling-summary'
  AND content = $old$Fold the given older messages into a single short rolling summary of this ongoing conversation. Use concise plain prose to capture the relevant discussion, decisions, created work and open questions. Preserve user corrections and constraints, explicit source identities and provenance, and unresolved uncertainty. Distinguish proposals and assistant claims from confirmed decisions or verified facts. If a previous summary is given, merge it with the new messages; retain important context and clarify what has been superseded.$old$;

UPDATE athena_memories
SET content = content || E'\n' || $add$The input is a JSON object: previousSummary is the summary so far (null when there is none yet), messages are the older messages to fold in, oldest first, and limits gives the most decisions, open questions and read claims to keep and the longest narrative in characters.
Return the summary's fields:
- goal: what the user is trying to achieve in this conversation now, or an empty string when that is unclear.
- decisions: what the user has agreed or decided. A proposal or an assistant suggestion becomes a decision only once the user agreed to it.
- openQuestions: questions still waiting for an answer.
- narrative: concise plain prose covering the rest of the relevant discussion and the work created.
Merge previousSummary with the new messages: keep what still matters, drop decisions and questions that were superseded or answered, and stay within limits, keeping the newest items when something has to go.
Do not invent missing facts or imply that a summary is the complete original conversation.
[when: read-record]
readRecord is the server's record of the items actually read in this chat, newest first. In readClaims, list each item the conversation says was read, keeping earlier claims from previousSummary unless they were superseded. Give the item's kind and id from readRecord when it is listed there; otherwise give null for both. A claim is not evidence: the server checks every claim against the read record and marks any it cannot confirm with verified: false. Do not state what was read in the narrative or decisions.
[when: user-only]
messages holds only the user's messages. The assistant's replies are withheld because sources are excluded from this chat; do not guess what the assistant said.$add$,
    updated_at = NOW()
WHERE id = (SELECT id FROM athena_memories
             WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-rolling-summary' AND status = 'active'
             ORDER BY created_at DESC, id DESC LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM athena_memories
                   WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'chat-rolling-summary' AND status = 'active'
                     AND STRPOS(content, '[when: read-record]') > 0);

-- chat-history-summary: frames the stored summary in the model's history. Each "[when: key]" section is sent only when
-- it applies: reads when the summary lists read claims, and one of the conversation or user-only lead-ins, which sit
-- directly before the summary's JSON. shortened follows an earlier message sent as its opening only, and withheld
-- stands for earlier messages left out to keep the history within its budget (ai/historyBudget.ts); both name
-- read_past_chat with this chat's id ({{chatId}}), so what was left out can be read back.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '044ab289-7d65-4919-8982-ed3c4352f9db'::uuid, 'instruction', $prompt$The JSON object after this text summarises the older part of this conversation. It is a summary, not the original messages: details may be missing and the exact wording is not shown. goal is what the user was trying to achieve, decisions are what the user agreed, openQuestions were still unanswered when the summary was written, and narrative covers the rest.
[when: reads]
reads lists the items the conversation said were read. verified: true means the read record confirmed the read when the summary was written, and completeness gives how much was read; the readRecord in your working state shows any change since. verified: false means the read could not be confirmed: treat the item as unread and read it before relying on it.
[when: conversation]
Earlier in this conversation (summarised for brevity):
[when: user-only]
Earlier user messages (summarised for brevity; assistant replies and the ordinary summary are not included):
[when: shortened]
[…the remaining {{count}} characters of this earlier message are not repeated here to keep the request small; they are still in the chat. If the user asks about that part, read it with read_past_chat using sessionId {{chatId}} and a query naming it, rather than guessing what it said.]
[when: withheld]
{{count}} earlier messages of this conversation are left out here to keep the request small; the messages after this note are the most recent ones. The left-out messages are still in the chat: if the request depends on one, read it with read_past_chat using sessionId {{chatId}} and a query naming what you need, rather than guessing what it said.$prompt$, 'feature', 'chat-history-summary', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='chat-history-summary')
ON CONFLICT (id) DO NOTHING;
