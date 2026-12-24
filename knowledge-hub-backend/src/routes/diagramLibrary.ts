import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/db.js';
import {
  deleteLibraryItem, instantiateLibraryItem, listLibraryItems, saveLibraryItem, updateLibraryItem, type LibraryKind,
} from '../services/diagramLibrary.js';
import { ValidationError } from '../types/errors.js';

/**
 * GET    /api/diagram-library?kind=shape|template    saved shapes and templates (with documents), plus exemplar templates
 * POST   /api/diagram-library                        { kind, name, description?, canvasId, document } saves an item
 * PATCH  /api/diagram-library/:id                    { name?, description? }
 * DELETE /api/diagram-library/:id
 * POST   /api/diagram-library/instantiate            { item, canvasId } content to add, images copied into the diagram
 */
export const diagramLibraryRouter = Router();
function handler(run: (req: Request) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('Cache-Control', 'no-store');
    void run(req).then(data => { res.json({ success: true, data }); }).catch(next);
  };
}
const kindParam = (v: unknown): LibraryKind | undefined => {
  if (v === undefined) return undefined;
  if (v === 'shape' || v === 'template') return v;
  throw new ValidationError('kind must be shape or template', { kind: 'invalid' });
};
const param = (req: Request, name: string): string => String(req.params[name] ?? '');

diagramLibraryRouter.get('/', handler(req => listLibraryItems({ kind: kindParam(req.query['kind']) }, getDb())));
diagramLibraryRouter.post('/', handler(req => saveLibraryItem(req.body, getDb())));
diagramLibraryRouter.post('/instantiate', handler(req => {
  const b = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
  if (typeof b['item'] !== 'string' || typeof b['canvasId'] !== 'string') throw new ValidationError('Body must be { item, canvasId }', { body: 'invalid' });
  return instantiateLibraryItem(b['canvasId'], b['item'], getDb());
}));
diagramLibraryRouter.patch('/:id', handler(req => updateLibraryItem(param(req, 'id'), req.body, getDb())));
diagramLibraryRouter.delete('/:id', handler(async req => { await deleteLibraryItem(param(req, 'id'), getDb()); return { deleted: true }; }));
