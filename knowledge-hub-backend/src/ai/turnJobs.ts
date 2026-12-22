/**
 * ai/turnJobs.ts — chat turns run as background jobs on the server, so a
 * long answer isn't lost when the browser times out, refreshes or closes.
 * The browser follows a job's live events (activity lines, streamed text)
 * and can reattach to it later. Jobs live in memory — production runs a
 * single replica — and are forgotten a while after they finish (the answer
 * itself is saved to the chat history by the turn).
 */
import { randomUUID } from 'node:crypto';
import { AiStoppedError } from './foundryClient.js';
import type { TurnHooks } from './conversationService.js';
import { abortable } from './abortable.js';
import { AI_BACKGROUND_TURN_BUDGET_MS, HTTP_STATUS, MS_PER_MINUTE } from '../config/constants.js';
import { AiTimeoutError, KnowledgeHubError } from '../types/errors.js';
import { chatFailureMessage } from './chatFailures.js';

export type TurnEvent =
  | { type: 'snapshot'; message: string; activity: string; text: string }
  | { type: 'activity'; text: string }
  | { type: 'delta'; text: string }
  | { type: 'reset' }
  | { type: 'done'; data: unknown }
  | { type: 'error'; message: string; stopped: boolean }
  /** The turn became a background task: the chat is free for new messages. */
  | { type: 'background' }
  /** A background task is about to save edits to this note: save any typing first, then ack. */
  | { type: 'edits-ready'; noteId: string; flushId: string };

interface TurnJob {
  id: string;
  sessionId: string;
  message: string;
  startedAt: string;
  activity: string;
  text: string;
  outcome: TurnEvent | null;
  listeners: Set<(e: TurnEvent) => void>;
  controller: AbortController;
  background: boolean;
  /** Set once the reply is ready: after this the turn can no longer move to the background. */
  claimed: boolean;
  noteId: string | null;
  rewritingNoteId?: string;
  finished: Promise<void>;
  flushAck: ((flushId: string, saved: boolean) => boolean) | null;
}

/** A turn still running this long moves to the background so the chat isn't held up. */
export const BACKGROUND_AFTER_MS = 15_000;
const FLUSH_WAIT_MS = 8_000;

const KEEP_FINISHED_MINUTES = 10;
const KEEP_FINISHED_MS = KEEP_FINISHED_MINUTES * MS_PER_MINUTE;
const TASK_CONTEXT_CHARS = 300;
const jobs = new Map<string, TurnJob>();
const jobBySession = new Map<string, string>();
let stopping = false;

export function stopTurnJobs(): void {
  stopping = true;
  for (const job of jobs.values()) {
    if (job.outcome === null) job.controller.abort(new KnowledgeHubError('The server is restarting.', HTTP_STATUS.SERVICE_UNAVAILABLE, 'CHAT_INTERRUPTED'));
  }
}

function emit(job: TurnJob, e: TurnEvent): void {
  if (job.outcome !== null) return;
  if (e.type === 'activity') job.activity = e.text;
  if (e.type === 'delta') job.text += e.text;
  if (e.type === 'reset') job.text = '';
  if (e.type === 'done' || e.type === 'error') {
    job.text = '';
    job.outcome = e;
  }
  if (e.type === 'background') job.background = true;
  for (const listener of job.listeners) listener(e);
}

/**
 * Starts a turn in the background. `run` receives the live hooks to pass to
 * handleConversationTurn and resolves with the reply payload.
 */
