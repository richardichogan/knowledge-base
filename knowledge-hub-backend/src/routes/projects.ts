/**
 * Projects route ? PostgreSQL-backed CRUD.
 *
 * Table: projects (Change 006 in schema.sql)
 * Edits are purely local ? they never touch GitLab or GitHub data.
 * gitlab_paths / github_repos are used by the timeline to match items to projects.
 */

import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { HTTP_STATUS } from '../config/constants.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import { createProject, deleteProject, listProjectGroups, listProjects, updateProject, type Project } from '../services/projectRecords.js';
export type { ProjectType } from '../services/projectTypes.js';
export type {
  Project, ProjectCategory, ProjectColour, ProjectImportance, ProjectLifecycleState, ProjectLink, ProjectPriority,
} from '../services/projectRecords.js';

// ?? Router ????????????????????????????????????????????????????????????????????

const router = Router();

// GET /api/projects/groups ? project groups (top-level filing tags)
router.get('/groups', (_req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const groups = await listProjectGroups(getDb());
      const body: ApiSuccess<{ id: string; name: string }[]> = { success: true, data: groups };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// GET /api/projects ? list all, optional ?category=&priority= filters
router.get('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { category, priority } = req.query as Record<string, string | undefined>;
      const body: ApiSuccess<Project[]> = { success: true, data: await listProjects(getDb(), { category, priority }) };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// POST /api/projects ? create
router.post('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const body: ApiSuccess<Project> = { success: true, data: await createProject(getDb(), req.body as Record<string, unknown>) };
      res.status(HTTP_STATUS.CREATED).json(body);
    } catch (err) { next(err); }
  })();
});

// PATCH /api/projects/:id ? update
router.patch('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const updated = await updateProject(getDb(), req.params['id'] ?? '', req.body as Record<string, unknown>);
      const body: ApiSuccess<Project> = { success: true, data: updated };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// DELETE /api/projects/:id
router.delete('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      await deleteProject(getDb(), req.params['id'] ?? '');
      const body: ApiSuccess<void> = { success: true, data: undefined };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

export { router as projectsRouter };
export type { Project as ProjectRecord };
