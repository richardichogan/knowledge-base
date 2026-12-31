import { queueAutoTag } from '../services/autoTagging.js';
import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { HTTP_STATUS, AI_DEFAULT_MAX_TOKENS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import type { ApiSuccess, PaginatedList } from '../types/apiResponse.js';
import { FoundryClient } from '../ai/foundryClient.js';
import { promptGuidance, type OperationalGuidanceId } from '../ai/operationalGuidance.js';
import { env } from '../config/env.js';
import { removeTaskFromSearch, syncTaskToTimeline, type Task } from '../services/taskRecords.js';
import { reviewPlan } from '../services/planReview.js';
import { atRiskTasks, getCheckin, saveCheckin, workDay } from '../services/planNudges.js';
import {
  archiveTask, createTask, deleteTask, listTasks, readTask, updateTask, type TaskCreateInput, type TaskUpdateInput,
} from '../services/taskOperations.js';
import { addTaskNote, listTaskNotes, type TaskNote } from '../services/taskNotes.js';
import { addTaskLink, deleteTaskLink, listTaskLinks, type TaskLink } from '../services/taskLinks.js';

const ISO_DATE_LENGTH = 10;
const MAX_SETTLED = 50;
const router = Router();

const requestOwnerId = (req: Request): string | undefined => ('userId' in req && typeof req.userId === 'string' ? req.userId : undefined);

router.get('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { status, projectId } = req.query as Record<string, string | undefined>;
      const tasks = await listTasks(getDb(), { status, projectId, ownerId: requestOwnerId(req) ?? null });
      const body: ApiSuccess<PaginatedList<Task>> = { success: true, data: { items: tasks, total: tasks.length, page: 1, pageSize: tasks.length, hasMore: false } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

router.post('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { task, assistance } = await createTask(getDb(), req.body as TaskCreateInput, requestOwnerId(req));
      const body: ApiSuccess<Task & { assistanceStatus: typeof assistance.status }> = {
        success: true, data: { ...task, assistanceStatus: assistance.status },
      };
      res.status(HTTP_STATUS.CREATED).json(body);
      void syncTaskToTimeline(getDb(), task);
      queueAutoTag(getDb(), 'task', task.id);
    } catch (err) { next(err); }
  })();
});

router.patch('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const id = String(req.params['id']);
      const input = req.body as TaskUpdateInput;
      const { task, spawnedTasks, assistance } = await updateTask(getDb(), id, input, requestOwnerId(req));
      const body: ApiSuccess<Task & { assistanceStatus?: 'queued' | 'failed' | 'skipped' }> = {
        success: true, data: { ...task, ...(assistance ? { assistanceStatus: assistance.status } : {}) },
      };
      res.status(HTTP_STATUS.OK).json(body);
      void syncTaskToTimeline(getDb(), task);
      for (const spawned of spawnedTasks) void syncTaskToTimeline(getDb(), spawned);
      if (input.title !== undefined || input.body !== undefined) queueAutoTag(getDb(), 'task', id);
    } catch (err) { next(err); }
  })();
});

router.post('/:id/archive', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const task = await archiveTask(db, String(req.params['id']));
      const body: ApiSuccess<Task> = { success: true, data: task };
      res.status(HTTP_STATUS.OK).json(body);
      void syncTaskToTimeline(db, task);
    } catch (err) { next(err); }
  })();
});

router.delete('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const id = String(req.params['id']);
      await deleteTask(getDb(), id);
      const body: ApiSuccess<void> = { success: true, data: undefined };
      res.status(HTTP_STATUS.OK).json(body);
      void removeTaskFromSearch(getDb(), id);
    } catch (err) { next(err); }
  })();
});

// ── Activity log ──────────────────────────────────────────────────────────────

router.get('/:id/notes', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const notes = await listTaskNotes(getDb(), String(req.params['id']));
      const body: ApiSuccess<TaskNote[]> = { success: true, data: notes };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

router.post('/:id/notes', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const input = req.body as { body?: string };
      if (!input.body?.trim()) throw new ValidationError('body is required', { body: 'required' });
      const note = await addTaskNote(getDb(), String(req.params['id']), input.body.trim());
      const body: ApiSuccess<TaskNote> = { success: true, data: note };
      res.status(HTTP_STATUS.CREATED).json(body);
    } catch (err) { next(err); }
  })();
});

// ── Linked items ──────────────────────────────────────────────────────────────

router.get('/:id/links', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const links = await listTaskLinks(getDb(), String(req.params['id']));
      const body: ApiSuccess<TaskLink[]> = { success: true, data: links };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

router.post('/:id/links', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const input = req.body as { targetType?: string; targetId?: string; targetTitle?: string; targetUrl?: string };
      if (!input.targetType || !input.targetId) throw new ValidationError('targetType and targetId are required', {});
      const { link, created } = await addTaskLink(getDb(), String(req.params['id']), {
        targetType: input.targetType, targetId: input.targetId, targetTitle: input.targetTitle, targetUrl: input.targetUrl,
      });
      if (!created) {
        res.status(HTTP_STATUS.OK).json({ success: true, data: link });
        return;
      }
      const body: ApiSuccess<TaskLink> = { success: true, data: link };
      res.status(HTTP_STATUS.CREATED).json(body);
    } catch (err) { next(err); }
  })();
});

