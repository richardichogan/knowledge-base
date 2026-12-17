import { randomUUID } from 'node:crypto';
import { recordAiDecision } from '../ai/aiLedger.js';
import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { summariseSession, formatSessionForThink, summarizeNoteContent } from '../ai/conversationService.js';
import { getOrCreateSessionHistory, toConversationMessages, listSessions, deleteSession, getSessionPersona, setSessionPersona, getSessionProjectId, setSessionProjectId, getSessionIdForNote, linkSessionToNote, getSessionIdForItem, ITEM_KEY_PATTERN, renameSession, setSessionPinned, searchSessions, setPendingTurn, getPendingTurn, setNoteEditReceipt, parseNoteEditReceipt } from '../ai/chatSessionStore.js';
import { proposeWriteAction, confirmWriteAction, cancelWriteAction } from '../ai/writeActionService.js';
import { textToBlocks } from '../ai/chatTools.js';
import { draftSpecFromSession } from '../ai/specDraft.js';
import { proposeDocumentRevision } from '../ai/documentReview.js';
import { chatMentionTargets } from '../ai/chatReferences.js';
import { getOutputsForThink } from '../ai/thinkOutputExport.js';
import { deleteSessionScreenBlobs } from '../ai/chatScreens.js';
import { deleteSessionModelFiles } from '../ai/chatFiles.js';
import { startTurnJob, subscribeTurnJob, cancelTurnJob, getSessionTurnJob, claimDelivery, requestNoteFlush, ackNoteFlush, listBackgroundJobs, type TurnEvent } from '../ai/turnJobs.js';
import { applyBackgroundNoteEdits, blocked } from '../services/backgroundNoteEdits.js';
import { scheduleNoteIndexing } from '../services/noteIndexing.js';
import { uploadBlobAsText } from '../integrations/cms/blobClient.js';
import { createNoteRecord } from '../services/noteRecords.js';
import { env } from '../config/env.js';
import { HTTP_STATUS, AI_BACKGROUND_TURN_BUDGET_MS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import { chatRequestError } from '../ai/chatFailures.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import type { WriteActionType, WriteActionPayload } from '../types/aiContext.js';
import { listTurnTraces, readTurnTrace } from '../ai/turnTrace.js';
import { getSessionSkill, setSessionSkill } from '../ai/chatSessionStore.js';
import { getSkill } from '../ai/skills.js';
import { runChatTurn, type ChatTurnResult } from '../ai/chatTurn.js';

const router = Router();
const MAX_MENTION_QUERY_CHARS = 200;
const DEFAULT_USAGE_DAYS = 7;
const MAX_USAGE_DAYS = 90;
const PENDING_MESSAGE_CHARS = 2_000;
const EVENT_KEEPALIVE_MS = 15_000;

router.post('/document-review', (req: Request, res: Response, next: NextFunction): void => {
  void proposeDocumentRevision(req.body as Record<string, unknown>)
    .then(data => { res.json({ success: true, data }); }).catch(next);
});

router.get('/mention-targets', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const q = req.query['q'] ?? '';
      if (typeof q !== 'string' || q.length > MAX_MENTION_QUERY_CHARS) throw new ValidationError('Mention search must be at most 200 characters.');
      res.json({ success: true, data: await chatMentionTargets(getDb(), q) });
    } catch (error) { next(error); }
  })();
});

router.get('/sessions/:sessionId/traces', (req, res, next): void => {
  void listTurnTraces(getDb(), req.params['sessionId'], req.query['offset'])
    .then(data => { res.json({ success: true, data }); }).catch(next);
});
router.get('/sessions/:sessionId/traces/:traceId/events', (req, res, next): void => {
  void readTurnTrace(getDb(), req.params['sessionId'], req.params['traceId'], req.query['sequence'], req.query['offset'])
    .then(data => { res.json({ success: true, data }); }).catch(next);
});

/**
 * GET /api/ai/usage-summary?days=7
 * Model calls and tokens by feature and deployment, from ai_usage_log: where the tokens actually go.
 */
