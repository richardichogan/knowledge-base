/**
 * routes/canvasRoutes.ts
 * REST endpoints for mind maps (the Think "Canvas" view).
 *
 * GET    /api/canvases[?noteId=]                   list maps (optionally those linked to a note)
 * POST   /api/canvases                             create { title?, rootLabel?, noteId?, project?, canvasType? }
 * GET    /api/canvases/:id                         full map (ideas, cross-links, linked notes)
 * PATCH  /api/canvases/:id                         update title / description / project / viewport
 * DELETE /api/canvases/:id                         move map to recycle bin
 * GET    /api/canvases/recycle-bin                 list recycled canvases
 * POST   /api/canvases/:id/restore                 restore a recycled canvas
 * DELETE /api/canvases/:id/permanent               permanently delete a recycled canvas
 * POST   /api/canvases/:id/ops                     apply changes { ops: MapOp[] } → full map
 * POST   /api/canvases/:id/notes                   link a note { noteId }
 * DELETE /api/canvases/:id/notes/:noteId           unlink a note
 * GET    /api/canvases/:id/suggestions[?nodeId=&label=&body=&contextLabels=]  related content for an idea
 * GET    /api/canvases/:id/nodes/:nodeId/content   the full content behind a card (Preview)
 * POST   /api/canvases/:id/nodes/:nodeId/to-note   card + its connections → new note, or { noteId } to add to a note
 * GET    /api/canvases/:id/markdown                the map as a Markdown outline
 *
 * Diagram canvases (canvasType 'diagram'):
 * GET    /api/canvases/:id/diagram                 → DiagramSnapshot { revision, document }
 * PUT    /api/canvases/:id/diagram                 { revision, document } → DiagramSnapshot (409 DIAGRAM_REVISION_CONFLICT if stale)
 * POST   /api/canvases/:id/assets?name=            raw PNG / SVG body → { id, name, contentType }
 * GET    /api/canvases/:id/assets/:assetId         the raw asset bytes
 * POST   /api/canvases/:id/elements/:elementId/notes          link a note to a shape / connector / footnote { noteId }
 * DELETE /api/canvases/:id/elements/:elementId/notes/:noteId  unlink it
 * GET    /api/canvases/:id/versions                named versions (newest first)
 * POST   /api/canvases/:id/versions                { name } → save the current document as a named version
 * GET    /api/canvases/:id/versions/:versionId     → version with its document
 * DELETE /api/canvases/:id/versions/:versionId     delete a named version
 *
 * ops / suggestions / nodes/:nodeId/content / to-note / markdown are brainstorm
 * only and answer 409 CANVAS_TYPE_MISMATCH for a diagram (and vice versa).
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { HTTP_STATUS } from '../config/constants.js';
import { getDb } from '../db/db.js';
import { ValidationError, NotFoundError } from '../types/errors.js';
import { CANVAS_TYPES, type CanvasType } from '../types/diagram.js';
import {
  getDiagram, saveDiagram, uploadAsset, getAsset, requireCanvasType,
  listVersions, createVersion, getVersion, deleteVersion,
  listDrilldowns, openDrilldown,
} from '../services/diagramService.js';
import {
  createCanvas, listCanvases, listDeletedCanvases, getCanvas, updateCanvas, deleteCanvas, restoreCanvas, permanentlyDeleteCanvas,
  applyOps, assertBrainstorm, linkNote, unlinkNote, linkElementNote, unlinkElementNote, cardSummaryBlocks, mapMarkdown, MapOpError,
  parseBrainstormSettings, type MapOp, type CreateMapInput,
} from '../services/canvasService.js';
import { suggestionsFor } from '../services/mapSuggestions.js';
import { loadCardText } from '../services/canvasContent.js';
import { createNoteRecord, appendBlocksToNoteRecord } from '../services/noteRecords.js';

export const canvasRouter = Router();

const MAX_OPS_PER_REQUEST = 200;

function param(req: Request, name: string): string {
  return req.params[name] as string;
}

async function requireMap(id: string): Promise<NonNullable<Awaited<ReturnType<typeof getCanvas>>>> {
  const map = await getCanvas(id);
  if (map === null) throw new NotFoundError('Canvas not found');
  return map;
}

/** requireMap, refusing diagram canvases (their nodes/edges aren't brainstorm cards). */
async function requireBrainstorm(id: string): Promise<NonNullable<Awaited<ReturnType<typeof getCanvas>>>> {
  const map = await requireMap(id);
  assertBrainstorm(map);
  return map;
}

