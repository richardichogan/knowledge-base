/**
 * routes/noteDocuments.ts
 * Documents attached to a Think note (links to Library records).
 *
 * GET    /api/notes/:noteId/documents                  — attached documents
 * POST   /api/notes/:noteId/documents                  — attach a Library document { contentItemId }
 * POST   /api/notes/:noteId/documents/upload           — upload a file to the Library and attach it (multipart "file")
 * DELETE /api/notes/:noteId/documents/:contentItemId   — detach (the document stays in the Library)
 */

import { Router, type Request, type Response, type NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { HTTP_STATUS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import type { UploadedFile } from '../services/documentUpload.js';
import {
  attachNoteDocument, detachNoteDocument, listNoteDocuments, uploadNoteDocument, type NoteDocument,
} from '../services/noteDocuments.js';

const router = Router({ mergeParams: true });

router.get('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { noteId } = req.params as { noteId: string };
      const body: ApiSuccess<NoteDocument[]> = { success: true, data: await listNoteDocuments(getDb(), noteId) };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

router.post('/', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { noteId } = req.params as { noteId: string };
      const contentItemId: unknown = (req.body as { contentItemId?: unknown } | undefined)?.contentItemId;
      const body: ApiSuccess<NoteDocument[]> = { success: true, data: await attachNoteDocument(getDb(), noteId, contentItemId) };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

router.post('/upload', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { noteId } = req.params as { noteId: string };
      const file = (req as Request & { file?: UploadedFile }).file;
      if (!file || !file.buffer) throw new ValidationError('No file provided');
      const saved = await uploadNoteDocument(getDb(), noteId, file);
      const body: ApiSuccess<{ contentItemId: string; documents: NoteDocument[] }> = { success: true, data: saved };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

router.delete('/:contentItemId', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { noteId, contentItemId } = req.params as { noteId: string; contentItemId: string };
      const result = await detachNoteDocument(getDb(), noteId, contentItemId);
      const body: ApiSuccess<{ removed: boolean; documents: NoteDocument[] }> = { success: true, data: result };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

export { router as noteDocumentsRouter };
