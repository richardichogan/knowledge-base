/**
 * routes/memories.ts — Athena's learned memory (Memory page) and reply feedback.
 *
 *   GET    /api/memories          → all memories (instructions, examples, profile, suggestions)
 *   POST   /api/memories          → add one manually
 *   PATCH  /api/memories/:id      → edit content/scope, approve (active), pause, dismiss
 *   DELETE /api/memories/:id      → remove
 *   POST   /api/memories/feedback → 👍 saves the reply as an example for its persona;
 *                                   👎 + note drafts a *suggested* instruction to approve
 */

import { Router } from 'express';
import { recordAiDecision } from '../ai/aiLedger.js';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { HTTP_STATUS } from '../config/constants.js';
import { ConflictError, ValidationError } from '../types/errors.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import { createMemory, deleteMemory, listMemories, parseMemoryPatch, updateMemory } from '../ai/athenaMemory.js';
import type { AthenaMemory, MemoryKind, MemoryScopeType } from '../ai/athenaMemory.js';
import { draftInstructionFromFeedback } from '../ai/memorySuggestions.js';
import { acquireMemoryEdit, discardSharedMemoryDraft, listSharedMemoryDrafts, memoryTurnsActive, releaseMemoryLease, renewMemoryLease, saveSharedMemoryDraft, withMemoryCreation, withMemoryMutation } from '../ai/memoryLeases.js';
import { listApplicationSafeguards } from '../ai/safeguards.js';
import { operationalGuidance } from '../ai/operationalGuidance.js';

const SCOPES: readonly MemoryScopeType[] = ['global', 'persona', 'project', 'output', 'agent', 'feature'];
const EDITABLE_KINDS: readonly MemoryKind[] = ['memory', 'instruction', 'rule'];
const EXAMPLE_MAX_CHARS = 8_000;

export const memoriesRouter = Router();

memoriesRouter.get('/', (_req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const memories = await listMemories(getDb());
      const body: ApiSuccess<{ memories: AthenaMemory[]; categorySchemaVersion: 1 }> = { success: true, data: { memories, categorySchemaVersion: 1 } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

memoriesRouter.get('/editing-status', (_req: Request, res: Response, next: NextFunction): void => {
  void memoryTurnsActive(getDb()).then(active => res.status(HTTP_STATUS.OK).json({ success: true, data: { active } })).catch(next);
});

memoriesRouter.get('/safeguards', (_req: Request, res: Response): void => {
  res.status(HTTP_STATUS.OK).json({ success: true, data: { safeguards: listApplicationSafeguards() } });
});

memoriesRouter.get('/drafts', (_req: Request, res: Response, next: NextFunction): void => {
  void listSharedMemoryDrafts(getDb()).then(drafts => res.status(HTTP_STATUS.OK).json({ success: true, data: { drafts } })).catch(next);
});

memoriesRouter.post('/:id/edit-lease', (req: Request, res: Response, next: NextFunction): void => {
  const takeover = (req.body as { takeover?: unknown } | undefined)?.takeover;
  if (takeover !== undefined && typeof takeover !== 'boolean') { next(new ValidationError('Invalid takeover request.')); return; }
  void acquireMemoryEdit(getDb(), String(req.params['id']), takeover === true)
    .then(edit => res.status(HTTP_STATUS.CREATED).json({ success: true, data: edit })).catch(next);
});

memoriesRouter.put('/:id/draft', (req: Request, res: Response, next: NextFunction): void => {
  const body = req.body as { token?: unknown; draft?: unknown };
  if (typeof body?.token !== 'string') { next(new ValidationError('An edit lease is required.')); return; }
  void saveSharedMemoryDraft(getDb(), String(req.params['id']), body.token, body.draft)
    .then(() => res.status(HTTP_STATUS.OK).json({ success: true, data: { saved: true } })).catch(next);
});

memoriesRouter.delete('/:id/draft', (req: Request, res: Response, next: NextFunction): void => {
  const body = req.body as { token?: unknown; sequence?: unknown };
  if (typeof body?.token !== 'string' || typeof body.sequence !== 'number') { next(new ValidationError('The current draft and edit lease are required.')); return; }
  void discardSharedMemoryDraft(getDb(), String(req.params['id']), body.token, body.sequence)
    .then(() => res.status(HTTP_STATUS.OK).json({ success: true, data: { discarded: true } })).catch(next);
});

memoriesRouter.put('/edit-lease/:token', (req: Request, res: Response, next: NextFunction): void => {
  void renewMemoryLease(getDb(), String(req.params['token']), 'edit').then(renewed => {
    if (!renewed) throw new ConflictError('Your edit lease expired. Copy your draft and reopen the entry before saving.', 'MEMORY_EDIT_EXPIRED');
    res.status(HTTP_STATUS.OK).json({ success: true, data: { renewed: true } });
  }).catch(next);
});

memoriesRouter.delete('/edit-lease/:token', (req: Request, res: Response, next: NextFunction): void => {
  void releaseMemoryLease(getDb(), String(req.params['token']), 'edit')
    .then(() => res.status(HTTP_STATUS.OK).json({ success: true, data: { released: true } })).catch(next);
});

memoriesRouter.post('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { content, kind, scopeType, scopeValue } = req.body as { content?: unknown; kind?: unknown; scopeType?: unknown; scopeValue?: unknown };
      if (typeof content !== 'string' || content.trim() === '') throw new ValidationError('content required', { content: 'required' });
      const selectedKind = EDITABLE_KINDS.find(value => value === kind);
      if (kind !== undefined && selectedKind === undefined) throw new ValidationError('Invalid category.', { kind: 'invalid' });
      const scope = scopeType === undefined ? 'global' : SCOPES.find((s) => s === scopeType);
      if (!scope) throw new ValidationError('Invalid scope.');
      if (scope === 'feature' && !operationalGuidance(scopeValue)) throw new ValidationError('Unknown operational guidance.');
      if (scope === 'feature' && (selectedKind ?? 'instruction') !== 'instruction') throw new ValidationError('Operational guidance must be an instruction.');
      if (scope !== 'global' && (typeof scopeValue !== 'string' || scopeValue.trim() === '')) throw new ValidationError('A non-global scope needs its scope value.');
      const input = {
        content,
        ...(selectedKind !== undefined ? { kind: selectedKind } : {}),
        scopeType: scope,
        scopeValue: typeof scopeValue === 'string' ? scopeValue : null,
        origin: 'manual' as const,
      };
      const db = getDb();
      const memory = scope === 'feature'
        ? await withMemoryCreation(db, client => createMemory(client, input))
        : await createMemory(db, input);
      const body: ApiSuccess<AthenaMemory> = { success: true, data: memory };
      res.status(HTTP_STATUS.CREATED).json(body);
    } catch (err) { next(err); }
  })();
});

