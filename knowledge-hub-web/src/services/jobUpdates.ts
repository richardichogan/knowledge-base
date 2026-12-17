/**
 * Job updates — finished or failed background work and explicitly informational events are surfaced through the Updates
 * toolbar: a persistent unread pill and a list in its panel. DesktopAnnouncements
 * may separately speak unread results when the PC and meeting gates allow it.
 * Read state remains shared across tabs.
 */
import { useSyncExternalStore } from 'react';
import { LONG_PROMPT_MS } from '../chat/completionNotification';
import type { UnreadReply } from './athenaReplies';

export interface JobUpdate { id: string; ok: boolean; kind?: 'information'; subject?: string; title: string; body: string; url: string; tag: string; at: string; seen: boolean }

function shortLabel(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 100 ? `${clean.slice(0, 99)}…` : clean;
}

function summarize<T>(items: T[], describe: (item: T) => string, singular: string, plural: string): string {
  if (!items.length) return '';
  if (items.length === 1) return `${singular}: ${describe(items[0]!)}.`;
  const examples = items.slice(0, Math.min(3, items.length - 1)).map(describe);
  const last = examples.pop();
  return `${items.length} ${plural}, including ${examples.length ? `${examples.join(', ')} and ` : ''}${last}.`;
}

export function completionAnnouncement(updates: JobUpdate[], replies: UnreadReply[]): string {
  const describe = (update: JobUpdate): string => {
    const detail = shortLabel(update.subject ?? update.body);
    return detail ? `${shortLabel(update.title)}: ${detail}` : shortLabel(update.title);
  };
  return [
    summarize(updates.filter(update => update.ok && update.kind !== 'information'), describe, 'Completed', 'tasks completed'),
    summarize(updates.filter(update => !update.ok && update.kind !== 'information'), describe, 'Needs attention', 'items need attention'),
    summarize(updates.filter(update => update.kind === 'information'), describe, 'Update', 'updates'),
    summarize(replies, reply => shortLabel(reply.prompt) || 'your conversation', 'Reply ready', 'replies ready'),
  ].filter(Boolean).join(' ');
}

const STORAGE_KEY = 'athena-job-updates';
const LIMIT = 30;
const listeners = new Set<() => void>();

function read(): JobUpdate[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed as JobUpdate[] : [];
  } catch { return []; }
}

let updates: JobUpdate[] = typeof localStorage === 'undefined' ? [] : read();
const changed = (): void => { for (const listener of listeners) listener(); };
function save(next: JobUpdate[]): void {
  updates = next.slice(0, LIMIT);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(updates)); } catch { /* The in-memory list still works. */ }
  changed();
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => { if (event.key === STORAGE_KEY) { updates = read(); changed(); } });
}

/** Records finished background work for the cog. Jobs shorter than 30s are not recorded unless `always` is set. */
export function announceAthenaJob(input: { ok: boolean; kind?: 'information'; subject?: string; title: string; body: string; url: string; startedAt: number; tag: string; always?: boolean; id?: string }): void {
  if (!input.always && Date.now() - input.startedAt <= LONG_PROMPT_MS) return;
  const id = input.id ?? crypto.randomUUID();
  if (updates.some(update => update.id === id)) return;
  save([{ id, ok: input.ok, ...(input.kind ? { kind: input.kind } : {}), ...(input.subject ? { subject: input.subject } : {}), title: input.title, body: input.body, url: input.url, tag: input.tag, at: new Date().toISOString(), seen: false }, ...updates]);
}

export function markJobUpdatesSeen(ids?: readonly string[]): void {
  const selected = ids ? new Set(ids) : null;
  const shouldMark = (update: JobUpdate): boolean => !update.seen && (!selected || selected.has(update.id));
  if (updates.some(shouldMark)) save(updates.map(update => shouldMark(update) ? { ...update, seen: true } : update));
}

export function removeDeletedBlogUpdates(jobIds: readonly string[], assignmentIds: readonly string[]): void {
  const jobs = new Set(jobIds);
  const assignments = new Set(assignmentIds.map(id => `assignment-${id}`));
  const retained = updates.filter(update => !jobs.has(update.id) && !assignments.has(update.tag));
  if (retained.length !== updates.length) save(retained);
}

const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useJobUpdates(): JobUpdate[] {
  return useSyncExternalStore(subscribe, () => updates, () => updates);
}