router.get('/usage-summary', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const days = Math.min(Math.max(Number(req.query['days']) || DEFAULT_USAGE_DAYS, 1), MAX_USAGE_DAYS);
      const { rows } = await getDb().query(
        `SELECT feature, slot, deployment,
                COUNT(*)::int AS calls,
                COUNT(*) FILTER (WHERE NOT ok)::int AS failures,
                SUM(prompt_tokens)::bigint AS prompt_tokens,
                SUM(cached_tokens)::bigint AS cached_tokens,
                SUM(completion_tokens)::bigint AS completion_tokens,
                SUM(reasoning_tokens)::bigint AS reasoning_tokens,
                ROUND(AVG(prompt_tokens))::int AS avg_prompt,
                ROUND(AVG(duration_ms))::int AS avg_ms
           FROM ai_usage_log
          WHERE at > now() - ($1::int * interval '1 day') AND environment = 'prod'
          GROUP BY feature, slot, deployment
          ORDER BY SUM(prompt_tokens + completion_tokens) DESC`,
        [days],
      );
      const body: ApiSuccess<{ days: number; rows: unknown[] }> = { success: true, data: { days, rows } };
      res.json(body);
    } catch (err) {
      next(err);
    }
  })();
});

router.post('/chat', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const input: unknown = req.body;
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ValidationError('The chat request must be an object.');
      const data = await runChatTurn(input as Record<string, unknown>, {}, 'userId' in req && typeof req.userId === 'string' ? req.userId : undefined, req.get('origin'), true);
      const body: ApiSuccess<ChatTurnResult> = { success: true, data };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(chatRequestError(err));
    }
  })();
});

/**
 * POST /api/ai/chat/turns — same body as /chat, but the turn runs in the
 * background: responds at once with { turnId, sessionId }; follow it with
 * GET /chat/turns/:turnId/events. The answer is saved to the chat even if
 * the browser goes away.
 */
router.post('/chat/turns', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw new ValidationError('The chat request must be an object.');
      const reqBody = req.body as Record<string, unknown>;
      const message = reqBody['message'];
      if (typeof message !== 'string' || message.trim() === '') throw new ValidationError('message required', { message: 'required' });
      const sessionId = typeof reqBody['sessionId'] === 'string' && reqBody['sessionId'] !== '' ? reqBody['sessionId'] : randomUUID();
      const turnId = randomUUID();
      const db = getDb();
      const shown = message.length > PENDING_MESSAGE_CHARS ? `${message.slice(0, PENDING_MESSAGE_CHARS)}…` : message;
      await setPendingTurn(db, sessionId, { turnId, message: shown, startedAt: new Date().toISOString() });
      const clearPending = (): void => { void setPendingTurn(db, sessionId, null, turnId).catch((err: unknown) => { console.error('[turn] could not clear pending turn:', err); }); };
      startTurnJob(
        turnId, sessionId, shown,
        async (hooks) => {
          const result = await runChatTurn({ ...reqBody, sessionId }, { ...hooks, budgetMs: AI_BACKGROUND_TURN_BUDGET_MS },
            'userId' in req && typeof req.userId === 'string' ? req.userId : undefined, req.get('origin'), true);
          if (claimDelivery(turnId) === 'foreground') return result;
          const noteId = result.noteEditsFor;
          // A background task saves its own edits: the chat that asked may have moved on or closed.
          if (result.contextUsed.turnIncomplete || result.noteEdits.length === 0 || noteId === null || !/^[0-9a-f-]{36}$/i.test(noteId)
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
        clearPending,
        true,
        AI_BACKGROUND_TURN_BUDGET_MS,
        clearPending,
      );
      const body: ApiSuccess<{ turnId: string; sessionId: string }> = { success: true, data: { turnId, sessionId } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(chatRequestError(err));
    }
  })();
});

/**
 * GET /api/ai/chat/turns/:turnId/events — server-sent events for a turn:
 * a snapshot first (message, activity, text so far), then activity / delta /
 * reset events, ending with done (the /chat payload) or error.
 */
router.get('/chat/turns/:turnId/events', (req: Request, res: Response): void => {
  const turnId = req.params['turnId'] ?? '';
  res.writeHead(HTTP_STATUS.OK, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (e: TurnEvent | { type: 'gone' }): void => { res.write(`data: ${JSON.stringify(e)}\n\n`); };
  let unsubscribe: (() => void) | null = null;
  unsubscribe = subscribeTurnJob(turnId, (e) => {
    send(e);
    if (e.type === 'done' || e.type === 'error') res.end();
  });
  if (unsubscribe === null) {
    // Finished long ago or lost in a restart — the client reloads the chat.
    send({ type: 'gone' });
    res.end();
    return;
  }
  const heartbeat = setInterval(() => { res.write(': keep-alive\n\n'); }, EVENT_KEEPALIVE_MS);
  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe?.();
  });
});