memoriesRouter.patch('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { id } = req.params as { id: string };
      const b = req.body as { content?: unknown; kind?: unknown; scopeType?: unknown; scopeValue?: unknown; status?: unknown; revision?: unknown; editLease?: unknown; draftSequence?: unknown };
      const patch = parseMemoryPatch(b);
      if (typeof b.revision !== 'number' || !Number.isSafeInteger(b.revision) || b.revision < 1) throw new ValidationError('A current revision is required.', { revision: 'invalid' });
      if (b.editLease !== undefined && typeof b.editLease !== 'string') throw new ValidationError('Invalid edit lease.');
      if (b.draftSequence !== undefined && (typeof b.draftSequence !== 'number' || !Number.isSafeInteger(b.draftSequence) || b.draftSequence < 1)) throw new ValidationError('Invalid draft sequence.');
      const memory = await withMemoryMutation(getDb(), id, { type: 'editor', ...(typeof b.editLease === 'string' && { token: b.editLease }),
        ...(typeof b.draftSequence === 'number' && { draftSequence: b.draftSequence }),
        ...(patch.content !== undefined && { draftContent: patch.content }),
        ...(typeof b.revision === 'number' && { draftRevision: b.revision }),
        ...(patch.scopeType !== undefined && { draftScopeType: patch.scopeType }),
        ...('scopeValue' in patch && { draftScopeValue: patch.scopeValue }) },
        client => updateMemory(client, id, patch, b.revision as number));
      if (memory === null) {
        throw new ConflictError('This entry changed or was removed. Reload it before saving.', 'MEMORY_CONFLICT');
      }
      const body: ApiSuccess<AthenaMemory> = { success: true, data: memory };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

memoriesRouter.delete('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { id } = req.params as { id: string };
      const revision = req.query['revision'];
      if (typeof revision !== 'string' || !/^[1-9]\d*$/.test(revision) || !Number.isSafeInteger(Number(revision))) {
        throw new ValidationError('A current revision is required.', { revision: 'invalid' });
      }
      const deleted = await withMemoryMutation(getDb(), id, { type: 'editor' },
        client => deleteMemory(client, id, Number(revision)));
      if (!deleted) {
        throw new ConflictError('This entry changed or was removed. Reload it before deleting.', 'MEMORY_CONFLICT');
      }
      const body: ApiSuccess<{ deleted: true }> = { success: true, data: { deleted: true } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

memoriesRouter.post('/feedback', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { sessionId, rating, comment, replyContent, persona } = req.body as {
        sessionId?: unknown; rating?: unknown; comment?: unknown; replyContent?: unknown; persona?: unknown;
      };
      if (rating !== 'up' && rating !== 'down') throw new ValidationError('rating must be up or down', { rating: 'up|down' });
      const reply = typeof replyContent === 'string' ? replyContent : '';
      const note = typeof comment === 'string' ? comment.trim() : '';
      const personaId = typeof persona === 'string' && persona !== '' ? persona : 'general';
      const session = typeof sessionId === 'string' && sessionId !== '' ? sessionId : null;
      const db = getDb();

      let memory: AthenaMemory | null = null;
      if (rating === 'up' && reply.trim() !== '') {
        memory = await createMemory(db, {
          kind: 'example',
          content: reply.slice(0, EXAMPLE_MAX_CHARS),
          scopeType: 'persona',
          scopeValue: personaId,
          origin: 'feedback',
          sourceSessionId: session,
        });
      } else if (rating === 'down' && note !== '') {
        const draft = await draftInstructionFromFeedback(note, reply, personaId);
        memory = await createMemory(db, {
          content: draft.instruction,
          scopeType: draft.scope,
          scopeValue: draft.scopeValue,
          status: 'suggested',
          origin: 'feedback',
          sourceSessionId: session,
          sourceExcerpt: note,
        });
      }

      await db.query(
        `INSERT INTO athena_feedback (session_id, rating, comment, persona, reply_excerpt, memory_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [session, rating, note || null, personaId, reply.slice(0, 1_000) || null, memory?.id ?? null],
      );
      recordAiDecision(db, { kind: rating === 'up' ? 'thumbs-up' : 'thumbs-down', agent: 'athena', targetType: 'chat-reply',
        targetId: session ?? 'unknown', sessionId: session, note, aiContent: reply || null, details: { persona: personaId, memoryId: memory?.id ?? null } });
      const body: ApiSuccess<{ memory: AthenaMemory | null }> = { success: true, data: { memory } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});