router.delete('/:id/links/:linkId', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      await deleteTaskLink(getDb(), String(req.params['id']), String(req.params['linkId']));
      res.status(HTTP_STATUS.OK).json({ success: true, data: undefined });
    } catch (err) { next(err); }
  })();
});

// ── POST /api/tasks/import ────────────────────────────────────────────────────
// Accepts markdown + a document type and uses AI to extract/generate tasks.

// Extraction direction per document type is editable feature guidance; the JSON contract stays here.
const IMPORT_GUIDANCE_IDS: Record<string, OperationalGuidanceId> = {
  podcast: 'task-import-podcast-extraction',
  meeting: 'task-import-meeting-extraction',
  general: 'task-import-general-extraction',
};
const IMPORT_OUTPUT_CONTRACT = 'Return ONLY a valid JSON array. No markdown fences. Each object: { "title": string, "body": string, "dueDate": "YYYY-MM-DD" | null, "priority": "urgent"|"high"|"normal"|"low", "status": "backlog", "projectId": string }';


interface ImportedTaskSuggestion {
  title: string;
  body: string;
  dueDate: string | null;
  priority: Task['priority'];
  status: Task['status'];
  projectId: string;
}

/**
 * POST /api/tasks/review   Body: { today?: 'YYYY-MM-DD' }
 * Athena's weekly review — returns proposals only; the client applies the ones the user accepts.
 */
router.post('/review', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const today = (req.body as { today?: unknown }).today;
      const day = typeof today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : new Date().toISOString().slice(0, ISO_DATE_LENGTH);
      const data = await reviewPlan(getDb(), day);
      res.status(HTTP_STATUS.OK).json({ success: true, data });
    } catch (err) { next(err); }
  })();
});

/** GET /api/tasks/at-risk?today=YYYY-MM-DD — the 1–2 open tasks most likely being forgotten. */
router.get('/at-risk', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const data = await atRiskTasks(getDb(), workDay(req.query['today']));
      res.status(HTTP_STATUS.OK).json({ success: true, data });
    } catch (err) { next(err); }
  })();
});

/** GET /api/tasks/checkin?today=YYYY-MM-DD — end-of-day check-in state and today's open items. */
router.get('/checkin', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const data = await getCheckin(getDb(), workDay(req.query['today']));
      res.status(HTTP_STATUS.OK).json({ success: true, data });
    } catch (err) { next(err); }
  })();
});

/** POST /api/tasks/checkin  Body: { today?, status: 'completed' | 'skipped', settled?: [{ taskId, action }] } */
router.post('/checkin', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const body = req.body as { today?: unknown; status?: unknown; settled?: unknown };
      if (body.status !== 'completed' && body.status !== 'skipped') throw new ValidationError('status must be completed or skipped', { status: 'invalid' });
      const settled = Array.isArray(body.settled) ? body.settled.slice(0, MAX_SETTLED) : [];
      const day = workDay(body.today);
      await saveCheckin(getDb(), day, body.status, settled);
      res.status(HTTP_STATUS.OK).json({ success: true, data: { day, status: body.status } });
    } catch (err) { next(err); }
  })();
});

router.post('/import', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { content, type } = req.body as { content?: string; type?: string };
      if (!content?.trim()) throw new ValidationError('content is required', {});
      if (!env.AZURE_OPENAI_API_KEY && !env.AZURE_OPENAI_ENDPOINT) {
        throw new ValidationError('AI service not configured', {});
      }

      const client = new FoundryClient('task-ai');
      const todayStr = new Date().toISOString().substring(0, 'YYYY-MM-DD'.length);
      const guidanceId = IMPORT_GUIDANCE_IDS[type ?? 'general'] ?? 'task-import-general-extraction';
      const systemPrompt = [await promptGuidance(guidanceId, { today: todayStr }, getDb()), IMPORT_OUTPUT_CONTRACT].filter(Boolean).join('\n');
      const raw = await client.chat(
        'standard',
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Here is the markdown document:\n\n${content}` },
        ],
        AI_DEFAULT_MAX_TOKENS,
      );

      // Strip any markdown code fences the model might add
      const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      let suggestions: ImportedTaskSuggestion[];
      try {
        suggestions = JSON.parse(cleaned) as ImportedTaskSuggestion[];
      } catch {
        throw new ValidationError('AI returned invalid JSON — please try again', {});
      }


      const body: ApiSuccess<ImportedTaskSuggestion[]> = { success: true, data: suggestions };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

router.get('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    const task = await readTask(getDb(), String(req.params.id));
    res.json({ success: true, data: task });
  })().catch(next);
});

export { router as tasksRouter };
