/**
 * services/athenaReplies.ts — remembers Athena answers that are still being
 * written, and answers that finished while no chat was showing them, so the
 * floating launcher can badge them and link back to the chat.
 */
import { useSyncExternalStore } from 'react';
import type { ChatAlternate, ChatMessage, ChatResponse, ChatTurnEvent } from '../types';
import { isNoteEditReceipt } from '../utils/noteEditReceipt';

export function isChatTurnEvent(value: unknown): value is ChatTurnEvent {
  if (!value || typeof value !== 'object' || !('type' in value)) return false;
  switch (value.type) {
    case 'done': case 'gone': case 'reset': case 'background': return true;
    case 'activity': case 'delta': return 'text' in value && typeof value.text === 'string';
    case 'snapshot': return 'text' in value && typeof value.text === 'string' && 'activity' in value && typeof value.activity === 'string'
      && 'message' in value && typeof value.message === 'string';
    case 'error': return 'message' in value && typeof value.message === 'string' && !!value.message.trim()
      && 'stopped' in value && typeof value.stopped === 'boolean';
    case 'edits-ready': return 'noteId' in value && typeof value.noteId === 'string' && !!value.noteId.trim()
      && 'flushId' in value && typeof value.flushId === 'string' && !!value.flushId.trim();
    default: return false;
  }
}

export function isChatReply(value: unknown, turnId: string, sessionId?: string): value is ChatResponse {
  if (!value || typeof value !== 'object' || !('reply' in value) || typeof value.reply !== 'string' || !value.reply.trim()
    || !('sessionId' in value) || typeof value.sessionId !== 'string' || !value.sessionId
    || sessionId !== undefined && value.sessionId !== sessionId
    || !('pendingActions' in value) || !Array.isArray(value.pendingActions)) return false;
  if ('contextUsed' in value) {
    const context = value.contextUsed;
    if (!context || typeof context !== 'object' || 'turnId' in context && context.turnId !== turnId
      || 'turnIncomplete' in context && typeof context.turnIncomplete !== 'boolean'
      || !('found' in context) || !Array.isArray(context.found) || !('auto' in context) || !Array.isArray(context.auto)) return false;
  }
  if ('noteEdits' in value && (!Array.isArray(value.noteEdits) || !value.noteEdits.every(edit => edit && typeof edit === 'object'
    && typeof edit.action === 'string' && (!('delivery' in edit) || edit.delivery === 'preview' || edit.delivery === 'apply')))) return false;
  if ('noteEditResult' in value && !isNoteEditReceipt(value.noteEditResult)) return false;
  return true;
}

export type AlternateTarget = { messageId: string; model: string; alternateId?: string | undefined };

export function isAlternateReply(value: unknown, target?: AlternateTarget): value is Omit<ChatAlternate, 'createdAt'> {
  return !!value && typeof value === 'object' && 'content' in value && typeof value.content === 'string' && !!value.content.trim()
    && 'messageId' in value && typeof value.messageId === 'string' && !!value.messageId.trim()
    && 'id' in value && typeof value.id === 'string' && !!value.id.trim()
    && 'model' in value && typeof value.model === 'string' && !!value.model.trim()
    && 'label' in value && typeof value.label === 'string' && !!value.label.trim()
    && (!target || value.messageId === target.messageId && value.model === target.model
      && (target.alternateId === undefined || value.id === target.alternateId));
}

/** A late list response and the live stream can both contain the same alternative. */
export function mergeAlternates(first: ChatAlternate[], second: ChatAlternate[]): Record<string, ChatAlternate[]> {
  const grouped: Record<string, ChatAlternate[]> = {};
  const seen = new Set<string>();
  for (const reply of [...first, ...second]) {
    if (seen.has(reply.id)) continue;
    seen.add(reply.id);
    (grouped[reply.messageId] ??= []).push(reply);
  }
  return grouped;
}

export function confirmedReply(data: ChatResponse | ChatMessage): boolean {
  const text = 'reply' in data ? data.reply : data.role === 'assistant' ? data.content : '';
  if (typeof text !== 'string' || !text.trim() || data.contextUsed?.turnIncomplete) return false;
  if (data.noteEditResult) return isNoteEditReceipt(data.noteEditResult) && data.noteEditResult.state === 'saved';
  return !data.noteEdits?.some(edit => edit.delivery !== 'preview');
}

