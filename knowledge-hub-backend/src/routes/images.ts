/**
 * Images routes — Change 003
 *
 * POST /api/images   — upload an image, store in kb-images blob container, respond immediately;
 *                       OCR + GPT-4V vision analysis run afterwards in the background and backfill
 *                       the row (so pasting an image into a note isn't blocked on either call).
 * GET  /api/images   — paginated list of images
 *
 * Vision analysis: Uses Azure OpenAI GPT-4V to understand image content semantically.
 * OCR: Azure AI Vision Read API extracts text as a fallback/supplement.
 * If neither credential is set, visionAnalysis and ocrText are empty strings.
 */

import { Router, type Request, type Response, type NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { BlobSASPermissions, generateBlobSASQueryParameters } from '@azure/storage-blob';
import { getDb } from '../db/db.js';
import { env } from '../config/env.js';
import { HTTP_STATUS, MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE, OCR_MAX_POLLS, OCR_POLL_INTERVAL_MS, IMAGE_SAS_EXPIRY_YEARS, BLOB_UPLOAD_TIMEOUT_MS } from '../config/constants.js';
import { BlobStorageError, ValidationError, NotFoundError } from '../types/index.js';
import { analyzeImageWithVision } from '../services/visionAnalyzer.js';
import type { ApiSuccess, PaginatedList, KnowledgeImage } from '../types/index.js';
import { getAthenaStorage } from '../services/athenaStorage.js';
import { blobIdFromUrl } from '../utils/noteContent.js';

const router = Router();

const KB_IMAGES_CONTAINER = 'kb-images';
const CHAT_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_COPY_IMAGE_BYTES = 25_000_000;

// Read known stored images through the authenticated API, independent of blob CORS/SAS expiry.
router.get('/:id/file', (req, res, next) => {
  void (async (): Promise<void> => {
    const id = req.params['id'];
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ValidationError('Invalid image ID');
    const existing = await getDb().query('SELECT id FROM kb_images WHERE id::text=$1', [id]);
    if (!existing.rows.length) throw new NotFoundError('Image');
    const blob = getAthenaStorage().service.getContainerClient(KB_IMAGES_CONTAINER).getBlockBlobClient(id);
    const properties = await blob.getProperties();
    if ((properties.contentLength ?? 0) > MAX_COPY_IMAGE_BYTES) throw new ValidationError('Image exceeds the 25 MB copy limit');
    const type = properties.contentType ?? '';
    if (!type.startsWith('image/')) throw new ValidationError('Stored file is not an image');
    const bytes = await blob.downloadToBuffer();
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(bytes);
  })().catch(next);
});

// Where a stored image lives, so the chat can place a generated picture in a note.
router.get('/:id', (req, res, next) => {
  void (async (): Promise<void> => {
    const id = req.params['id'];
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ValidationError('Invalid image ID');
    const row = (await getDb().query<{ id: string; blob_url: string; caption: string }>(
      'SELECT id, blob_url, caption FROM kb_images WHERE id::text=$1', [id.toLowerCase()])).rows[0];
    if (!row) throw new NotFoundError('Image');
    const body: ApiSuccess<{ id: string; blobUrl: string; caption: string }> = { success: true, data: { id: row.id, blobUrl: row.blob_url, caption: row.caption } };
    res.status(HTTP_STATUS.OK).json(body);
  })().catch(next);
});

/** Calls Azure AI Vision Read API to extract text from an image buffer. */
async function runOcr(imageBuffer: Buffer): Promise<string> {
  const endpoint = env.AZURE_VISION_ENDPOINT;
  const key = env.AZURE_VISION_KEY;
  if (endpoint === undefined || key === undefined) return '';

  const analyseUrl = `${endpoint}/vision/v3.2/read/analyze`;
  const submitResponse = await fetch(analyseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'Ocp-Apim-Subscription-Key': key,
    },
    body: imageBuffer as unknown as BodyInit,
  });

  if (!submitResponse.ok) {
    throw new BlobStorageError('ocr-submit', `Vision API submit failed: ${submitResponse.status.toString()}`);
  }

  const operationUrl = submitResponse.headers.get('Operation-Location');
  if (operationUrl === null) throw new BlobStorageError('ocr-submit', 'Vision API returned no operation URL');

  // Poll until complete (max 10 attempts, 1s apart)
  for (let i = 0; i < OCR_MAX_POLLS; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, OCR_POLL_INTERVAL_MS));
    const pollResponse = await fetch(operationUrl, {
      headers: { 'Ocp-Apim-Subscription-Key': key },
    });
    const pollBody = (await pollResponse.json()) as {
      status: string;
      analyzeResult?: { readResults: Array<{ lines: Array<{ text: string }> }> };
    };

    if (pollBody.status === 'succeeded') {
      const lines = pollBody.analyzeResult?.readResults.flatMap((r) =>
        r.lines.map((l) => l.text),
      ) ?? [];
      return lines.join('\n');
    }
    if (pollBody.status === 'failed') break;
  }
  return '';
}

