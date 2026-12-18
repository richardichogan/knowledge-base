/**
 * certScores.ts — Practice exam score history
 *
 * POST /api/cert-scores          { cert_code, score, task_id?, notes? }
 * GET  /api/cert-scores?cert_code=GH-900
 */

import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { HTTP_STATUS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import { listCertScores, recordCertScore, type CertScoreRow as Row } from '../services/certScores.js';

const MAX_SCORE = 100;

const router = Router();

// POST /api/cert-scores
router.post('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { cert_code, score, task_id, notes } = req.body as {
        cert_code: string;
        score: number;
        task_id?: string;
        notes?: string;
      };
      if (!cert_code) throw new ValidationError('cert_code is required');
      if (typeof score !== 'number' || score < 0 || score > MAX_SCORE)
        throw new ValidationError('score must be a number between 0 and 100');

      const db = getDb();
      const row = await recordCertScore(db, { certCode: cert_code, score, taskId: task_id, notes });
      const body: ApiSuccess<Row> = { success: true, data: row };
      res.status(HTTP_STATUS.CREATED).json(body);
    } catch (err) { next(err); }
  })();
});

// GET /api/cert-scores?cert_code=
router.get('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { cert_code } = req.query as { cert_code?: string };
      if (!cert_code) throw new ValidationError('cert_code query param is required');

      const db = getDb();
      const rows = await listCertScores(db, cert_code);
      const body: ApiSuccess<Row[]> = { success: true, data: rows };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

export default router;