/** History can contain several simultaneous background replies, even to identical prompts. */
export function savedTurnReply(history: ChatMessage[], turnId: string | undefined): ChatMessage | undefined {
  if (!turnId) return undefined;
  const matches = history.filter(message => message.role === 'assistant' && message.contextUsed?.turnId === turnId);
  const [reply] = matches;
  if (matches.length !== 1 || typeof reply?.id !== 'string' || !reply.id.trim()
    || typeof reply.content !== 'string' || !reply.content.trim()
    || reply.noteEdits || reply.localFileWrites || reply.recordingActions || reply.mapChanges || reply.diagramChanges
    || reply.noteEditResult !== undefined && !isNoteEditReceipt(reply.noteEditResult)) return undefined;
  return reply;
}

/** A live receipt may arrive after the history row, while a late history read must not erase live metadata. */
export function mergeChatMessage(messages: ChatMessage[], incoming: ChatMessage, source: 'live' | 'history'): ChatMessage[] {
  const index = incoming.role === 'assistant' && incoming.id ? messages.findIndex(item => item.id === incoming.id) : -1;
  if (index < 0) return [...messages, incoming];
  const prior = messages[index]!;
  const merged = messages.slice();
  if (source === 'history') {
    if (!incoming.noteEditResult || prior.noteEditResult && prior.noteEditResult.state !== 'blocked') return messages;
    merged[index] = { ...prior, noteEditResult: incoming.noteEditResult };
  } else {
    merged[index] = { ...prior, ...incoming, timestamp: prior.timestamp };
  }
  return merged;
}

export interface PendingReply { turnId: string; sessionId: string; prompt: string; startedAt: number }
export interface UnreadReply { turnId: string; sessionId: string; prompt: string; finishedAt: number }

const PENDING_KEY = 'kh_athena_pending_replies';
const UNREAD_KEY = 'kh_athena_unread_replies';
const PENDING_TTL_MS = 30 * 60_000;
const MAX_UNREAD = 20;

function load<T>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed as T[] : [];
  } catch { return []; }
}

let pending: PendingReply[] = load<PendingReply>(PENDING_KEY).filter((p) => Date.now() - p.startedAt < PENDING_TTL_MS);
let unread: UnreadReply[] = load<UnreadReply>(UNREAD_KEY);
const viewers = new Map<string, number>();
let version = 0;
const listeners = new Set<() => void>();

function changed(): void {
  try {
    window.localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    window.localStorage.setItem(UNREAD_KEY, JSON.stringify(unread));
  } catch { /* storage full or blocked: the badge just won't survive a reload */ }
  version += 1;
  listeners.forEach((l) => l());
}

function shortPrompt(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

export function trackReply(turnId: string, sessionId: string, prompt: string): void {
  if (pending.some((p) => p.turnId === turnId)) return;
  pending = [...pending, { turnId, sessionId, prompt: shortPrompt(prompt), startedAt: Date.now() }];
  changed();
}

export function attachViewer(turnId: string): void {
  viewers.set(turnId, (viewers.get(turnId) ?? 0) + 1);
  changed();
}

export function detachViewer(turnId: string): void {
  const n = (viewers.get(turnId) ?? 1) - 1;
  if (n <= 0) viewers.delete(turnId); else viewers.set(turnId, n);
  changed();
}

export function isViewed(turnId: string): boolean { return (viewers.get(turnId) ?? 0) > 0; }

/** The turn ended. It becomes unread only when it finished with an answer and nobody was watching. */
export function settleReply(turnId: string, answered: boolean): void {
  const item = pending.find((p) => p.turnId === turnId);
  if (!item) return;
  pending = pending.filter((p) => p.turnId !== turnId);
  if (answered && !isViewed(turnId)) {
    unread = [{ turnId, sessionId: item.sessionId, prompt: item.prompt, finishedAt: Date.now() }, ...unread].slice(0, MAX_UNREAD);
  }
  changed();
}

export function dismissReplies(turnIds?: string[]): void {
  unread = turnIds ? unread.filter((u) => !turnIds.includes(u.turnId)) : [];
  changed();
}

export function readSession(sessionId: string): void {
  if (!unread.some((u) => u.sessionId === sessionId)) return;
  unread = unread.filter((u) => u.sessionId !== sessionId);
  changed();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useAthenaReplies(): { pending: PendingReply[]; unread: UnreadReply[]; version: number } {
  const v = useSyncExternalStore(subscribe, () => version);
  return { pending, unread, version: v };
}