// ── POST /api/images ───────────────────────────────────────────────────────────
// Expects raw binary body with Content-Type: image/*

// ── POST /api/images/analyze-chat ──────────────────────────────────────────────
// Synchronously describes an ephemeral chat image. Unlike POST /api/images this
// does not persist the image or return before analysis finishes: Athena must
// receive the visual evidence before it starts answering.
router.post('/analyze-chat', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    const rawBody = req.body instanceof Buffer ? req.body : Buffer.from([]);
    const contentType = String(req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    const question = typeof req.query['question'] === 'string' ? req.query['question'] : '';
    const designReview = req.query['persona'] === 'demo_designer' || req.query['persona'] === 'web_designer';

    if (rawBody.length === 0) {
      throw new ValidationError('image body is empty', { image: 'required' });
    }
    if (!CHAT_IMAGE_TYPES.has(contentType)) {
      throw new ValidationError('chat image must be PNG, JPEG, WebP, or GIF', { image: 'invalid-type' });
    }

    const analysis = await analyzeImageWithVision(rawBody as Buffer<ArrayBufferLike>, contentType, question, { designReview });
    if (analysis.trim() === '') {
      throw new ValidationError('the image could not be analysed', { image: 'analysis-failed' });
    }

    const body: ApiSuccess<{ analysis: string }> = {
      success: true,
      data: { analysis },
    };
    res.status(HTTP_STATUS.OK).json(body);
  })().catch(next);
});

