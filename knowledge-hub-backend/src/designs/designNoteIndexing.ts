import type { Pool } from 'pg';
import { scheduleNoteIndexing } from '../services/noteIndexing.js';
import type { Note } from '../types/index.js';

/** Re-indexes the notes a design change wrote, from their saved rows. */
export async function reindexDesignNotes(db: Pool, noteIds: string[]): Promise<void> {
  for (const noteId of noteIds) {
    const row = (await db.query<{ id: string; content: string; created_at: Date; updated_at: Date; revision: number; linked_items: string[]; status: Note['status']; project_id: string | null }>('SELECT id, content, created_at, updated_at, revision, linked_items, status, project_id FROM notes WHERE id=$1', [noteId])).rows[0]!;
    scheduleNoteIndexing(db, { id: row.id, content: row.content, createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(), revision: row.revision, linkedItems: row.linked_items, status: row.status, ...(row.project_id ? { projectId: row.project_id } : {}) });
  }
}