export function startTurnJob(
  id: string,
  sessionId: string,
  message: string,
  run: (hooks: TurnHooks) => Promise<unknown>,
  onFinished: () => void,
  /** false for side jobs (e.g. "Ask another model") that aren't the chat's current turn. */
  trackForSession = true,
  budgetMs = AI_BACKGROUND_TURN_BUDGET_MS,
  /** Called when the turn moves to the background (frees the chat for the next message). */
  onBackground?: () => void,
): { id: string; startedAt: string } {
  let finish: () => void = () => undefined;
  const job: TurnJob = {
    id, sessionId, message, startedAt: new Date().toISOString(),
    activity: 'Thinking', text: '', outcome: null, listeners: new Set(), controller: new AbortController(),
    background: false, claimed: false, noteId: null, finished: new Promise<void>(resolve => { finish = resolve; }), flushAck: null,
  };
  jobs.set(job.id, job);
  if (trackForSession) jobBySession.set(sessionId, job.id);
  type BackgroundEvent = { reason: 'timer' | 'predicted'; afterMs: number };
  let promoted: BackgroundEvent | null = null;
  let recordBackground: ((event: BackgroundEvent) => void) | null = null;
  const promote = (reason: BackgroundEvent['reason']): void => {
    if (!trackForSession || job.background || job.claimed || job.outcome !== null || job.controller.signal.aborted) return;
    emit(job, { type: 'background' });
    if (jobBySession.get(sessionId) === job.id) jobBySession.delete(sessionId);
    onBackground?.();
    promoted = { reason, afterMs: Date.now() - Date.parse(job.startedAt) };
    recordBackground?.(promoted);
  };
  const backgroundTimer = trackForSession ? setTimeout(() => promote('timer'), BACKGROUND_AFTER_MS) : undefined;
  backgroundTimer?.unref();

  let deadline: ReturnType<typeof setTimeout>;
  const refreshDeadline = (): void => {
    if (job.outcome !== null || job.controller.signal.aborted) return;
    clearTimeout(deadline);
    deadline = setTimeout(() => {
      job.controller.abort(new AiTimeoutError('Athena took too long without making progress.'));
    }, budgetMs);
  };
  const hooks: TurnHooks = {
    onDelta: (text) => { if (!job.controller.signal.aborted) emit(job, { type: 'delta', text }); },
    onReset: () => { if (!job.controller.signal.aborted) emit(job, { type: 'reset' }); },
    onActivity: (text) => { if (!job.controller.signal.aborted) emit(job, { type: 'activity', text }); },
    onReadingProgress: refreshDeadline,
    signal: job.controller.signal,
    promoteToBackground: () => promote('predicted'),
    traceBackground: (record) => { recordBackground = record; if (promoted) record(promoted); },
    onTargetNote: (noteId) => { job.noteId = noteId; },
    onEditorialRewrite: noteId => { job.rewritingNoteId = noteId; },
    turnId: job.id,
  };
  refreshDeadline();
  void abortable(Promise.resolve().then(() => {
    job.controller.signal.throwIfAborted();
    return run(hooks);
  }), job.controller.signal)
    .then((data) => { emit(job, { type: 'done', data }); })
    .catch((err: unknown) => {
      const stopped = job.controller.signal.aborted && job.controller.signal.reason instanceof AiStoppedError;
      if (!stopped) console.error('[turn] failed:', err);
      if (job.text) emit(job, { type: 'reset' });
      emit(job, { type: 'error', stopped, message: stopped ? 'Stopped' : chatFailureMessage(err) });
    })
    .finally(() => {
      clearTimeout(deadline);
      clearTimeout(backgroundTimer);
      finish();
      if (!stopping) onFinished();
      if (jobBySession.get(sessionId) === job.id) jobBySession.delete(sessionId);
      setTimeout(() => { jobs.delete(job.id); }, KEEP_FINISHED_MS).unref();
    });
  return { id: job.id, startedAt: job.startedAt };
}

/** The running job for a session, if any. */
export function getSessionTurnJob(sessionId: string): { id: string; message: string; startedAt: string } | null {
  const id = jobBySession.get(sessionId);
  const job = id !== undefined ? jobs.get(id) : undefined;
  return job !== undefined && job.outcome === null ? { id: job.id, message: job.message, startedAt: job.startedAt } : null;
}

/**
 * Follows a job: the listener first gets a snapshot (message, current
 * activity, text so far), then live events; a finished job sends its outcome
 * straight away. Returns an unsubscribe function, or null if the job is gone.
 */
export function subscribeTurnJob(id: string, listener: (e: TurnEvent) => void): (() => void) | null {
  const job = jobs.get(id);
  if (job === undefined) return null;
  listener({ type: 'snapshot', message: job.message, activity: job.activity, text: job.text });
  if (job.background) listener({ type: 'background' });
  if (job.outcome !== null) {
    listener(job.outcome);
    return () => { /* finished */ };
  }
  job.listeners.add(listener);
  return () => { job.listeners.delete(listener); };
}

