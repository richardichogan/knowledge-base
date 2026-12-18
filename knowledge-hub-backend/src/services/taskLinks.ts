import type { Pool } from 'pg';
import { NotFoundError } from '../types/errors.js';

export interface TaskLink {
  id: string;
  taskId: string;
  targetType: 'note' | 'document';
  targetId: string;
  targetTitle: string;
  targetUrl: string;
  createdAt: string;
}

export interface TaskLinkInput {
  targetType: string;
  targetId: string;
  targetTitle?: string | undefined;
  targetUrl?: string | undefined;
}

export async function listTaskLinks(db: Pool, taskId: string): Promise<TaskLink[]> {
  const result = await db.query<Record<string, unknown>>(
    `SELECT id, task_id, target_type, target_id, target_title, target_url, created_at FROM task_links WHERE task_id = $1 ORDER BY created_at ASC`,
    [taskId],
  );
  return result.rows.map((r) => ({
    id: r['id'] as string,
    taskId: r['task_id'] as string,
    targetType: r['target_type'] as TaskLink['targetType'],
    targetId: r['target_id'] as string,
    targetTitle: r['target_title'] as string,
    targetUrl: (r['target_url'] as string) ?? '',
    createdAt: String(r['created_at']),
  }));
}

/** Links an item to a task; an existing link for the same target is returned with `created: false`. */
export async function addTaskLink(db: Pool, taskId: string, input: TaskLinkInput): Promise<{ link: TaskLink; created: boolean }> {
  const result = await db.query<Record<string, unknown>>(
    `INSERT INTO task_links (task_id, target_type, target_id, target_title, target_url)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (task_id, target_type, target_id) DO NOTHING
         RETURNING id, task_id, target_type, target_id, target_title, target_url, created_at`,
    [taskId, input.targetType, input.targetId, input.targetTitle ?? '', input.targetUrl ?? ''],
  );
  if (result.rows.length === 0) {
    // Already linked — fetch existing
    const existing = await db.query<Record<string, unknown>>(
      `SELECT id, task_id, target_type, target_id, target_title, target_url, created_at FROM task_links WHERE task_id=$1 AND target_type=$2 AND target_id=$3`,
      [taskId, input.targetType, input.targetId],
    );
    const r = existing.rows[0] as Record<string, unknown>;
    const link: TaskLink = { id: r['id'] as string, taskId: r['task_id'] as string, targetType: r['target_type'] as TaskLink['targetType'], targetId: r['target_id'] as string, targetTitle: r['target_title'] as string, targetUrl: (r['target_url'] as string) ?? '', createdAt: String(r['created_at']) };
    return { link, created: false };
  }
  const r = result.rows[0] as Record<string, unknown>;
  const link: TaskLink = { id: r['id'] as string, taskId: r['task_id'] as string, targetType: r['target_type'] as TaskLink['targetType'], targetId: r['target_id'] as string, targetTitle: r['target_title'] as string, targetUrl: (r['target_url'] as string) ?? '', createdAt: String(r['created_at']) };
  return { link, created: true };
}

export async function deleteTaskLink(db: Pool, taskId: string, linkId: string): Promise<void> {
  const result = await db.query(`DELETE FROM task_links WHERE id = $1 AND task_id = $2`, [linkId, taskId]);
  if (result.rowCount === 0) throw new NotFoundError(`Link ${linkId} not found`);
}
