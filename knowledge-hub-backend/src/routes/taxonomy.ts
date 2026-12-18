/**
 * routes/taxonomy.ts
 * CRUD for the hierarchical tag taxonomy.
 *
 * GET    /api/taxonomy          — full tree (parents + children)
 * POST   /api/taxonomy          — create a tag (parent or child)
 * PATCH  /api/taxonomy/:id      — update name / colour
 * DELETE /api/taxonomy/:id      — delete a tag (enforces no-children constraint for parents)
 * GET    /api/taxonomy/pending  — suggested tags not yet in taxonomy (review queue)
 * POST   /api/taxonomy/retag    — re-run auto-tagging on all untagged content items
 */

import { Router, type Request, type Response, type NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { HTTP_STATUS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import { tagContent, invalidateConceptTagCache, listPendingTagSuggestions } from '../services/taxonomyService.js';
import {
  createTaxonomyTag, deleteTaxonomyTag, dismissTagSuggestion, listTaxonomyTree, loadRetagWork, updateTaxonomyTag,
} from '../services/taxonomyTags.js';
import { tagCandidate } from '../jobs/taggingSweepJob.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import type { TaxonomyTag } from '../types/taxonomy.js';

export type { TaxonomyTag } from '../types/taxonomy.js';

const router = Router();

// ── GET /api/taxonomy — full tree ─────────────────────────────────────────────

router.get('/', (_req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const parents = await listTaxonomyTree(getDb());
      const body: ApiSuccess<TaxonomyTag[]> = { success: true, data: parents };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── GET /api/taxonomy/pending — review queue ──────────────────────────────────

router.get('/pending', (_req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const rows = await listPendingTagSuggestions(getDb());
      const body: ApiSuccess<typeof rows> = { success: true, data: rows };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── POST /api/taxonomy/pending/dismiss — permanently dismiss a suggestion ─────

router.post('/pending/dismiss', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const { suggestion } = req.body as { suggestion?: string };
      if (!suggestion || typeof suggestion !== 'string' || !suggestion.trim()) {
        throw new ValidationError('suggestion is required', {});
      }
      await dismissTagSuggestion(db, suggestion.trim());
      const body: ApiSuccess<void> = { success: true, data: undefined };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── POST /api/taxonomy ────────────────────────────────────────────────────────

router.post('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const { name, parentId = null, colour = null } = req.body as {
        name: string; parentId?: string | null; colour?: string | null;
      };
      const tag = await createTaxonomyTag(db, { name, parentId, colour });
      const body: ApiSuccess<TaxonomyTag> = { success: true, data: tag };
      res.status(HTTP_STATUS.CREATED).json(body);
    } catch (err) { next(err); }
  })();
});

// ── PATCH /api/taxonomy/:id ───────────────────────────────────────────────────

router.patch('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const { id } = req.params;
      const { name, colour } = req.body as { name?: string; colour?: string | null };
      await updateTaxonomyTag(db, id, { name, colour });
      const resolvedId: string = id ?? '';
      const body: ApiSuccess<{ id: string }> = { success: true, data: { id: resolvedId } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── DELETE /api/taxonomy/:id ──────────────────────────────────────────────────

router.delete('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const { id } = req.params;
      await deleteTaxonomyTag(db, id);
      const body: ApiSuccess<void> = { success: true, data: undefined };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── POST /api/taxonomy/retag — re-run auto-tagging on all content items ───────
// Processes content items due for tagging (never attempted, or failed and due a retry) and
// untagged notes; ?all=true re-runs every content item and note.
// Runs in the background — returns 202 immediately with a count estimate.

const RETAG_SUMMARY_CHARS = 2_000;

// In-memory progress state (single instance — fine for one server process)
let retagProgress: { done: number; total: number; running: boolean; completedAt: string | null } = {
  done: 0, total: 0, running: false, completedAt: null,
};

// ── GET /api/taxonomy/retag/status ────────────────────────────────────────────

router.get('/retag/status', (_req: Request, res: Response): void => {
  res.status(HTTP_STATUS.OK).json({ success: true, data: retagProgress });
});

router.post('/retag', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const all = req.query['all'] === 'true';

      // Invalidate cache so the refreshed tag list is loaded
      invalidateConceptTagCache();

      const { contentItems, notes } = await loadRetagWork(db, all);

      const total = contentItems.length + notes.length;
      retagProgress = { done: 0, total, running: true, completedAt: null };

      res.status(HTTP_STATUS.OK).json({
        success: true,
        data: { queued: total, message: `Retagging ${total} items in background` },
      });

      // Background — fire and forget after response is sent
      void (async (): Promise<void> => {
        let done = 0;
        for (const row of contentItems) {
          await tagCandidate(db, row);
          done++;
          retagProgress.done = done;
        }
        for (const row of notes) {
          let title = 'Note';
          try { title = (JSON.parse(row.content) as { title?: string }).title ?? 'Note'; } catch { /* raw text */ }
          await tagContent(db, row.content.slice(0, RETAG_SUMMARY_CHARS), row.id, 'note', title);
          done++;
          retagProgress.done = done;
        }
        retagProgress.running = false;
        retagProgress.completedAt = new Date().toISOString();
        process.stdout.write(`[retag] complete — ${done} items processed\n`);
      })();
    } catch (err) { next(err); }
  })();
});

export { router as taxonomyRouter };
