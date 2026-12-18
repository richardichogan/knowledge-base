import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { deleteRepoProjectMapping, readRepoProjectMappingConfig, saveRepoProjectMapping } from '../services/repositoryMappings.js';
import { getDb } from '../db/db.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import { ValidationError } from '../types/errors.js';

export const repoProjectMappingsRouter = Router();

repoProjectMappingsRouter.get('/config', (_req: Request, res: Response, next: NextFunction): void => {
  void readRepoProjectMappingConfig(getDb()).then(data => res.json({ success: true, data })).catch(next);
});

/**
 * PUT /api/repo-project-mappings
 * Upserts one mapping row by repo full name. projectTagId=null removes mapping.
 */
repoProjectMappingsRouter.put('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { repoFullName, projectTagId } = req.body as {
        repoFullName?: string;
        projectTagId?: string | null;
      };
      const trimmedRepo = String(repoFullName ?? '').trim();
      if (trimmedRepo === '') throw new ValidationError('repoFullName is required', { repoFullName: 'required' });

      if (projectTagId === null) {
        await deleteRepoProjectMapping(getDb(), trimmedRepo);
        const out: ApiSuccess<{ repoFullName: string; projectTagId: null }> = {
          success: true,
          data: { repoFullName: trimmedRepo, projectTagId: null },
        };
        res.json(out);
        return;
      }

      if (typeof projectTagId !== 'string' || projectTagId.trim() === '') {
        throw new ValidationError('projectTagId is required (or null to unmap)', { projectTagId: 'required' });
      }

      await saveRepoProjectMapping(getDb(), trimmedRepo, projectTagId);

      const out: ApiSuccess<{ repoFullName: string; projectTagId: string }> = {
        success: true,
        data: { repoFullName: trimmedRepo, projectTagId },
      };
      res.json(out);
    } catch (err) {
      next(err);
    }
  })();
});
