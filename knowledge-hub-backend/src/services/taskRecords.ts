import type { Pool } from 'pg';
import { indexContentItem } from '../ai/foundryIqIndexer.js';
import { env } from '../config/env.js';
import { upsertContentItem } from '../db/queries.js';
import { readChecklist, type ChecklistItem } from './taskChecklist.js';
import { normaliseTaskStatus, type TaskStatus } from './taskStatus.js';

const TASK_SUMMARY_CHARS = 500;

export interface Task {
  id: string;
  title: string;
  body: string;
  status: TaskStatus;
  /** Who/what a Waiting task is waiting on. */
  waitingOn: string | null;
  projectId: string;
  tags: string[];
  priority: 'low' | 'normal' | 'high' | 'urgent';
  task_type: 'standard' | 'cert_session' | 'cert_review';
  dueDate: string | null;
  startDate: string | null;
  endDate: string | null;
  externalUrl: string | null;
  linkedTagId: string | null;
  taxonomyTagIds: string[];
  recurringCadence: 'daily' | 'weekly' | 'fortnightly' | 'monthly' | null;
  checklist: ChecklistItem[];
  /** How many times the due date has been pushed later. */
  rescheduleCount: number;
  archived: boolean;
  /** First linked item (chat/note) — where the task came from. Only set by the list endpoint. */
  origin: { type: string; id: string; title: string; url: string } | null;
  /** Latest Athena assistance state. Only set by the list endpoint. */
  athenaState?: 'help-ready' | 'working' | 'result-ready' | null;
  createdAt: string;
  updatedAt: string;
}

export function rowToTask(row: Record<string, unknown>): Task {
  const DATE_PART_WIDTH = 2;
  const toDate = (val: unknown): string | null =>
    val instanceof Date
      ? `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(DATE_PART_WIDTH, '0')}-${String(val.getDate()).padStart(DATE_PART_WIDTH, '0')}`
      : typeof val === 'string' ? val.slice(0, 'YYYY-MM-DD'.length) : null;
  return {
    id: row['id'] as string,
    title: row['title'] as string,
    body: row['body'] as string,
    status: normaliseTaskStatus(row['status']) ?? 'backlog',
    waitingOn: (row['waiting_on'] as string | null | undefined) ?? null,
    projectId: row['project_id'] as string,
    tags: row['tags'] as string[],
    priority: row['priority'] as Task['priority'],
    task_type: (row['task_type'] as Task['task_type'] | undefined) ?? 'standard',
    dueDate: toDate(row['due_date']),
    startDate: toDate(row['start_date']),
    endDate: toDate(row['end_date']),
    externalUrl: row['external_url'] as string | null,
    linkedTagId: row['linked_tag_id'] as string | null ?? null,
    taxonomyTagIds: ((row['taxonomy_tag_ids'] as string[] | null) ?? []).filter(Boolean),
    recurringCadence: (row['recurring_cadence'] as Task['recurringCadence']) ?? null,
    checklist: readChecklist(row['checklist']),
    rescheduleCount: Number(row['reschedule_count'] ?? 0),
    archived: Boolean(row['archived']),
    origin: typeof row['origin_type'] === 'string'
      ? { type: row['origin_type'], id: String(row['origin_id'] ?? ''), title: String(row['origin_title'] ?? ''), url: String(row['origin_url'] ?? '') }
      : null,
    ...('athena_state' in row && { athenaState: (row['athena_state'] as Task['athenaState']) ?? null }),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
  };
}

/**
 * Mirrors a task into content_items (FTS) and best-effort pushes it into
 * Foundry IQ (semantic search) so it's queryable via search_knowledge_base —
 * previously tasks lived only in the `tasks` table with their own dedicated
 * structured tool, invisible to Athena's general knowledge-base search.
 */
export async function syncTaskToTimeline(db: Pool, task: Task): Promise<void> {
  try {
    const summary = task.body ? task.body.slice(0, TASK_SUMMARY_CHARS) : `Status: ${task.status}`;
    const body = [task.title, task.body].filter(Boolean).join('\n\n');
    const projectContext = task.projectId || 'personal';
    const url = `${env.FRONTEND_BASE_URL}/plan?taskId=${task.id}`;
    const { id: contentItemId } = await upsertContentItem(db, {
      source: 'task',
      sourceId: task.id,
      title: task.title,
      summary,
      body,
      publishedAt: task.updatedAt,
      url,
      projectContext,
      metadata: { taskId: task.id, status: task.status, priority: task.priority, dueDate: task.dueDate },
      tags: task.tags,
    });

    void indexContentItem({
      id: contentItemId,
      source: 'task',
      sourceId: task.id,
      title: task.title,
      summary,
      body,
      publishedAt: task.updatedAt,
      indexedAt: new Date().toISOString(),
      url,
      projectContext,
      metadata: { taskId: task.id, status: task.status },
      tags: task.tags,
    }).catch((err: unknown) => {
      console.error('[tasks] Foundry IQ index push failed:', err instanceof Error ? err.message : err);
    });
  } catch (err) {
    console.error('[tasks] Failed to sync task to content_items:', err instanceof Error ? err.message : err);
  }
}
