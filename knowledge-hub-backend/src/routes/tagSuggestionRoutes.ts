/**
 * routes/tagSuggestionRoutes.ts
 * CRUD for the pending_tag_suggestions table.
 *
 * GET    /api/tag-suggestions          — list pending suggestions
 * POST   /api/tag-suggestions/:id/accept  — create tag + back-apply
 * POST   /api/tag-suggestions/:id/reject  — mark rejected
 * POST   /api/tag-suggestions/:id/merge   — map to existing tag + back-apply
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { HTTP_STATUS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import {
  acceptAllTagSuggestions, acceptTagSuggestion, countTagSuggestions, listTagSuggestions, mergeTagSuggestion,
  rejectAllTagSuggestions, rejectTagSuggestion, type PendingSuggestion,
} from '../services/tagSuggestions.js';

export type { PendingSuggestion } from '../services/tagSuggestions.js';

const router = Router();

// ── GET /api/tag-suggestions ──────────────────────────────────────────────────

router.get('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const data = await listTagSuggestions(getDb(), req.query['all'] === '1');
      const body: ApiSuccess<PendingSuggestion[]> = { success: true, data };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── GET /api/tag-suggestions/counts — how many are shown by default vs hidden as weak ──

router.get('/counts', (_req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const body: ApiSuccess<{ strong: number; weak: number }> = {
        success: true, data: await countTagSuggestions(getDb()),
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── POST /api/tag-suggestions/:id/accept ─────────────────────────────────────

router.post('/:id/accept', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const { id } = req.params;
      const { parentId = null, colour = null } = req.body as { parentId?: string | null; colour?: string | null };
      const tagId = await acceptTagSuggestion(db, id, parentId, colour);
      const body: ApiSuccess<{ tagId: string }> = { success: true, data: { tagId } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── POST /api/tag-suggestions/:id/reject ─────────────────────────────────────

router.post('/:id/reject', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const { id } = req.params;
      await rejectTagSuggestion(db, id);
      const body: ApiSuccess<void> = { success: true, data: undefined };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── POST /api/tag-suggestions/:id/merge ──────────────────────────────────────

router.post('/:id/merge', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const { id } = req.params;
      const { mergeToTagId: legacyKey, mergeToId } = req.body as { mergeToTagId?: string; mergeToId?: string };
      const mergeToTagId = mergeToId ?? legacyKey;
      if (!mergeToTagId) throw new ValidationError('mergeToTagId is required', {});
      await mergeTagSuggestion(db, id, mergeToTagId);
      const body: ApiSuccess<void> = { success: true, data: undefined };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── POST /api/tag-suggestions/accept-all ─────────────────────────────────────
// Accepts all pending suggestions as concept tags under the given parentId.

router.post('/accept-all', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const { parentId = null, colour = null } = req.body as { parentId?: string | null; colour?: string | null };
      const accepted = await acceptAllTagSuggestions(db, parentId, colour);
      const body: ApiSuccess<{ accepted: number }> = { success: true, data: { accepted } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── POST /api/tag-suggestions/reject-all ─────────────────────────────────────

router.post('/reject-all', (_req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const rejected = await rejectAllTagSuggestions(getDb());
      const body: ApiSuccess<{ rejected: number }> = { success: true, data: { rejected } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

export { router as tagSuggestionRouter };