router.post('/', (req: Request, res: Response, next: NextFunction): void => {
  (async (): Promise<void> => {
    const db = getDb();

    // express.raw() puts the buffer directly on req.body
    const rawBody = req.body instanceof Buffer ? req.body : Buffer.from([]);

    if (rawBody.length === 0) {
      throw new ValidationError('image body is empty', { image: 'required' });
    }

    // Parse caption from query string (multipart form handling is minimal here)
    const caption = typeof req.query['caption'] === 'string' ? req.query['caption'] : '';
    const contentType = (req.headers['content-type'] ?? 'application/octet-stream') as string;

    // Generate a UUID for both blob name and DB primary key
    const imageId = randomUUID();
    const blobName = imageId;

    const { service, credential: sharedKeyCredential } = getAthenaStorage();
    console.log('[images] Built blob service client');
    const container = service.getContainerClient(KB_IMAGES_CONTAINER);
    const blockBlob = container.getBlockBlobClient(blobName);
    console.log('[images] Got block blob client, url:', blockBlob.url.split('?')[0]);

    const uploadAbort = AbortSignal.timeout(BLOB_UPLOAD_TIMEOUT_MS);
    await blockBlob.uploadData(rawBody, {
      blobHTTPHeaders: { blobContentType: contentType },
      abortSignal: uploadAbort,
    });
    console.log('[images] Upload complete');

    // Generate a long-lived SAS URL so the image is accessible in the browser
    // without the container being public.
    const expiresOn = new Date();
    expiresOn.setFullYear(expiresOn.getFullYear() + IMAGE_SAS_EXPIRY_YEARS);
    const sasToken = generateBlobSASQueryParameters(
      {
        containerName: KB_IMAGES_CONTAINER,
        blobName,
        permissions: BlobSASPermissions.parse('r'),
        expiresOn,
      },
      sharedKeyCredential,
    ).toString();
    const blobUrl = `${blockBlob.url}?${sasToken}`;

    // Persist immediately with empty vision/OCR fields so the note-taking flow
    // isn't blocked on GPT-4V + OCR (which can take several seconds). Analysis
    // runs in the background afterwards and backfills the row via UPDATE — the
    // AI chat tools read whatever is in the DB at query time, so a short delay
    // between paste and the image being "understood" is fine.
    const result = await db.query<{
      id: string;
      blob_url: string;
      ocr_text: string;
      vision_analysis: string;
      caption: string;
      created_at: string;
      tags: string[];
      linked_items: string[];
    }>(
      `INSERT INTO kb_images (id, blob_url, ocr_text, vision_analysis, caption)
       VALUES ($1, $2, '', '', $3)
       RETURNING id, blob_url, ocr_text, vision_analysis, caption, created_at, tags, linked_items`,
      [imageId, blobUrl, caption],
    );

    const row = result.rows[0];
    if (row === undefined) throw new Error('Insert returned no rows');

    const image: KnowledgeImage = {
      id: row.id,
      blobUrl: row.blob_url,
      ...(row.caption !== '' && { caption: row.caption }),
      createdAt: row.created_at,
      tags: row.tags,
      linkedItems: row.linked_items,
    };

    const body: ApiSuccess<{ id: string; blobUrl: string }> = {
      success: true,
      data: {
        id: image.id,
        blobUrl: image.blobUrl,
      },
    };
    res.status(HTTP_STATUS.CREATED).json(body);

    // Fire-and-forget: run vision analysis (GPT-4V) and OCR in parallel, then
    // backfill the row. Errors are logged only — the upload already succeeded.
    void (async (): Promise<void> => {
      try {
        const [visionAnalysis, ocrText] = await Promise.all([
          analyzeImageWithVision(rawBody as Buffer<ArrayBufferLike>, contentType).catch((err) => {
            console.error('[images] Vision analysis failed, continuing with OCR only:', err);
            return '';
          }),
          runOcr(rawBody as Buffer<ArrayBufferLike>),
        ]);

        console.log('[images] Vision analysis:', visionAnalysis.slice(0, 100), '...');
        console.log('[images] OCR text:', ocrText.slice(0, 100), '...');

        await db.query(
          `UPDATE kb_images SET ocr_text = $1, vision_analysis = $2 WHERE id = $3`,
          [ocrText, visionAnalysis, imageId],
        );
      } catch (err) {
        console.error('[images] Background vision/OCR analysis failed:', err);
      }
    })();
  })().catch((err: unknown) => {
    console.error('[images] POST handler error:', err);
    next(err);
  });
});

// ── POST /api/images/lookup ─────────────────────────────────────────────────────
// Given the blob URLs embedded in a note/canvas (as returned by POST /api/images),
// return each image's stored vision analysis / OCR text so the AI chat can be
// primed with what's actually in the picture, not just its filename/URL.
// Note: `/api/images` is mounted behind `express.raw({ type: '*/*' })` (see
// app.ts), so even this JSON endpoint arrives as a raw Buffer — parse it by hand.