/**
 * Called when the reply is ready. Fixes where the turn's note edits are saved:
 * on the server for a background task, otherwise by the open editor (and the
 * turn can no longer move to the background).
 */
export function claimDelivery(id: string): 'background' | 'foreground' {
  const job = jobs.get(id);
  if (job === undefined) return 'foreground';
  job.claimed = true;
  return job.background ? 'background' : 'foreground';
}

/** An idle viewer must not acknowledge on behalf of a different editor with pending typing. */
export async function requestNoteFlush(id: string, noteId: string): Promise<boolean> {
  const job = jobs.get(id);
  if (!job || job.outcome || job.flushAck) return false;
  const signal = job.controller.signal;
  signal.throwIfAborted();
  if (job.listeners.size === 0) return true;
  const recipients = [...job.listeners].map(listener => ({ listener, flushId: randomUUID() }));
  const pending = new Set<string>(recipients.map(recipient => recipient.flushId));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const waiting = new Promise<boolean>(resolve => {
      timer = setTimeout(() => {
        job.flushAck = null;
        resolve(false);
      }, FLUSH_WAIT_MS);
      job.flushAck = (flushId, saved): boolean => {
        if (signal.aborted || !pending.delete(flushId)) return false;
        if (!saved || !pending.size) {
          job.flushAck = null;
          resolve(saved);
        }
        return true;
      };
      for (const { listener, flushId } of recipients) {
        if (!job.flushAck) break;
        listener({ type: 'edits-ready', noteId, flushId });
      }
    });
    return await abortable(waiting, signal);
  } finally {
    clearTimeout(timer);
    job.flushAck = null;
  }
}

export function ackNoteFlush(id: string, flushId: string, saved: boolean): boolean {
  return jobs.get(id)?.flushAck?.(flushId, saved) ?? false;
}

export function hasBackgroundNoteEdit(sessionId: string, noteId: string, exceptId?: string): boolean {
  return [...jobs.values()].some(job => job.sessionId === sessionId && job.rewritingNoteId === noteId && job.id !== exceptId
    && job.background && job.outcome === null && !job.controller.signal.aborted);
}

/** Waits for background tasks still changing this note (so edits don't overlap). */
export async function waitForNoteTasks(noteId: string, exceptId: string | undefined, signal?: AbortSignal, onWait?: () => void): Promise<boolean> {
  signal?.throwIfAborted();
  const busy = [...jobs.values()].filter(job => job.background && job.outcome === null && job.noteId === noteId && job.id !== exceptId);
  if (busy.length === 0) return false;
  onWait?.();
  const finished = Promise.all(busy.map(job => job.finished));
  await (signal ? abortable(finished, signal) : finished);
  signal?.throwIfAborted();
  return true;
}

/** Background tasks for a chat that are still running (task cards after a reload). */
export function listBackgroundJobs(sessionId: string): Array<{ id: string; message: string; startedAt: string; activity: string }> {
  return [...jobs.values()]
    .filter(job => job.sessionId === sessionId && job.background && job.outcome === null)
    .map(job => ({ id: job.id, message: job.message, startedAt: job.startedAt, activity: job.activity }));
}

export type RunningTask = ReturnType<typeof listBackgroundJobs>[number];

/** Background tasks for a chat, for Athena's own context, with each request shortened. */
export function runningBackgroundJobs(sessionId: string, exceptId?: string): RunningTask[] {
  return listBackgroundJobs(sessionId).filter(job => job.id !== exceptId)
    .map(job => ({ ...job, message: job.message.slice(0, TASK_CONTEXT_CHARS) }));
}

/** Whether the chat has a background task running other than `exceptId`. */
export function hasRunningBackgroundJobs(sessionId: string, exceptId?: string): boolean {
  return runningBackgroundJobs(sessionId, exceptId).length > 0;
}

/** Stops a running job (the Stop button). */
export function cancelTurnJob(id: string): boolean {
  const job = jobs.get(id);
  if (job === undefined || job.outcome !== null || job.controller.signal.aborted) return false;
  job.controller.abort(new AiStoppedError());
  return true;
}