/** Accept only the current viewer's explicit save verdict. Older viewers time out without permitting a write. */
router.post('/chat/turns/:turnId/flushed', (req: Request, res: Response): void => {
  const input: unknown = req.body;
  const acknowledged = input !== null && typeof input === 'object'
    && 'flushId' in input && typeof input.flushId === 'string'
    && 'saved' in input && typeof input.saved === 'boolean'
    && ackNoteFlush(req.params['turnId'] ?? '', input.flushId, input.saved);
  const body: ApiSuccess<{ acknowledged: boolean }> = { success: true, data: { acknowledged } };
  res.status(HTTP_STATUS.OK).json(body);
});

/** GET /api/ai/session/:sessionId/tasks — background tasks still running in this chat. */
router.get('/session/:sessionId/tasks', (req: Request, res: Response): void => {
  const body: ApiSuccess<ReturnType<typeof listBackgroundJobs>> = { success: true, data: listBackgroundJobs(req.params['sessionId'] ?? '') };
  res.status(HTTP_STATUS.OK).json(body);
});

/** POST /api/ai/chat/turns/:turnId/cancel — the Stop button. */
router.post('/chat/turns/:turnId/cancel', (req: Request, res: Response): void => {
  const body: ApiSuccess<{ stopped: boolean }> = { success: true, data: { stopped: cancelTurnJob(req.params['turnId'] ?? '') } };
  res.status(HTTP_STATUS.OK).json(body);
});

/**
 * GET /api/ai/session/:sessionId/turn — a turn still running for this chat
 * (to reattach to), or one cut off by a restart ("interrupted"), or null.
 */
