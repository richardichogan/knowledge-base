import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { env } from '../config/env.js';
import { isKnowledgeOrchestrationEnabled } from '../ai/knowledge/budgets.js';
import { getKnowledgeHealth, parseHealthQuery, type KnowledgeHealth } from '../health/knowledgeHealth.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import { getSemanticStatus, type SemanticStatus } from '../services/semantic/status.js';
import { readMonitoringConfig } from '../services/semantic/monitoring.js';
import { evaluateSavedTrace, listBlockedActions, listHealthTraces, listTraceEvaluations, readTraceContext, readTraceSpans } from '../health/traceReview.js';
import { ValidationError } from '../types/errors.js';

export const knowledgeHealthRouter = Router();

function queryText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function diagnosticResponse(res: Response, next: NextFunction, read: () => Promise<unknown>): void {
  void read().then(data => { res.json({ success: true, data }); }).catch(next);
}

knowledgeHealthRouter.get('/traces', (req, res, next): void => {
  diagnosticResponse(res, next, () => listHealthTraces(getDb(), parseHealthQuery({
    from: queryText(req.query['from']), to: queryText(req.query['to']), environment: queryText(req.query['environment']),
    feature: queryText(req.query['feature']), persona: queryText(req.query['persona']), deployment: queryText(req.query['deployment']),
  }), req.query['offset']));
});

knowledgeHealthRouter.get('/blocked-actions', (req, res, next): void => {
  diagnosticResponse(res, next, () => listBlockedActions(getDb(), parseHealthQuery({
    from: queryText(req.query['from']), to: queryText(req.query['to']), environment: queryText(req.query['environment']),
    feature: queryText(req.query['feature']), persona: queryText(req.query['persona']), deployment: queryText(req.query['deployment']),
  })));
});

knowledgeHealthRouter.get('/traces/:traceId/spans', (req, res, next): void => {
  diagnosticResponse(res, next, () => readTraceSpans(getDb(), req.query['sessionId'], req.params['traceId'], req.query['offset']));
});

knowledgeHealthRouter.get('/traces/:traceId/context', (req, res, next): void => {
  diagnosticResponse(res, next, () => readTraceContext(getDb(), req.query['sessionId'], req.params['traceId']));
});

knowledgeHealthRouter.get('/traces/:traceId/evaluations', (req, res, next): void => {
  diagnosticResponse(res, next, () => listTraceEvaluations(getDb(), req.query['sessionId'], req.params['traceId']));
});

knowledgeHealthRouter.post('/traces/:traceId/evaluations', (req, res, next): void => {
  diagnosticResponse(res, next, async () => {
    const body: unknown = req.body;
    if (!body || typeof body !== 'object' || !('method' in body) || !('sessionId' in body)) {
      throw new ValidationError('Supply a diagnostic session and evaluation method.');
    }
    if (body.method === 'model' && (!('confirmModel' in body) || body.confirmModel !== true)) {
      throw new ValidationError('Model review incurs a model call. Confirm this explicitly before running it.');
    }
    return evaluateSavedTrace(getDb(), body.sessionId, req.params['traceId'], body.method);
  });
});

/**
 * GET /api/health/knowledge?from=YYYY-MM-DD&to=YYYY-MM-DD&environment=prod&feature=&persona=&deployment=
 * Read-only aggregates: AI usage, sync runs and index freshness. Contains no prompts, content or error text.
 */
knowledgeHealthRouter.get('/knowledge', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const filters = parseHealthQuery({
        from: queryText(req.query['from']), to: queryText(req.query['to']), environment: queryText(req.query['environment']),
        feature: queryText(req.query['feature']), persona: queryText(req.query['persona']), deployment: queryText(req.query['deployment']),
      });
      const options = {
        semanticConfigured: Boolean(env.FOUNDRY_IQ_SEARCH_ENDPOINT && env.FOUNDRY_IQ_SEARCH_ADMIN_KEY),
        orchestrationEnabled: isKnowledgeOrchestrationEnabled(),
      };
      const body: ApiSuccess<KnowledgeHealth> = { success: true, data: await getKnowledgeHealth(getDb(), filters, new Date(), options) };
      res.json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/** GET /api/health/semantic — semantic-layer capability counts (decisions awaiting acceptance, edges, monitoring state). */
knowledgeHealthRouter.get('/semantic', (_req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const body: ApiSuccess<SemanticStatus> = { success: true, data: await getSemanticStatus(getDb(), readMonitoringConfig(env.SEMANTIC_MONITORING_CONFIG)) };
      res.json(body);
    } catch (err) {
      next(err);
    }
  })();
});
