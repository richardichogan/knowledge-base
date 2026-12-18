/**
 * routes/repoMappings.ts
 * CRUD for repo-to-taxonomy-tag mappings.
 *
 * Each mapping links one taxonomy tag to one or more GitHub repos / GitLab paths.
 * Used by the timeline to auto-tag content items based on their source repo.
 *
 * GET    /api/repo-mappings          — all mappings (with tag name/colour resolved)
 * POST   /api/repo-mappings          — create a mapping
 * PATCH  /api/repo-mappings/:id      — update repos/paths/tagId
 * DELETE /api/repo-mappings/:id      — delete a mapping
 */

import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { HTTP_STATUS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import {
  createRepoTagMapping, deleteRepoTagMapping, readRepoTagMappings, updateRepoTagMapping, type RepoTagMapping,
} from '../services/repositoryMappings.js';

const router = Router();

router.get('/', (_req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const mappings = await readRepoTagMappings(db);
      const body: ApiSuccess<RepoTagMapping[]> = {
        success: true,
        data: mappings,
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── POST /api/repo-mappings ───────────────────────────────────────────────────

router.post('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { tagId, githubRepos = [], gitlabPaths = [] } = req.body as {
        tagId?: string;
        githubRepos?: string[];
        gitlabPaths?: string[];
      };

      if (!tagId || typeof tagId !== 'string') {
        throw new ValidationError('tagId is required', {});
      }
      const mapping = await createRepoTagMapping(getDb(), { tagId, githubRepos, gitlabPaths });
      const body: ApiSuccess<RepoTagMapping> = { success: true, data: mapping };
      res.status(HTTP_STATUS.CREATED).json(body);
    } catch (err) { next(err); }
  })();
});

// ── PATCH /api/repo-mappings/:id ─────────────────────────────────────────────

router.patch('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { tagId, githubRepos, gitlabPaths } = req.body as {
        tagId?: string;
        githubRepos?: string[];
        gitlabPaths?: string[];
      };
      const mapping = await updateRepoTagMapping(getDb(), req.params['id'] ?? '', { tagId, githubRepos, gitlabPaths });
      const body: ApiSuccess<RepoTagMapping> = { success: true, data: mapping };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── DELETE /api/repo-mappings/:id ────────────────────────────────────────────

router.delete('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      await deleteRepoTagMapping(getDb(), req.params['id'] ?? '');
      const body: ApiSuccess<void> = { success: true, data: undefined };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

export { router as repoMappingsRouter };
