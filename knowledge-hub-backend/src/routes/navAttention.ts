/**
 * GET /api/nav/attention — counts behind the header tab badges.
 *   think:    spark themes not yet seen
 *   discover: articles to review that arrived after `discoverSince` (the client's last Discover visit)
 *   plan:     open tasks past their due date
 *   build:    build tasks waiting on you (approval, blocked, failed)
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { HTTP_STATUS } from '../config/constants.js';
import { workDay } from '../services/planNudges.js';
import { countNavAttention } from '../services/navAttention.js';

export const navAttentionRouter = Router();
const MAX_DISCOVER_SINCE_CHARS = 40;

function sinceParam(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > MAX_DISCOVER_SINCE_CHARS) return null;
  const time = Date.parse(input);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

navAttentionRouter.get('/attention', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const since = sinceParam(req.query['discoverSince']);
      const data = await countNavAttention(db, since, workDay(req.query['today']));
      res.status(HTTP_STATUS.OK).json({
        success: true,
        data,
      });
    } catch (err) { next(err); }
  })();
});
