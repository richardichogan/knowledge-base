import type { Pool } from 'pg';

export interface TaskNote {
  id: string;
  taskId: string;
  body: string;
  createdAt: string;
  activity?: unknown;
}

/** The task's activity log, led by a synthetic "Task created" entry when none was recorded. */
export async function listTaskNotes(db: Pool, taskId: string): Promise<TaskNote[]> {
  const result = await db.query<Record<string, unknown>>(
    `SELECT id, task_id, body, created_at, activity FROM task_notes WHERE task_id = $1 ORDER BY created_at ASC`,
    [taskId],
  );
  const notes: TaskNote[] = result.rows.map((r) => ({
    id: r['id'] as string,
    taskId: r['task_id'] as string,
    body: r['body'] as string,
    createdAt: String(r['created_at']),
    activity: r['activity'],
  }));
  const hasCreated = result.rows.some((r) => (r['activity'] as { action?: unknown } | null)?.action === 'task-created');
  const created = hasCreated ? undefined
    : (await db.query<{ created_at: Date }>('SELECT created_at FROM tasks WHERE id = $1', [taskId])).rows[0];
  if (created) {
    notes.unshift({ id: `created-${taskId}`, taskId, body: 'Task created',
      createdAt: String(created.created_at), activity: { action: 'task-created' } });
  }
  return notes;
}

export async function addTaskNote(db: Pool, taskId: string, body: string): Promise<TaskNote> {
  const result = await db.query<Record<string, unknown>>(
    `INSERT INTO task_notes (task_id, body, activity) VALUES ($1, $2, '{"actor":"richard","action":"note-added"}') RETURNING id, task_id, body, created_at, activity`,
    [taskId, body],
  );
  const row = result.rows[0] as Record<string, unknown>;
  return { id: row['id'] as string, taskId: row['task_id'] as string, body: row['body'] as string, createdAt: String(row['created_at']), activity: row['activity'] };
}