router.get('/session/:sessionId/turn', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const sessionId = req.params['sessionId'] ?? '';
      const live = getSessionTurnJob(sessionId);
      type TurnState = { status: 'running' | 'interrupted'; turnId: string; message: string; startedAt: string } | null;
      let data: TurnState = null;
      if (live !== null) {
        data = { status: 'running', turnId: live.id, message: live.message, startedAt: live.startedAt };
      } else {
        const pending = await getPendingTurn(getDb(), sessionId);
        if (pending !== null) data = { status: 'interrupted', turnId: pending.turnId, message: pending.message, startedAt: pending.startedAt };
      }
      const body: ApiSuccess<TurnState> = { success: true, data };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/** DELETE /api/ai/session/:sessionId/turn — dismisses an interrupted turn notice. */
router.delete('/session/:sessionId/turn', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const sessionId = req.params['sessionId'] ?? '';
      const { rows } = await getDb().query(
        `UPDATE ai_chat_sessions SET pending_turn = NULL
         WHERE id = $1 AND pending_turn->>'status' = 'interrupted' RETURNING id`, [sessionId],
      );
      const body: ApiSuccess<{ cleared: boolean }> = { success: true, data: { cleared: rows.length > 0 } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * PUT /api/ai/messages/:messageId/note-edit-receipt
 * The live editor reports whether the edits on a reply were saved, partly applied or blocked,
 * so Athena's next turn knows the real outcome. Body: { state, applied, failed, error? }
 */
router.put('/messages/:messageId/note-edit-receipt', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { messageId } = req.params as { messageId: string };
      const receipt = parseNoteEditReceipt(req.body);
      if (receipt === null || receipt.background || receipt.versionId) throw new ValidationError('A valid editor receipt is required', { body: 'invalid' });
      if (!/^\d+$/.test(messageId)) throw new ValidationError('Invalid message id', { messageId: 'invalid' });
      const stored = await setNoteEditReceipt(getDb(), messageId, receipt);
      const body: ApiSuccess<{ stored: boolean }> = { success: true, data: { stored } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * PATCH /api/ai/session/:sessionId/persona
 * Explicitly switches a session's persona (e.g. "general" <-> "brainstorming").
 * Body: { persona: string }
 */
router.patch('/session/:sessionId/persona', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const { persona } = req.body as { persona?: string };
      if (!persona) throw new ValidationError('persona required', { persona: 'required' });

      const db = getDb();
      await setSessionPersona(db, sessionId, persona);
      const body: ApiSuccess<{ sessionId: string; persona: string }> = {
        success: true,
        data: { sessionId, persona },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

router.patch('/session/:sessionId/skill', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    const skillId: unknown = (req.body as Record<string, unknown>)['skillId'];
    if (skillId !== null && (typeof skillId !== 'string' || !skillId)) throw new ValidationError('Provide a skill ID or null.');
    const db = getDb();
    if (typeof skillId === 'string') {
      const skill = await getSkill(db, skillId);
      if (skill.status !== 'active') throw new ValidationError('This skill is paused.');
    }
    const sessionId = String(req.params['sessionId']);
    await setSessionSkill(db, sessionId, skillId);
    res.status(HTTP_STATUS.OK).json({ success: true, data: { sessionId, skillId } });
  })().catch(next);
});

/**
 * PATCH /api/ai/session/:sessionId/project
 * Assigns or clears a project for a conversation.
 * Body: { projectId: string | null }
 */
router.patch('/session/:sessionId/project', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const { projectId } = req.body as { projectId?: string | null };
      if (!('projectId' in req.body)) {
        throw new ValidationError('projectId required', { projectId: 'required; use null to clear' });
      }

      const normalizedProjectId =
        typeof projectId === 'string' && projectId.trim() !== '' ? projectId.trim() : null;
      const db = getDb();
      await setSessionProjectId(db, sessionId, normalizedProjectId);
      const body: ApiSuccess<{ sessionId: string; projectId: string | null }> = {
        success: true,
        data: { sessionId, projectId: normalizedProjectId },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/ai/sessions
 * Lists past chat sessions for the sidebar, most recently active first.
 */
router.get('/sessions', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const sessions = await listSessions(db, undefined, req.query['excludeThink'] === '1');
      const body: ApiSuccess<{ sessions: typeof sessions }> = { success: true, data: { sessions } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/ai/sessions/search?q=
 * Sidebar search across chat titles AND message text (all chats, including
 * Think-note ones and those older than the loaded list). Returns ids plus
 * full summaries so the sidebar can show matches it hasn't loaded.
 */
router.get('/sessions/search', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const q = typeof req.query['q'] === 'string' ? req.query['q'] : '';
      const sessions = await searchSessions(getDb(), q);
      const body: ApiSuccess<{ ids: string[]; sessions: typeof sessions }> = { success: true, data: { ids: sessions.map((s) => s.id), sessions } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * PATCH /api/ai/session/:sessionId/title
 * User rename. Body: { title: string }. Locks the title against auto-titling.
 */
router.patch('/session/:sessionId/title', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const { title } = req.body as { title?: unknown };
      if (typeof title !== 'string' || title.trim() === '') {
        throw new ValidationError('title required', { title: 'required' });
      }
      await renameSession(getDb(), sessionId, title);
      const body: ApiSuccess<{ sessionId: string; title: string }> = { success: true, data: { sessionId, title: title.trim() } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * PATCH /api/ai/session/:sessionId/pinned
 * Pins/unpins a chat in the sidebar. Body: { pinned: boolean }
 */
router.patch('/session/:sessionId/pinned', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const { pinned } = req.body as { pinned?: unknown };
      if (typeof pinned !== 'boolean') throw new ValidationError('pinned must be boolean', { pinned: 'boolean' });
      await setSessionPinned(getDb(), sessionId, pinned);
      const body: ApiSuccess<{ sessionId: string; pinned: boolean }> = { success: true, data: { sessionId, pinned } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/ai/sessions/note/:noteId
 * Looks up the chat session already linked to a Think note, if any — used
 * by the embedded Athena panel to restore the right conversation when the
 * user switches notes.
 */
router.get('/sessions/note/:noteId', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { noteId } = req.params as { noteId: string };
      const db = getDb();
      const sessionId = await getSessionIdForNote(db, noteId);
      const body: ApiSuccess<{ sessionId: string | null }> = { success: true, data: { sessionId } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/ai/sessions/item/:itemKey
 * The chat already linked to a task, project, Discover item or email ('<type>:<id>'), if any —
 * used by the floating Athena chat to keep one conversation per item.
 */
router.get('/sessions/item/:itemKey', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { itemKey } = req.params as { itemKey: string };
      if (!ITEM_KEY_PATTERN.test(itemKey)) throw new ValidationError('Invalid item key', { itemKey: 'invalid' });
      const sessionId = await getSessionIdForItem(getDb(), itemKey);
      const body: ApiSuccess<{ sessionId: string | null }> = { success: true, data: { sessionId } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/summarize-note
 * Generates an on-demand summary of a note's content, shown as a "summary
 * card" in the Think-embedded Athena panel when a note has no chat started
 * yet. Body: { title, content }
 */
router.post('/summarize-note', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { title, content } = req.body as { title?: string; content?: string };
      if (!title) throw new ValidationError('title required', { title: 'required' });

      const summary = await summarizeNoteContent(title, content ?? '');
      const body: ApiSuccess<{ summary: string }> = { success: true, data: { summary } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * DELETE /api/ai/session/:sessionId
 * Deletes a chat session and its messages.
 */
router.delete('/session/:sessionId', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const db = getDb();
      await deleteSessionModelFiles(db, sessionId).catch((err: unknown) => { console.error('[chat-files] could not delete model files:', err); });
      // Its screenshots live in blob storage, not the database — remove them first.
      await deleteSessionScreenBlobs(db, sessionId).catch((err: unknown) => { console.error('[screens] could not delete images:', err); });
      await deleteSession(db, sessionId);
      const body: ApiSuccess<{ deleted: true }> = { success: true, data: { deleted: true } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/ai/session/:sessionId/history
 * Returns a session's full message history — used by the frontend to
 * restore a conversation after a page reload or reopening the standalone
 * Athena PWA window, instead of always starting from a blank slate.
 */
router.get('/session/:sessionId/history', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const db = getDb();
      const history = await getOrCreateSessionHistory(db, sessionId);
      const persona = await getSessionPersona(db, sessionId);
      const projectId = await getSessionProjectId(db, sessionId);
      const skillId = await getSessionSkill(db, sessionId);
      const body: ApiSuccess<{ sessionId: string; messages: typeof history; persona: string; projectId: string | null; skillId: string | null }> = {
        success: true,
        data: { sessionId, messages: history, persona, projectId, skillId },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/session/:sessionId/export-to-think
 * Combines the latest saved Outputs verbatim, or formats the conversation
 * when there are no Outputs, and saves one note to the
 * Think library via the same createNoteRecord path as the create_note_draft
 * tool and POST /api/notes use. Returns the created note's id/url so the
 * frontend can deep-link straight to it.
 */
router.post('/session/:sessionId/export-to-think', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const db = getDb();
      const history = await getOrCreateSessionHistory(db, sessionId);

      if (history.length === 0) {
        throw new ValidationError('Session has no messages to export');
      }

      const persona = await getSessionPersona(db, sessionId);
      const projectId = await getSessionProjectId(db, sessionId);
      const { title, bodyMarkdown } = await getOutputsForThink(db, sessionId, persona)
        ?? await formatSessionForThink(toConversationMessages(history), persona);

      const blocks = textToBlocks(bodyMarkdown);
      const wrapper = {
        title,
        contentType: persona === 'podcast_show_notes' ? 'podcast-show-notes' : 'note',
        contentJson: JSON.stringify(blocks),
      };
      const note = await createNoteRecord(db, {
        content: JSON.stringify(wrapper),
        ...(projectId !== null && { projectId }),
      });

      const body: ApiSuccess<{ noteId: string; title: string; url: string }> = {
        success: true,
        data: {
          noteId: note.id,
          title,
          url: `${env.FRONTEND_BASE_URL}/think?noteId=${note.id}`,
        },
      };
      res.status(HTTP_STATUS.CREATED).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/session/:sessionId/spec-draft
 * Drafts a structured spec note from the conversation (not a transcript): summary, why it fits, users,
 * what it does, decisions, open questions, sources. Returns the title and Markdown; the web app turns the
 * Markdown into editor blocks, creates the note and links the chat to it (/link-note).
 */
router.post('/session/:sessionId/spec-draft', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const draft = await draftSpecFromSession(getDb(), sessionId);
      const body: ApiSuccess<{ title: string; markdown: string }> = { success: true, data: draft };
      res.json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/session/:sessionId/link-note   Body: { noteId, title }
 * The chat moves in alongside the note: the Think panel for that note shows this conversation (so Athena keeps
 * everything discussed), it leaves the main chat list, any Plan task linked to the chat gets a link to the
 * note, and the chat records where it went.
 */
router.post('/session/:sessionId/link-note', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const { noteId, title } = req.body as { noteId?: string; title?: string };
      if (typeof noteId !== 'string' || noteId.trim() === '') throw new ValidationError('noteId required', { noteId: 'required' });
      const db = getDb();
      await linkSessionToNote(db, sessionId, noteId.trim());
      const noteTitle = typeof title === 'string' && title.trim() !== '' ? title.trim() : 'the new note';
      const tasks = await db.query<{ task_id: string }>(`SELECT task_id::text FROM task_links WHERE target_type = 'chat' AND target_id = $1`, [sessionId]);
      for (const t of tasks.rows) {
        await db.query(
          `INSERT INTO task_links (task_id, target_type, target_id, target_title, target_url) VALUES ($1, 'note', $2, $3, $4)
           ON CONFLICT (task_id, target_type, target_id) DO NOTHING`,
          [t.task_id, noteId.trim(), noteTitle, `/think?noteId=${noteId.trim()}`],
        );
      }
      await db.query(
        `INSERT INTO ai_chat_messages (session_id, role, content, persona, sources) VALUES ($1, 'assistant', $2, $3, $4)`,
        [sessionId, `📓 This conversation now lives with the note **${noteTitle}** in Think — open the note and we carry on there, with everything discussed so far.`, await getSessionPersona(db, sessionId), ['moved_to_note']],
      );
      res.json({ success: true, data: { linkedTasks: tasks.rows.length } });
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/session/:sessionId/end
 * Ends a session, summarises it, and saves the summary to blob storage.
 */
router.post('/session/:sessionId/end', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const db = getDb();
      const storedHistory = await getOrCreateSessionHistory(db, sessionId);

      if (storedHistory.length === 0) {
        res.status(HTTP_STATUS.OK).json({ success: true, data: { summary: null } });
        return;
      }

      const summary = await summariseSession(toConversationMessages(storedHistory));
      const date = new Date().toISOString().substring(0, 'YYYY-MM-DD'.length);
      const blobPath = `sessions/${date}-${sessionId}.md`;

      await uploadBlobAsText(env.CMS_BLOB_CONTAINER, blobPath, summary, 'text/markdown');

      const body: ApiSuccess<{ summary: string; blobPath: string }> = {
        success: true,
        data: { summary, blobPath },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/actions/propose
 * Proposes a write action for user confirmation.
 * Body: { sessionId, actionType, description, payload }
 */
router.post('/actions/propose', (req: Request, res: Response, next: NextFunction): void => {
  try {
    const { sessionId, actionType, description, payload } = req.body as {
      sessionId?: string;
      actionType?: WriteActionType;
      description?: string;
      payload?: WriteActionPayload;
    };
    if (!sessionId || !actionType || !description || !payload) {
      throw new ValidationError('sessionId, actionType, description, payload all required');
    }
    const proposal = proposeWriteAction(sessionId, actionType, description, payload);
    const body: ApiSuccess<typeof proposal> = { success: true, data: proposal };
    res.status(HTTP_STATUS.CREATED).json(body);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/ai/actions/:proposalId/confirm
 * Executes a write action after user confirmation.
 */
router.post('/actions/:proposalId/confirm', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { proposalId } = req.params as { proposalId: string };
      await confirmWriteAction(proposalId);
      recordAiDecision(getDb(), { kind: 'confirm', agent: 'athena', targetType: 'write-action', targetId: proposalId });
      const body: ApiSuccess<{ proposalId: string }> = {
        success: true,
        data: { proposalId },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/actions/:proposalId/cancel
 */
router.post('/actions/:proposalId/cancel', (req: Request, res: Response, next: NextFunction): void => {
  try {
    const { proposalId } = req.params as { proposalId: string };
    cancelWriteAction(proposalId);
    recordAiDecision(getDb(), { kind: 'cancel', agent: 'athena', targetType: 'write-action', targetId: proposalId });
    const body: ApiSuccess<{ proposalId: string }> = { success: true, data: { proposalId } };
    res.status(HTTP_STATUS.OK).json(body);
  } catch (err) {
    next(err);
  }
});

export { router as aiRouter };
