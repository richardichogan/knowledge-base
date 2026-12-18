/**
 * ai/memoryFeedback.ts — records reply feedback: 👍 saves the reply as an example for its persona;
 * 👎 + note drafts a *suggested* instruction to approve.
 */
import type { Pool } from 'pg';
import { recordAiDecision } from './aiLedger.js';
import { createMemory, type AthenaMemory } from './athenaMemory.js';
import { draftInstructionFromFeedback } from './memorySuggestions.js';

const EXAMPLE_MAX_CHARS = 8_000;
const REPLY_EXCERPT_MAX_CHARS = 1_000;

export interface ReplyFeedback {
  session: string | null;
  rating: 'up' | 'down';
  note: string;
  personaId: string;
  reply: string;
}

export async function submitReplyFeedback(db: Pool, f: ReplyFeedback): Promise<AthenaMemory | null> {
  const { session, rating, note, personaId, reply } = f;
  let memory: AthenaMemory | null = null;
  if (rating === 'up' && reply.trim() !== '') {
    memory = await createMemory(db, {
      kind: 'example',
      content: reply.slice(0, EXAMPLE_MAX_CHARS),
      scopeType: 'persona',
      scopeValue: personaId,
      origin: 'feedback',
      sourceSessionId: session,
    });
  } else if (rating === 'down' && note !== '') {
    const draft = await draftInstructionFromFeedback(note, reply, personaId);
    memory = await createMemory(db, {
      content: draft.instruction,
      scopeType: draft.scope,
      scopeValue: draft.scopeValue,
      status: 'suggested',
      origin: 'feedback',
      sourceSessionId: session,
      sourceExcerpt: note,
    });
  }

  await db.query(
    `INSERT INTO athena_feedback (session_id, rating, comment, persona, reply_excerpt, memory_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
    [session, rating, note || null, personaId, reply.slice(0, REPLY_EXCERPT_MAX_CHARS) || null, memory?.id ?? null],
  );
  recordAiDecision(db, { kind: rating === 'up' ? 'thumbs-up' : 'thumbs-down', agent: 'athena', targetType: 'chat-reply',
    targetId: session ?? 'unknown', sessionId: session, note, aiContent: reply || null, details: { persona: personaId, memoryId: memory?.id ?? null } });
  return memory;
}
