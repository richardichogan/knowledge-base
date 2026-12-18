import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { getDb } from '../db/db.js';
import { listAgentJobs } from '../agents/index.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { ValidationError } from '../types/errors.js';
import { LEARNING_LIMITS, record, text } from '../learning/contracts.js';
import { askLearningAgent } from '../learning/agent.js';
import { answerLearningQuestion, getLearningSession, learningOverview, learningQuestionView,
  learningSessionDetail, reportLearningQuestion, skipLearningQuestion } from '../learning/store.js';
import { requestLearningPreparation, startLearningSession } from '../learning/sessions.js';
import { learningTopicHistory } from '../learning/progress.js';

export const learningRouter = Router();
const wrap = (run: (req: Request) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction): void => {
  void run(req).then(data => { res.json({ success: true, data }); }).catch(next);
};
const owner = (req: Request): string => (req as AuthenticatedRequest).userId;
const sessionId = (req: Request): string => {
  const id = req.params['id'];
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new ValidationError('Invalid learning session ID.');
  return id;
};
const position = (req: Request): number => {
  const value = req.params['position'];
  if (!value || !/^[0-9]$/.test(value)) throw new ValidationError('Invalid learning question position.');
  return Number(value);
};
const modelLimit = rateLimit({ windowMs: 60_000, max: 6, standardHeaders: true, legacyHeaders: false,
  message: { success: false, error: { code: 'LEARNING_RATE_LIMIT', message: 'Please wait before requesting more learning work.' } } });

learningRouter.get('/', wrap(req => learningOverview(getDb(), owner(req))));
learningRouter.get('/topics/:topic/history', wrap(req => {
  const offset = req.query['offset'] ?? '0';
  if (typeof offset !== 'string' || !/^\d{1,7}$/.test(offset)) throw new ValidationError('Invalid learning history offset.');
  return learningTopicHistory(getDb(), owner(req), req.params['topic'] ?? '', Number(offset));
}));
learningRouter.post('/sessions', modelLimit, wrap(async req => startLearningSession(getDb(), owner(req))));
learningRouter.get('/sessions/:id', wrap(req => learningSessionDetail(getDb(), sessionId(req), owner(req))));
learningRouter.get('/sessions/:id/jobs', wrap(async req => {
  await getLearningSession(getDb(), sessionId(req), owner(req));
  return listAgentJobs(getDb(), { subjectType: 'learning-session', subjectId: sessionId(req), limit: 5 });
}));
learningRouter.post('/sessions/:id/prepare', modelLimit, wrap(async req => {
  const db = getDb();
  const id = sessionId(req);
  return requestLearningPreparation(db, id, owner(req));
}));
learningRouter.get('/sessions/:id/items/:position', wrap(req => learningQuestionView(getDb(), sessionId(req), position(req), owner(req))));
learningRouter.post('/sessions/:id/items/:position/answer', wrap(async req => {
  await answerLearningQuestion(getDb(), sessionId(req), position(req), owner(req), record(req.body)['chosen']);
  return { saved: true };
}));
learningRouter.post('/sessions/:id/items/:position/skip', wrap(async req => {
  await skipLearningQuestion(getDb(), sessionId(req), position(req), owner(req));
  return { saved: true };
}));
learningRouter.post('/sessions/:id/items/:position/report', wrap(async req => {
  const reason = text(record(req.body)['reason'], 'Report reason', LEARNING_LIMITS.promptChars);
  await reportLearningQuestion(getDb(), sessionId(req), position(req), owner(req), reason);
  return { saved: true };
}));
learningRouter.post('/sessions/:id/items/:position/discuss', modelLimit, wrap(req =>
  askLearningAgent(getDb(), sessionId(req), position(req), owner(req), record(req.body)['question'])));
