import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { AI_BACKGROUND_TURN_BUDGET_MS } from '../config/constants.js';
import { applyBackgroundNoteEdits, blocked } from '../services/backgroundNoteEdits.js';
import { scheduleNoteIndexing } from '../services/noteIndexing.js';
import { ValidationError } from '../types/errors.js';
import {
  claimInterruptedTurn, getPendingTurn, optionalChatTurnId, PENDING_MESSAGE_CHARS, setNoteEditReceipt, setPendingTurn,
} from './chatSessionStore.js';
import { runChatTurn } from './chatTurn.js';
import { claimDelivery, getSessionTurnJob, requestNoteFlush, startTurnJob } from './turnJobs.js';

type SessionTurn =
  | { status: 'running'; turnId: string; message: string; startedAt: string }
  | { status: 'interrupted'; turnId: string; message: string; startedAt: string; canResend: boolean };

export async function sessionTurn(db: Pool, sessionId: string): Promise<SessionTurn | null> {
  const live = getSessionTurnJob(sessionId);
  if (live) return { status: 'running', turnId: live.id, message: live.message, startedAt: live.startedAt };
  const pending = await getPendingTurn(db, sessionId);
  if (!pending || pending.status !== 'interrupted') return null;
  const { turnId, message, startedAt } = pending;
  return { status: 'interrupted', turnId, message, startedAt, canResend: message.length <= PENDING_MESSAGE_CHARS };
}

export async function startChatTurn(
  db: Pool, input: Record<string, unknown>, userId?: string, origin?: string,
): Promise<{ sessionId: string; turnId: string }> {
  const message = input['message'];
  if (typeof message !== 'string' || !message.trim()) throw new ValidationError('message required', { message: 'required' });
  const retryOf = optionalChatTurnId(input['retryOf']);
  const sessionId = typeof input['sessionId'] === 'string' && input['sessionId'] !== '' ? input['sessionId'] : randomUUID();
  const turnId = randomUUID();
  const shown = message.length > PENDING_MESSAGE_CHARS ? `${message.slice(0, PENDING_MESSAGE_CHARS)}…` : message;
  const pending = { turnId, message: shown, startedAt: new Date().toISOString() };
  if (retryOf) await claimInterruptedTurn(db, sessionId, retryOf, pending);
  else await setPendingTurn(db, sessionId, pending);

  const clearPending = (): void => {
    void setPendingTurn(db, sessionId, null, turnId).catch((err: unknown) => { console.error('[turn] could not clear pending turn:', err); });
  };
  startTurnJob(
    turnId, sessionId, shown,
    async hooks => {
      const result = await runChatTurn({ ...input, sessionId }, { ...hooks, budgetMs: AI_BACKGROUND_TURN_BUDGET_MS }, userId, origin, true);
      if (claimDelivery(turnId) === 'foreground') return result;
      const noteId = result.noteEditsFor;
      // A background task saves its own edits: the originating editor may have closed.
      if (result.contextUsed.turnIncomplete || !result.noteEdits.length || noteId === null || !/^[0-9a-f-]{36}$/i.test(noteId)
        || result.noteEdits.some(edit => edit.delivery === 'preview')) return { ...result, background: true };
      hooks.onActivity?.('Saving the changes to the note');
      const flushed = await requestNoteFlush(turnId, noteId);
      hooks.signal?.throwIfAborted();
      const saved = flushed
        ? await applyBackgroundNoteEdits(db, noteId, result.noteEdits, {
          turnId, sessionId, request: shown, ...(result.assistantMessageId !== '' && { messageId: result.assistantMessageId }),
        }, hooks.signal)
        : blocked(result.noteEdits, 'I couldn’t confirm the open editor had saved your writing, so I left the note unchanged.');
      if (!saved.note && result.assistantMessageId && !await setNoteEditReceipt(db, result.assistantMessageId, saved.receipt)) {
        throw new Error('The assistant message for this edit is no longer available.');
      }
      if (saved.note !== null) scheduleNoteIndexing(db, saved.note);
      return { ...result, background: true, noteEditResult: saved.receipt };
    },
    clearPending, true, AI_BACKGROUND_TURN_BUDGET_MS, clearPending,
  );
  return { turnId, sessionId };
}