canvasRouter.get('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const noteId = typeof req.query['noteId'] === 'string' && req.query['noteId'] !== '' ? req.query['noteId'] : undefined;
      res.json({ success: true, data: await listCanvases(noteId) });
    } catch (err) { next(err); }
  })();
});

canvasRouter.get('/recycle-bin', (_req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try { res.json({ success: true, data: await listDeletedCanvases() }); }
    catch (err) { next(err); }
  })();
});

canvasRouter.post('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const b = req.body as CreateMapInput;
      if (b.canvasType !== undefined && !(CANVAS_TYPES as readonly unknown[]).includes(b.canvasType)) {
        throw new ValidationError(`canvasType must be one of ${CANVAS_TYPES.join(', ')}`, { canvasType: 'invalid' });
      }
      const canvasType: CanvasType = b.canvasType ?? 'brainstorm';
      const input: CreateMapInput = {
        canvasType,
        ...(typeof b.title === 'string' && b.title.trim() !== '' && { title: b.title.trim() }),
        ...(typeof b.rootLabel === 'string' && b.rootLabel.trim() !== '' && { rootLabel: b.rootLabel.trim() }),
        ...(typeof b.noteId === 'string' && b.noteId !== '' && { noteId: b.noteId }),
        ...(typeof b.project === 'string' && b.project !== '' && { project: b.project }),
      };
      res.status(HTTP_STATUS.CREATED).json({ success: true, data: await createCanvas(input) });
    } catch (err) { next(err); }
  })();
});

// Import a draw.io or Visio file (raw body; ?name=file.drawio&project=…) as new diagrams, one per page.
canvasRouter.post('/import', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      if (!Buffer.isBuffer(req.body)) throw new ValidationError('Send the diagram file as the request body.', { file: 'missing' });
      const name = typeof req.query['name'] === 'string' ? req.query['name'] : '';
      const project = typeof req.query['project'] === 'string' && req.query['project'] !== '' ? req.query['project'] : null;
      const { importDiagramFile } = await import('../services/diagramImportService.js');
      res.status(HTTP_STATUS.CREATED).json({ success: true, data: await importDiagramFile(req.body, name, project) });
    } catch (err) { next(err); }
  })();
});

canvasRouter.get('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try { res.json({ success: true, data: await requireMap(param(req, 'id')) }); }
    catch (err) { next(err); }
  })();
});

canvasRouter.patch('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const body = req.body as { title?: string; description?: string; project?: string | null; usedInProjectIds?: string[]; tagIds?: string[]; viewport?: object; brainstormSettings?: unknown; expectedMetadata?: unknown };
      if (body.brainstormSettings !== undefined) await requireBrainstorm(param(req, 'id'));
      const { brainstormSettings, ...metadata } = body;
      const patch = { ...metadata, ...(brainstormSettings !== undefined && { brainstormSettings: parseBrainstormSettings(brainstormSettings) }) };
      const updated = await updateCanvas(param(req, 'id'), patch);
      if (!updated) throw new NotFoundError('Canvas not found');
      res.json({ success: true, data: updated });
    } catch (err) { next(err); }
  })();
});

canvasRouter.delete('/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try { await deleteCanvas(param(req, 'id')); res.status(HTTP_STATUS.NO_CONTENT).send(); }
    catch (err) { next(err); }
  })();
});

canvasRouter.post('/:id/restore', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const restored = await restoreCanvas(param(req, 'id'));
      if (restored === null) throw new NotFoundError('Recycled canvas not found');
      res.json({ success: true, data: restored });
    } catch (err) { next(err); }
  })();
});

canvasRouter.delete('/:id/permanent', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      if (!await permanentlyDeleteCanvas(param(req, 'id'))) throw new NotFoundError('Recycled canvas not found');
      res.status(HTTP_STATUS.NO_CONTENT).send();
    } catch (err) { next(err); }
  })();
});

