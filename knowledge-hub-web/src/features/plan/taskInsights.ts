/**
 * features/plan/taskInsights.ts
 * Pure helpers for the Plan board: task health flags, origin links,
 * the "recent completed" cut-off and the Athena page context.
 */
import type { PlanTask, TaskOrigin, TaskStatus } from '../../types/task';

export const TASK_COLUMNS: { id: TaskStatus; label: string }[] = [
  { id: 'backlog',     label: 'Backlog' },
  { id: 'in-progress', label: 'In Progress' },
  { id: 'blocked',     label: 'Blocked' },
  { id: 'waiting',     label: 'Waiting' },
  { id: 'completed',   label: 'Completed' },
];

const DAY_MS = 86_400_000;
export const STALE_AFTER_DAYS = 14;
export const RECENT_COMPLETED_DAYS = 7;

export interface TaskHealth { kind: 'stale' | 'waiting'; label: string; title: string }

function daysSince(iso: string, now: Date): number {
  return Math.floor((now.getTime() - new Date(iso).getTime()) / DAY_MS);
}

function ageLabel(days: number): string {
  return days < 56 ? `${Math.floor(days / 7)} wk` : `${Math.floor(days / 30)} mo`;
}

/** Flags open tasks nobody has touched for a while; Blocked and Waiting read as "Blocked …" / "Waiting …". */
export function taskHealth(task: Pick<PlanTask, 'status' | 'updatedAt'>, now = new Date()): TaskHealth | null {
  if (task.status === 'completed') return null;
  const days = daysSince(task.updatedAt, now);
  if (days < STALE_AFTER_DAYS) return null;
  if (task.status === 'blocked' || task.status === 'waiting') {
    const label = task.status === 'blocked' ? 'Blocked' : 'Waiting';
    return { kind: 'waiting', label: `${label} ${ageLabel(days)}`, title: `No change for ${days} days — chase it, unblock it or drop it.` };
  }
  return { kind: 'stale', label: `Idle ${ageLabel(days)}`, title: `No update for ${days} days — still relevant?` };
}

export function isRecentlyCompleted(task: Pick<PlanTask, 'status' | 'updatedAt'>, now = new Date()): boolean {
  return task.status === 'completed' && daysSince(task.updatedAt, now) < RECENT_COMPLETED_DAYS;
}

/** In-app route for the item a task was created from. */
export function originHref(origin: TaskOrigin): string | null {
  if (origin.type === 'chat') return origin.url !== '' ? origin.url : `/chat?session=${encodeURIComponent(origin.id)}`;
  if (origin.type === 'note') return `/think?noteId=${encodeURIComponent(origin.id)}`;
  if (origin.type === 'spark') return '/think?view=sparks';
  return origin.url !== '' ? origin.url : null;
}

export function originLabel(origin: TaskOrigin): string {
  const kind = origin.type === 'chat' ? 'Athena chat' : origin.type === 'note' ? 'Note' : origin.type === 'spark' ? 'Spark theme' : 'Link';
  return origin.title !== '' ? `${kind}: ${origin.title}` : kind;
}

const STATUS_LABEL: Record<PlanTask['status'], string> = {
  inbox: 'Inbox', backlog: 'Backlog', 'in-progress': 'In progress', blocked: 'Blocked', waiting: 'Waiting', completed: 'Completed',
};

function taskLine(task: PlanTask, projectName: (id: string) => string, today: string, now: Date): string {
  const bits = [task.priority !== 'normal' ? task.priority : '', projectName(task.projectId)];
  if (task.dueDate) bits.push(task.dueDate < today ? `OVERDUE (due ${task.dueDate})` : `due ${task.dueDate}`);
  if (task.status === 'waiting' && task.waitingOn) bits.push(`waiting on ${task.waitingOn}`);
  const health = taskHealth(task, now);
  if (health) bits.push(health.label.toLowerCase());
  const items = task.checklist ?? [];
  if (items.length > 0) bits.push(`checklist ${items.filter(i => i.done).length}/${items.length}`);
  return `* ${task.title} [${bits.filter(Boolean).join(', ')}]`;
}

