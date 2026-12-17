/**
 * services/chatTurns.ts — sends a chat message as a background turn on the
 * server and follows it live (activity lines, streamed text) until it's done.
 * The turn keeps running if the browser drops the connection, refreshes or
 * leaves; following reconnects quietly, and the answer is saved to the chat.
 */
import { api, ChatStreamAccessError, readChatTurnEvents } from './api';
import { SessionExpiredError } from './authSession';
import { getActiveNoteId, runNoteAction } from '../utils/activeBlockNoteEditor';
import { attachViewer, confirmedReply, detachViewer, isAlternateReply, isChatReply, settleReply, trackReply } from './athenaReplies';
import type { ApiResponse, ChatAlternate, ChatRequest, ChatResponse, ChatTurnEvent } from '../types';

export interface LiveTurnHandlers {
  /** The server accepted the turn (the session id is known from here on). */
  onStarted?: (turnId: string, sessionId: string) => void;
  onActivity: (line: string) => void;
  /** The answer streamed so far (replaces the previous value). */
  onText: (text: string) => void;
  /** The turn became a background task: the chat can take new messages while it runs. */
  onBackground?: () => void;
}

// The launcher and an open chat can follow the same turn in this window.
const pendingFlushes = new Map<string, Promise<void>>();

async function flushForTurn(turnId: string, { noteId, flushId }: Extract<ChatTurnEvent, { type: 'edits-ready' }>): Promise<void> {
  let saved = true;
  if (getActiveNoteId() === noteId) {
    const pending = pendingFlushes.get(turnId) ?? runNoteAction(noteId, false);
    pendingFlushes.set(turnId, pending);
    try {
      await pending;
    } catch (error) {
      saved = false;
      console.error('[Athena] Could not save the open draft before the background edit', error);
    } finally {
      if (pendingFlushes.get(turnId) === pending) pendingFlushes.delete(turnId);
    }
  }
  await api.ackNoteFlush(turnId, flushId, saved);
}

/** Stop was pressed: the turn was stopped on the server. */
export class TurnStoppedError extends Error {
  constructor() { super('Stopped'); this.name = 'CanceledError'; }
}

/** The view stopped following (e.g. switched chats); the turn carries on and lands in its chat. */
export class TurnDetachedError extends Error {
  constructor() { super('Detached'); this.name = 'TurnDetachedError'; }
}

const MAX_RECONNECTS = 40;
const RECONNECT_DELAY_MS = 1_500;

export async function sendChatTurn(
  request: ChatRequest,
  handlers: LiveTurnHandlers,
  signal: AbortSignal,
): Promise<ApiResponse<ChatResponse>> {
  if (signal.aborted) throw new TurnDetachedError();
  const start = await api.startChatTurn(request);
  if (!start.success) {
    if (signal.aborted) throw new TurnDetachedError();
    return { success: false, error: { code: start.error.code, message: 'I couldn’t confirm the request. Reopen this chat before resending.' } };
  }
  if (typeof start.data?.turnId !== 'string' || !start.data.turnId.trim() || typeof start.data.sessionId !== 'string'
    || !start.data.sessionId.trim() || request.sessionId && request.sessionId !== start.data.sessionId) {
    throw new Error('The chat start receipt did not match the request.');
  }
  trackReply(start.data.turnId, start.data.sessionId, request.message);
  if (signal.aborted) throw new TurnDetachedError();
  handlers.onStarted?.(start.data.turnId, start.data.sessionId);
  return followChatTurn(start.data.turnId, handlers, signal, { sessionId: start.data.sessionId });
}

/**
 * Follows a running turn to its end. Rejects with TurnStoppedError or
 * TurnDetachedError. A missing or malformed reply is reconciled against saved history.
 * A headless follower (the Athena launcher) watches without counting as a
 * viewer, so an answer that lands while no chat shows it is marked unread.
 */