canvasRouter.post('/:id/ops', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { ops, expectedUpdatedAt } = req.body as { ops?: MapOp[]; expectedUpdatedAt?: string };
      if (!Array.isArray(ops) || ops.length === 0 || ops.length > MAX_OPS_PER_REQUEST) {
        throw new ValidationError(`Provide between 1 and ${MAX_OPS_PER_REQUEST} changes in one edit.`, { ops: 'invalid size' });
      }
      await requireBrainstorm(param(req, 'id'));
      res.json({ success: true, data: await applyOps(param(req, 'id'), ops, expectedUpdatedAt) });
    } catch (err) {
      next(err instanceof MapOpError ? new ValidationError(err.message, { ops: err.message }) : err);
    }
  })();
});

canvasRouter.post('/:id/notes', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { noteId } = req.body as { noteId?: string };
      if (typeof noteId !== 'string' || noteId === '') throw new ValidationError('noteId required', { noteId: 'required' });
      await requireMap(param(req, 'id'));
      await linkNote(param(req, 'id'), noteId);
      res.json({ success: true, data: await requireMap(param(req, 'id')) });
    } catch (err) { next(err); }
  })();
});

canvasRouter.delete('/:id/notes/:noteId', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      await unlinkNote(param(req, 'id'), param(req, 'noteId'));
      res.json({ success: true, data: await requireMap(param(req, 'id')) });
    } catch (err) { next(err); }
  })();
});

canvasRouter.get('/:id/suggestions', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const map = await requireBrainstorm(param(req, 'id'));
      const q = (k: string): string | undefined => (typeof req.query[k] === 'string' ? req.query[k] : undefined);
      const label = q('label');
      const body = q('body');
      const contextLabels = q('contextLabels');
      res.json({ success: true, data: await suggestionsFor(map, q('nodeId'), {
        ...(label !== undefined && { label }), ...(body !== undefined && { body }), ...(contextLabels !== undefined && { contextLabels }),
      }) });
    } catch (err) { next(err); }
  })();
});

canvasRouter.get('/:id/nodes/:nodeId/content', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const map = await requireBrainstorm(param(req, 'id'));
      const node = map.nodes.find((n) => n.id === param(req, 'nodeId'));
      if (node === undefined) throw new NotFoundError('Card not found');
      res.json({ success: true, data: await loadCardText(getDb(), node) });
    } catch (err) { next(err); }
  })();
});

canvasRouter.post('/:id/nodes/:nodeId/to-note', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const map = await requireBrainstorm(param(req, 'id'));
      const { noteId } = req.body as { noteId?: string };
      const db = getDb();
      if (typeof noteId === 'string' && noteId !== '') {
        const { blocks } = cardSummaryBlocks(map, param(req, 'nodeId'), true);
        await appendBlocksToNoteRecord(db, noteId, blocks);
        res.json({ success: true, data: { noteId, created: false } });
        return;
      }
      const { title, blocks } = cardSummaryBlocks(map, param(req, 'nodeId'), false);
      const note = await createNoteRecord(db, {
        content: JSON.stringify({ title, contentType: 'note', contentJson: JSON.stringify(blocks) }),
        ...(map.project !== null && { projectId: map.project }),
      });
      await linkNote(map.id, note.id);
      res.status(HTTP_STATUS.CREATED).json({ success: true, data: { noteId: note.id, created: true } });
    } catch (err) {
      next(err instanceof MapOpError ? new ValidationError(err.message, {}) : err);
    }
  })();
});

canvasRouter.get('/:id/markdown', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const map = await requireBrainstorm(param(req, 'id'));
      res.json({ success: true, data: { markdown: mapMarkdown(map) } });
    } catch (err) { next(err); }
  })();
});

// ─── Diagram canvases ─────────────────────────────────────────────────────────

canvasRouter.get('/:id/drilldowns', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try { res.json({ success: true, data: await listDrilldowns(param(req, 'id')) }); }
    catch (err) { next(err); }
  })();
});

canvasRouter.post('/:id/elements/:elementId/drilldown', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try { res.json({ success: true, data: await openDrilldown(param(req, 'id'), param(req, 'elementId'), req.body) }); }
    catch (err) { next(err); }
  })();
});

canvasRouter.get('/:id/diagram', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try { res.json({ success: true, data: await getDiagram(param(req, 'id')) }); }
    catch (err) { next(err); }
  })();
});

canvasRouter.put('/:id/diagram', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try { res.json({ success: true, data: await saveDiagram(param(req, 'id'), req.body) }); }
    catch (err) { next(err); }
  })();
});

