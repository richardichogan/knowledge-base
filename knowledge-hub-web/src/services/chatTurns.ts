/**
 * services/chatTurns.ts — sends a chat message as a background turn on the
 * server and follows it live (activity lines, streamed text) until it's done.
 * The turn keeps running if the browser drops the connection, refreshes or
 * leaves; following reconnects quietly, and the answer is saved to the chat.
 */
import type { QueryClient } from '@tanstack/react-query';
import { api, ChatStreamAccessError, readChatTurnEvents } from './api';
import { SessionExpiredError } from './authSession';
import { getActiveNoteId, reloadOpenNote, runNoteAction } from '../utils/activeBlockNoteEditor';
import { attachViewer, confirmedReply, detachViewer, isAlternateReply, isChatReply, savedTurnReply, settleReply, trackReply, type AlternateTarget } from './athenaReplies';
import type { ApiError, ApiResponse, ApiSuccess, ChatAlternate, ChatMessage, ChatRequest, ChatResponse, ChatTurnEvent } from '../types';

/** A saved message is display evidence, never a live response with actions to execute. */
export type ChatTurnResult = ApiSuccess<ChatResponse> | (ApiError & { recovered?: ChatMessage });

/** Re-read saved state only. A history receipt must never dispatch a tool or an editor action. */
export function refreshTurnQueries(client: QueryClient, result: ChatTurnResult, detached = false): void {
  const reply = result.success ? result.data : result.recovered;
  if (!reply) return;
  const live = result.success && !detached;
  const refresh = (...keys: string[][]): void => {
    for (const queryKey of keys) void client.invalidateQueries({ queryKey });
  };
  if (live || Array.isArray(reply.sources) && reply.sources.includes('manage_person_agenda')) {
    refresh(['person-agenda'], ['person'], ['today', 'proactive'], ['meeting-preparation']);
  }
  if (result.success && result.data.publishingChanged) refresh(['publishing'], ['podcast-campaign']);
  if (live || reply.noteEditResult?.background && reply.noteEditResult.state !== 'blocked') {
    refresh(['notes-list'], ['note-tags'], ['note-documents'], ['taxonomy'], ['graph']);
  }
  if (live) {
    refresh(['tasks'], ['sparks'], ['discovery-feeds'], ['spark-clusters'], ['unsurfaced-count'],
      ['today-sparks-recent'], ['today', 'clusters'], ['today', 'away'], ['evening-reflection-status'],
      ['meeting-outcomes'], ['work-drafts']);
  }
}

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

async function readSavedTurn(sessionId: string, turnId: string): Promise<ChatMessage | undefined> {
  const history = await api.getSessionHistory(sessionId, turnId);
  if (!history.success) throw new Error(history.error.message);
  if (history.data.sessionId !== sessionId) throw new Error('Unexpected session in chat history.');
  return savedTurnReply(history.data.messages, turnId);
}

function refreshBackgroundEdit(reply: ChatResponse | ChatMessage): void {
  const receipt = reply.noteEditResult;
  if (!receipt?.background || receipt.state === 'blocked') return;
  const noteId = receipt.noteId ?? reply.noteEditsFor;
  if (!noteId) return;
  void reloadOpenNote(noteId).catch((error: unknown) => {
    console.error('[Athena] Could not show the background task\'s note changes', error);
  });
}

export async function sendChatTurn(
  request: ChatRequest,
  handlers: LiveTurnHandlers,
  signal: AbortSignal,
): Promise<ChatTurnResult> {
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
): Promise<ChatTurnResult> {
  const valid = (value: unknown): value is ChatResponse => isChatReply(value, turnId, options.sessionId);
  if (!options.headless) attachViewer(turnId);
  try {
    const result = await followTurnEvents(turnId, handlers, signal, valid);
    if (!result.success && (result.error.code === 'TURN_GONE' || result.error.code === 'TURN_LOST') && options.sessionId) {
      result.error.fields = { turnId, sessionId: options.sessionId };
      let recovered: ChatMessage | undefined;
      try {
        recovered = await readSavedTurn(options.sessionId, turnId);
      } catch (error) {
        if (signal.aborted) throw new TurnDetachedError();
        console.error('[Athena] Could not reconcile the missing reply', error);
        settleReply(turnId, false);
        return { success: false, error: { code: 'TURN_HISTORY', message: 'I couldn’t check the saved conversation. Reopen it before repeating an action.' } };
      }
      if (signal.aborted) throw new TurnDetachedError();
      if (recovered) {
        refreshBackgroundEdit(recovered);
        settleReply(turnId, options.headless === true && confirmedReply(recovered));
        return { ...result, recovered };
      }
    }
    if (result.success) refreshBackgroundEdit(result.data);
    settleReply(turnId, options.headless === true && result.success && confirmedReply(result.data));
    return result;
  } catch (error) {
    if (error instanceof TurnStoppedError) settleReply(turnId, false);
    throw error;
  } finally {
    if (!options.headless) detachViewer(turnId);
  }
}

export async function followAlternateTurn(
  turnId: string, target: AlternateTarget & { sessionId: string }, handlers: LiveTurnHandlers, signal: AbortSignal,
): Promise<ApiResponse<Omit<ChatAlternate, 'createdAt'>>> {
  if (typeof turnId !== 'string' || !turnId.trim() || target.alternateId !== undefined && target.alternateId !== turnId) {
    throw new Error('The alternative start receipt did not match the request.');
  }
  const valid = (value: unknown): value is Omit<ChatAlternate, 'createdAt'> => isAlternateReply(value, target);
  const result = await followTurnEvents(turnId, handlers, signal, valid);
  if (result.success || target.alternateId === undefined || (result.error.code !== 'TURN_GONE' && result.error.code !== 'TURN_LOST')) return result;
  const saved = await api.listAlternates(target.sessionId, turnId);
  if (signal.aborted) throw new TurnDetachedError();
  if (!saved.success) return saved;
  const [reply] = saved.data;
  return saved.data.length === 1 && valid(reply) ? { success: true, data: reply } : result;
}

async function followTurnEvents<T>(
  turnId: string,
  handlers: LiveTurnHandlers,
  signal: AbortSignal,
  valid: (value: unknown) => value is T,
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
        return { success: false, error: { code: 'TURN_ACCESS', message: error.message } };
      }
      if (attempt === MAX_RECONNECTS - 1) console.error('[Athena] Reconnecting to the chat turn failed', error);
    }
    if (signal.aborted) throw new TurnDetachedError();
    const ended = outcome as ChatTurnEvent | null;
    if (ended?.type === 'done' && valid(ended.data)) {
      return { success: true, data: ended.data };
    }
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
  return { success: false, error: { code: 'TURN_LOST', message: 'I lost the connection. Work may still be running. Reopen this chat to check before resending.' } };
}
