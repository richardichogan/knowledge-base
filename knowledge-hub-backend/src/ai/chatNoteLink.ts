import type { Pool } from 'pg';
import { getSessionPersona, linkSessionToNote } from './chatSessionStore.js';

/**
 * Moves a chat alongside a note: links it to the note, gives every Plan task linked to the chat a link to the
 * note, and records the move in the chat. Returns how many linked tasks were found.
 */
export async function moveSessionToNote(db: Pool, sessionId: string, noteId: string, noteTitle: string): Promise<number> {
  await linkSessionToNote(db, sessionId, noteId);
  const tasks = await db.query<{ task_id: string }>(`SELECT task_id::text FROM task_links WHERE target_type = 'chat' AND target_id = $1`, [sessionId]);
  for (const t of tasks.rows) {
    await db.query(
      `INSERT INTO task_links (task_id, target_type, target_id, target_title, target_url) VALUES ($1, 'note', $2, $3, $4)
           ON CONFLICT (task_id, target_type, target_id) DO NOTHING`,
      [t.task_id, noteId, noteTitle, `/think?noteId=${noteId}`],
    );
  }
  await db.query(
    `INSERT INTO ai_chat_messages (session_id, role, content, persona, sources) VALUES ($1, 'assistant', $2, $3, $4)`,
    [sessionId, `📓 This conversation now lives with the note **${noteTitle}** in Think — open the note and we carry on there, with everything discussed so far.`, await getSessionPersona(db, sessionId), ['moved_to_note']],
  );
  return tasks.rows.length;
}