// Re-applies changes Athena proposed for the open diagram, for the editor to commit (nothing is saved here).
canvasRouter.post('/:id/diagram/changes', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { previewDiagramChanges } = await import('../ai/diagramProposals.js');
      res.json({ success: true, data: await previewDiagramChanges(param(req, 'id'), req.body) });
    } catch (err) { next(err); }
  })();
});

// Tidies the page the editor sends ({ document, nodeIds?, look?, restyle? }) and returns it for the editor to commit; nothing is saved.
canvasRouter.post('/:id/diagram/tidy', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { isDiagramLook, tidyDiagram } = await import('../services/diagramTidy.js');
      const { validateDiagramDocument } = await import('../services/diagramValidation.js');
      await requireCanvasType(param(req, 'id'), 'diagram');
      const b = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
      const raw = (typeof b['document'] === 'object' && b['document'] !== null ? b['document'] : {}) as { nodes?: Array<{ assetId?: unknown }> };
      const assets = new Set((raw.nodes ?? []).flatMap(n => (typeof n.assetId === 'string' ? [n.assetId] : [])));
      const document = validateDiagramDocument(b['document'], assets);
      const nodeIds = Array.isArray(b['nodeIds']) ? b['nodeIds'].filter((id): id is string => typeof id === 'string') : undefined;
      if (b['look'] !== undefined && !isDiagramLook(b['look'])) throw new ValidationError('look must be process, agentic or architecture', { look: 'invalid' });
      const look = isDiagramLook(b['look']) ? b['look'] : undefined;
      res.json({ success: true, data: { document: tidyDiagram(document, { nodeIds, look, restyle: b['restyle'] === true }) } });
    } catch (err) { next(err); }
  })();
});

canvasRouter.post('/:id/assets', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { asset, created } = await uploadAsset(param(req, 'id'), req.body, req.get('content-type'), req.query['name']);
      res.status(created ? HTTP_STATUS.CREATED : HTTP_STATUS.OK).json({ success: true, data: asset });
    } catch (err) { next(err); }
  })();
});

canvasRouter.get('/:id/assets/:assetId', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const asset = await getAsset(param(req, 'id'), param(req, 'assetId'));
      const etag = `"${asset.sha256}"`;
      res.setHeader('Content-Type', asset.contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // An SVG opened directly must not run anything or fetch anything.
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(asset.name)}`);
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      res.setHeader('ETag', etag);
      if (req.get('if-none-match') === etag) { res.status(304).end(); return; }
      res.setHeader('Content-Length', String(asset.data.length));
      res.status(HTTP_STATUS.OK).end(asset.data);
    } catch (err) { next(err); }
  })();
});

canvasRouter.post('/:id/elements/:elementId/notes', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { noteId } = req.body as { noteId?: string };
      if (typeof noteId !== 'string' || noteId === '') throw new ValidationError('noteId required', { noteId: 'required' });
      await requireCanvasType(param(req, 'id'), 'diagram');
      await linkElementNote(param(req, 'id'), param(req, 'elementId'), noteId);
      res.json({ success: true, data: await requireMap(param(req, 'id')) });
    } catch (err) { next(err); }
  })();
});

canvasRouter.delete('/:id/elements/:elementId/notes/:noteId', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      await requireCanvasType(param(req, 'id'), 'diagram');
      await unlinkElementNote(param(req, 'id'), param(req, 'elementId'), param(req, 'noteId'));
      res.json({ success: true, data: await requireMap(param(req, 'id')) });
    } catch (err) { next(err); }
  })();
});

canvasRouter.get('/:id/versions', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try { res.json({ success: true, data: await listVersions(param(req, 'id')) }); }
    catch (err) { next(err); }
  })();
});

canvasRouter.post('/:id/versions', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try { res.status(HTTP_STATUS.CREATED).json({ success: true, data: await createVersion(param(req, 'id'), req.body) }); }
    catch (err) { next(err); }
  })();
});

canvasRouter.get('/:id/versions/:versionId', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try { res.json({ success: true, data: await getVersion(param(req, 'id'), param(req, 'versionId')) }); }
    catch (err) { next(err); }
  })();
});

canvasRouter.delete('/:id/versions/:versionId', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try { await deleteVersion(param(req, 'id'), param(req, 'versionId')); res.status(HTTP_STATUS.NO_CONTENT).send(); }
    catch (err) { next(err); }
  })();
});