router.post('/lookup', (req: Request, res: Response, next: NextFunction): void => {
  (async (): Promise<void> => {
    const db = getDb();

    const rawBody = req.body instanceof Buffer ? req.body : Buffer.from([]);
    let parsed: unknown;
    try {
      parsed = rawBody.length > 0 ? JSON.parse(rawBody.toString('utf-8')) : {};
    } catch {
      throw new ValidationError('invalid JSON body', { body: 'must be valid JSON' });
    }

    const blobUrls = (parsed as { blobUrls?: unknown }).blobUrls;
    if (!Array.isArray(blobUrls) || blobUrls.some((u) => typeof u !== 'string')) {
      throw new ValidationError('blobUrls must be an array of strings', { blobUrls: 'required' });
    }

    // The blob name (== kb_images.id) is the last path segment before the SAS
    // query string. Inline data: images have no stored analysis and must not
    // reach the uuid query, or one of them fails the whole lookup.
    const requestedIds = (blobUrls as string[]).map(blobIdFromUrl);
    const ids = [...new Set(requestedIds.filter((id) => id !== ''))];

    if (ids.length === 0) {
      res.status(HTTP_STATUS.OK).json({ success: true, data: { items: [] } });
      return;
    }

    const result = await db.query<{
      id: string;
      ocr_text: string;
      vision_analysis: string;
      caption: string;
    }>(
      `SELECT id, ocr_text, vision_analysis, caption FROM kb_images WHERE id = ANY($1)`,
      [ids],
    );

    const byId = new Map(result.rows.map((row) => [row.id.toLowerCase(), row]));
    // One item per requested URL, in document order, so position matches the note.
    const items = requestedIds.flatMap((id, index) => {
      const row = byId.get(id);
      return row === undefined ? [] : [{ row, position: index + 1 }];
    }).map(({ row, position }) => ({
      id: row.id,
      position,
      ...(row.ocr_text !== '' && { ocrText: row.ocr_text }),
      ...(row.vision_analysis !== '' && { visionAnalysis: row.vision_analysis }),
      ...(row.caption !== '' && { caption: row.caption }),
    }));

    const body: ApiSuccess<{ items: typeof items }> = { success: true, data: { items } };
    res.status(HTTP_STATUS.OK).json(body);
  })().catch((err: unknown) => {
    console.error('[images] POST /lookup handler error:', err);
    next(err);
  });
});

// ── GET /api/images ────────────────────────────────────────────────────────────

router.get('/', (req: Request, res: Response, next: NextFunction): void => {
  (async (): Promise<void> => {
    const db = getDb();
    const page = Math.max(1, parseInt(String(req.query['page'] ?? '1'), 10));
    const pageSize = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, parseInt(String(req.query['pageSize'] ?? String(DEFAULT_PAGE_SIZE)), 10)),
    );
    const offset = (page - 1) * pageSize;

    const [rowsResult, countResult] = await Promise.all([
      db.query<{
        id: string;
        blob_url: string;
        ocr_text: string;
        vision_analysis: string;
        caption: string;
        created_at: string;
        tags: string[];
        linked_items: string[];
      }>(
        `SELECT id, blob_url, ocr_text, vision_analysis, caption, created_at, tags, linked_items
         FROM kb_images
         ORDER BY created_at DESC
         LIMIT $1 OFFSET $2`,
        [pageSize, offset],
      ),
      db.query<{ count: string }>(`SELECT COUNT(*) AS count FROM kb_images`),
    ]);

    const total = parseInt(countResult.rows[0]?.count ?? '0', 10);
    const images: KnowledgeImage[] = rowsResult.rows.map((row) => ({
      id: row.id,
      blobUrl: row.blob_url,
      ...(row.ocr_text !== '' && { ocrText: row.ocr_text }),
      ...(row.vision_analysis !== '' && { visionAnalysis: row.vision_analysis }),
      ...(row.caption !== '' && { caption: row.caption }),
      createdAt: row.created_at,
      tags: row.tags,
      linkedItems: row.linked_items,
    }));

    const body: ApiSuccess<PaginatedList<KnowledgeImage>> = {
      success: true,
      data: { items: images, total, page, pageSize, hasMore: offset + images.length < total },
    };
    res.status(HTTP_STATUS.OK).json(body);
  })().catch((err: unknown) => {
    console.error('[images] GET handler error:', err);
    next(err);
  });
});

export { router as imagesRouter };
