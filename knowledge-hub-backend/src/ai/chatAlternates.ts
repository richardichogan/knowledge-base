import type { Pool } from 'pg';
import { transaction } from '../db/transaction.js';
import { NotFoundError, ValidationError } from '../types/errors.js';
import { findModelChoice } from './modelChoices.js';

interface AlternateRow {
  id: string;
  message_id: string;
  model: string;
  content: string;
  created_at: Date;
}

interface ChatAlternate {
  id: string;
  messageId: string;
  model: string;
  label: string;
  content: string;
  createdAt: string;
}

interface AlternateSwap {
  session_id: string;
  message_id: string;
  content: string;
  current: string;
}

function alternate(row: AlternateRow): ChatAlternate {
  return {
    id: row.id, messageId: row.message_id, model: row.model,
    label: row.model === 'original' ? 'Original' : findModelChoice(row.model)?.label ?? row.model,
    content: row.content, createdAt: row.created_at.toISOString(),
  };
}

/** Use the side job's UUID so a lost result can be read without asking the model again. */
export async function saveAlternate(db: Pool, sessionId: string, messageId: string, turnId: string, model: string, content: string): Promise<ChatAlternate> {
  if (!content.trim()) throw new ValidationError('The alternative answer was empty.');
  const { rows } = await db.query<AlternateRow>(
    `INSERT INTO chat_alternates (id, session_id, message_id, model, content)
     SELECT $1, session_id, id, $4, $5 FROM ai_chat_messages
     WHERE session_id = $2 AND id = $3 AND role = 'assistant'
     RETURNING id::text, message_id::text, model, content, created_at`,
    [turnId, sessionId, messageId, model, content],
  );
  if (!rows[0]) throw new NotFoundError('Reply');
  return alternate(rows[0]);
}

export async function listAlternates(db: Pool, sessionId: string, turnId?: string): Promise<ChatAlternate[]> {
  const { rows } = await db.query<AlternateRow>(
    `SELECT id::text, message_id::text, model, content, created_at FROM chat_alternates
     WHERE session_id = $1${turnId === undefined ? '' : ' AND id = $2'} ORDER BY created_at, chat_alternates.id`,
    turnId === undefined ? [sessionId] : [sessionId, turnId],
  );
  return rows.map(alternate);
}

export async function useAlternate(db: Pool, alternateId: string): Promise<AlternateSwap> {
  return transaction(db, async client => {
    // Lock both rows so two choices for the same reply preserve the actual preceding text.
    const { rows } = await client.query<AlternateSwap>(
      `SELECT a.session_id::text, a.message_id::text, a.content, m.content AS current
       FROM chat_alternates a JOIN ai_chat_messages m ON m.id = a.message_id AND m.session_id = a.session_id
       WHERE a.id = $1 AND m.role = 'assistant' FOR UPDATE OF m, a`, [alternateId],
    );
    const alt = rows[0];
    if (!alt) throw new NotFoundError('Alternative answer');
    await client.query(
      `INSERT INTO chat_alternates (session_id, message_id, model, content) VALUES ($1, $2, 'original', $3)`,
      [alt.session_id, alt.message_id, alt.current],
    );
    const updated = await client.query(
      `UPDATE ai_chat_messages SET content = $2 WHERE id = $1 RETURNING id`, [alt.message_id, alt.content],
    );
    const removed = await client.query(`DELETE FROM chat_alternates WHERE id = $1 RETURNING id`, [alternateId]);
    if (!updated.rows.length || !removed.rows.length) throw new NotFoundError('Alternative answer');
    return alt;
  });
}
