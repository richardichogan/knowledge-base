/**
 * routes/connectionRoutes.ts
 * Read-only API for the graph connections layer.
 *
 * GET /api/connections?ref_id=&ref_type=
 *   Returns all edges for a given content item, grouped by edge_type.
 *   Each edge includes the connected node's title and ref_type.
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { HTTP_STATUS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import { findNodeById, findNodeByRef, listConnections, type ConnectionsResponse } from '../services/connectionGraph.js';

export type { ConnectionEdge, ConnectionsResponse } from '../services/connectionGraph.js';

export const connectionRouter = Router();

// ── GET /api/connections ──────────────────────────────────────────────────────

connectionRouter.get('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { ref_id, ref_type } = req.query as { ref_id?: string; ref_type?: string };
      if (!ref_id || !ref_type) throw new ValidationError('ref_id and ref_type are required');

      const grouped = await listConnections(getDb(), ref_id, ref_type);
      const out: ApiSuccess<ConnectionsResponse> = { success: true, data: grouped };
      res.status(HTTP_STATUS.OK).json(out);
    } catch (err) { next(err); }
  })();
});

// ── GET /api/connections/node-by-ref?ref_id=&ref_type= ───────────────────────
// Resolves a node by its ref_id + ref_type pair. Used by the canvas send-to-canvas handler.

connectionRouter.get('/node-by-ref', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { ref_id, ref_type } = req.query as { ref_id?: string; ref_type?: string };
      if (!ref_id || !ref_type) {
        res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, error: { code: 'INVALID_PARAMS', message: 'ref_id and ref_type required' } });
        return;
      }
      const node = await findNodeByRef(getDb(), ref_id, ref_type);
      if (node === null) {
        res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, error: { code: 'NOT_FOUND', message: 'Node not found' } });
        return;
      }
      const out: ApiSuccess<{ id: string; refId: string; refType: string; title: string; tags: string[] }> = {
        success: true,
        data: node,
      };
      res.status(HTTP_STATUS.OK).json(out);
    } catch (err) { next(err); }
  })();
});

// ── GET /api/connections/node/:id ─────────────────────────────────────────────
// Resolves a single node by its UUID.

connectionRouter.get('/node/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { id } = req.params as { id: string };
      const node = await findNodeById(getDb(), id);
      if (node === null) {
        res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, error: { code: 'NOT_FOUND', message: `Node ${id} not found` } });
        return;
      }
      const out: ApiSuccess<{ id: string; refId: string; refType: string; title: string; tags: string[] }> = {
        success: true,
        data: node,
      };
      res.status(HTTP_STATUS.OK).json(out);
    } catch (err) { next(err); }
  })();
});