/** Text the Plan Athena panel sends as page context. */
export function planContextDetail(tasks: PlanTask[], projectName: (id: string) => string, today: string, now = new Date()): string {
  const open = tasks.filter((t) => t.status !== 'completed');
  const lines = [
    `The Plan page: the user's task board (Inbox of new suggestions to accept or dismiss, then Backlog, In progress, Blocked (cannot progress), Waiting on someone/something, Completed). Help them triage, prioritise, break down and schedule tasks. Today is ${today}.`,
  ];
  for (const status of ['inbox', 'in-progress', 'blocked', 'waiting', 'backlog'] as const) {
    const group = open.filter((t) => t.status === status);
    if (group.length === 0) continue;
    lines.push('', `${STATUS_LABEL[status]} (${group.length}):`, ...group.slice(0, 25).map((t) => taskLine(t, projectName, today, now)));
  }
  const done = tasks.filter((t) => isRecentlyCompleted(t, now));
  if (done.length > 0) lines.push('', `Completed this week (${done.length}):`, ...done.slice(0, 10).map((t) => `* ${t.title}`));
  return lines.join('\n');
}

export function taskAthenaPrompt(task: PlanTask, projectName: string): string {
  const facts = [
    `Task: ${task.title}`,
    `Status: ${STATUS_LABEL[task.status]}${task.status === 'waiting' && task.waitingOn ? ` on ${task.waitingOn}` : ''} · Priority: ${task.priority} · Workstream: ${projectName}`,
    task.dueDate ? `Due: ${task.dueDate}` : 'No due date',
    task.body ? `Details: ${task.body}` : '',
    task.checklist?.length ? `Checklist:\n${task.checklist.map(i => `- [${i.done ? 'x' : ' '}] ${i.title}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');
  return `Discuss how you can advance this task, not automate away my responsibility. Assess actual capabilities and missing evidence.
Research, review, investigation and comparison mean source-backed research, not an email request. Prioritise workstream artefacts and diagrams.
Email tasks mean drafting only, never sending. Explain the proposed output and decisions I retain.
Do not start jobs, create briefs or emails, change deadlines, complete the task, or overwrite diagrams from this discussion.
Execution requires me to approve a saved assistance proposal through the task's Help me flow.\n\nTask ID: ${task.id}\n${facts}`;
}

// ── Focus view ────────────────────────────────────────────────────────────────

export type FocusGroupId = 'overdue' | 'week' | 'next' | 'waiting' | 'someday';

export const FOCUS_GROUPS: { id: FocusGroupId; label: string; hint: string }[] = [
  { id: 'overdue', label: 'Overdue', hint: 'Past the due date: do it, re-date it or drop it.' },
  { id: 'week', label: 'This week', hint: 'Due in the next 7 days.' },
  { id: 'next', label: 'Next up', hint: 'In progress or high priority.' },
  { id: 'waiting', label: 'Blocked or waiting', hint: 'Stuck, or on someone or something else. Unblock or chase anything that goes quiet.' },
  { id: 'someday', label: 'Someday', hint: 'The rest of the backlog.' },
];

const PRIORITY_RANK: Record<PlanTask['priority'], number> = { urgent: 0, high: 1, normal: 2, low: 3 };

function addDays(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

type FocusTask = Pick<PlanTask, 'status' | 'priority' | 'dueDate' | 'startDate' | 'recurringCadence'>;

/** The date a task is working towards — recurring tasks use their next start. */
export function focusDate(task: FocusTask): string | null {
  return task.dueDate ?? (task.recurringCadence != null ? task.startDate : null);
}

/** Which Focus group a task belongs to (first match wins); Inbox and Completed tasks are not shown. */
export function focusGroup(task: FocusTask, today: string): FocusGroupId | null {
  if (task.status === 'completed' || task.status === 'inbox') return null;
  const date = focusDate(task);
  if (date !== null && date < today) return 'overdue';
  if (date !== null && date <= addDays(today, 6)) return 'week';
  if (task.status === 'blocked' || task.status === 'waiting') return 'waiting';
  if (task.status === 'in-progress' || task.priority === 'high' || task.priority === 'urgent') return 'next';
  return 'someday';
}

export function groupForFocus<T extends FocusTask & Pick<PlanTask, 'updatedAt'>>(tasks: T[], today: string): Record<FocusGroupId, T[]> {
  const groups: Record<FocusGroupId, T[]> = { overdue: [], week: [], next: [], waiting: [], someday: [] };
  for (const task of tasks) {
    const group = focusGroup(task, today);
    if (group !== null) groups[group].push(task);
  }
  const order = (a: T, b: T): number => {
    const da = focusDate(a) ?? '9999-12-31';
    const db = focusDate(b) ?? '9999-12-31';
    if (da !== db) return da < db ? -1 : 1;
    if (a.status !== b.status && (a.status === 'in-progress' || b.status === 'in-progress')) return a.status === 'in-progress' ? -1 : 1;
    const pa = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    return pa !== 0 ? pa : b.updatedAt.localeCompare(a.updatedAt);
  };
  for (const list of Object.values(groups)) list.sort(order);
  return groups;
}