export async function followChatTurn(
  turnId: string,
  handlers: LiveTurnHandlers,
  signal: AbortSignal,
  options: { headless?: boolean; sessionId?: string } = {},
): Promise<ApiResponse<ChatResponse>> {
  const valid = (value: unknown): value is ChatResponse => isChatReply(value, turnId, options.sessionId);
  if (!options.headless) attachViewer(turnId);
  try {
    const result = await followTurnEvents(turnId, handlers, signal, valid, options.headless ? confirmedReply : undefined);
    if (!result.success && result.error.code === 'TURN_GONE' && options.sessionId) {
      result.error.fields = { turnId, sessionId: options.sessionId };
    }
    return result;
  } finally {
    if (!options.headless) detachViewer(turnId);
  }
}

export function followAlternateTurn(turnId: string, handlers: LiveTurnHandlers, signal: AbortSignal): Promise<ApiResponse<Omit<ChatAlternate, 'createdAt'>>> {
  return followTurnEvents(turnId, handlers, signal, isAlternateReply);
}

async function followTurnEvents<T>(
  turnId: string,
  handlers: LiveTurnHandlers,
  signal: AbortSignal,
  valid: (value: unknown) => value is T,
  notify?: (data: T) => boolean,
): Promise<ApiResponse<T>> {
  let text = '';
  for (let attempt = 0; attempt < MAX_RECONNECTS; attempt++) {
    if (signal.aborted) throw new TurnDetachedError();
    let outcome: ChatTurnEvent | null = null;
    try {
      await readChatTurnEvents(turnId, (e) => {
        if (signal.aborted || outcome) return;
        if (e.type === 'snapshot') {
          text = e.text;
          handlers.onText(text);
          handlers.onActivity(e.activity);
        } else if (e.type === 'delta') {
          text += e.text;
          handlers.onText(text);
        } else if (e.type === 'reset') {
          text = '';
          handlers.onText('');
        } else if (e.type === 'activity') {
          handlers.onActivity(e.text);
        } else if (e.type === 'background') {
          handlers.onBackground?.();
        } else if (e.type === 'edits-ready') {
          void flushForTurn(turnId, e).catch((error: unknown) => {
            console.error('[Athena] Could not confirm the editor save result', error);
          });
        } else if (e.type === 'done' || e.type === 'error' || e.type === 'gone') {
          outcome = e;
        }
      }, signal);
    } catch (error) {
      if (signal.aborted) throw new TurnDetachedError();
      if (error instanceof ChatStreamAccessError || error instanceof SessionExpiredError) {
        settleReply(turnId, false);
        return { success: false, error: { code: 'TURN_ACCESS', message: error.message } };
      }
      if (attempt === MAX_RECONNECTS - 1) console.error('[Athena] Reconnecting to the chat turn failed', error);
    }
    if (signal.aborted) throw new TurnDetachedError();
    const ended = outcome as ChatTurnEvent | null;
    if (ended?.type === 'done' && valid(ended.data)) {
      settleReply(turnId, notify?.(ended.data) ?? false);
      return { success: true, data: ended.data };
    }
    if (ended) settleReply(turnId, false);
    if (ended?.type === 'error') {
      if (ended.stopped) throw new TurnStoppedError();
      return { success: false, error: { code: 'AI_ERROR', message: ended.message } };
    }
    if (ended?.type === 'gone' || ended?.type === 'done') {
      return { success: false, error: { code: 'TURN_GONE', fields: { turnId }, message: 'I lost the live result. Check the saved conversation and any requested changes before resending.' } };
    }
    if (attempt < MAX_RECONNECTS - 1) await new Promise((r) => setTimeout(r, RECONNECT_DELAY_MS));
  }
  if (signal.aborted) throw new TurnDetachedError();
  settleReply(turnId, false);
  return { success: false, error: { code: 'TURN_LOST', message: 'I lost the connection. Work may still be running. Reopen this chat to check before resending.' } };
}
