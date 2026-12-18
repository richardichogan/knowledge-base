/**
 * services/noteExtractions.ts — what was done with a passage of a note.
 */
import type { Pool } from 'pg';
import { NotFoundError } from '../types/errors.js';

interface ExtractionRow { id: string; quote: string; action: string; target_type: string | null; target_id: string | null; target_label: string; created_at: string }

export interface NoteExtractionInput {
  quote: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  targetLabel: string;
}

function extractionView(row: ExtractionRow): Record<string, unknown> {
  return { id: row.id, quote: row.quote, action: row.action, targetType: row.target_type, targetId: row.target_id,
    targetLabel: row.target_label, createdAt: row.created_at };
}

export async function listNoteExtractions(db: Pool, noteId: string): Promise<Array<Record<string, unknown>>> {
  const { rows } = await db.query<ExtractionRow>(
    `SELECT id, quote, action, target_type, target_id, target_label, created_at
         FROM note_extractions WHERE note_id = $1 ORDER BY created_at`, [noteId]);
  return rows.map(extractionView);
}

export async function createNoteExtraction(db: Pool, noteId: string, input: NoteExtractionInput): Promise<Record<string, unknown>> {
  const { rows } = await db.query<ExtractionRow>(
    `INSERT INTO note_extractions (note_id, quote, action, target_type, target_id, target_label)
       SELECT n.id, $2, $3, $4, $5, $6 FROM notes n WHERE n.id = $1
       RETURNING id, quote, action, target_type, target_id, target_label, created_at`,
    [noteId, input.quote, input.action, input.targetType, input.targetId, input.targetLabel]);
  const row = rows[0];
  if (!row) throw new NotFoundError(`Note ${noteId} not found`);
  return extractionView(row);
}

export async function deleteNoteExtraction(db: Pool, noteId: string, extractionId: string): Promise<void> {
  await db.query('DELETE FROM note_extractions WHERE id = $1 AND note_id = $2', [extractionId, noteId]);
}
