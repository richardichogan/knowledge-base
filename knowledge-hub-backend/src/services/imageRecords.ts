/**
 * services/imageRecords.ts — kb_images rows for uploaded images and their background vision/OCR analysis.
 */
import type { Pool } from 'pg';
import { NotFoundError } from '../types/index.js';
import type { KnowledgeImage, PaginatedList } from '../types/index.js';

interface ImageRow {
  id: string;
  blob_url: string;
  ocr_text: string;
  vision_analysis: string;
  caption: string;
  created_at: string;
  tags: string[];
  linked_items: string[];
}

export interface ImageLocation { id: string; blobUrl: string; caption: string }

export interface ImageAnalysis {
  id: string;
  position: number;
  ocrText?: string;
  visionAnalysis?: string;
  caption?: string;
}

/** Confirms the image is a known stored image before its blob is read. */
export async function requireStoredImage(db: Pool, id: string): Promise<void> {
  const existing = await db.query('SELECT id FROM kb_images WHERE id::text=$1', [id]);
  if (!existing.rows.length) throw new NotFoundError('Image');
}

export async function readImageLocation(db: Pool, id: string): Promise<ImageLocation> {
  const row = (await db.query<{ id: string; blob_url: string; caption: string }>(
    'SELECT id, blob_url, caption FROM kb_images WHERE id::text=$1', [id.toLowerCase()])).rows[0];
  if (!row) throw new NotFoundError('Image');
  return { id: row.id, blobUrl: row.blob_url, caption: row.caption };
}

/** Records an uploaded image with empty vision/OCR fields for the background analysis to backfill. */
export async function insertImageRecord(db: Pool, imageId: string, blobUrl: string, caption: string): Promise<KnowledgeImage> {
  const result = await db.query<ImageRow>(
    `INSERT INTO kb_images (id, blob_url, ocr_text, vision_analysis, caption)
       VALUES ($1, $2, '', '', $3)
       RETURNING id, blob_url, ocr_text, vision_analysis, caption, created_at, tags, linked_items`,
    [imageId, blobUrl, caption],
  );

  const row = result.rows[0];
  if (row === undefined) throw new Error('Insert returned no rows');

  return {
    id: row.id,
    blobUrl: row.blob_url,
    ...(row.caption !== '' && { caption: row.caption }),
    createdAt: row.created_at,
    tags: row.tags,
    linkedItems: row.linked_items,
  };
}

export async function saveImageAnalysis(db: Pool, imageId: string, ocrText: string, visionAnalysis: string): Promise<void> {
  await db.query(
    `UPDATE kb_images SET ocr_text = $1, vision_analysis = $2 WHERE id = $3`,
    [ocrText, visionAnalysis, imageId],
  );
}

/**
 * Stored analysis for each requested image id (blank ids are inline images with none),
 * one item per request in document order so position matches the note.
 */
export async function lookupImageAnalysis(db: Pool, requestedIds: string[]): Promise<ImageAnalysis[]> {
  const ids = [...new Set(requestedIds.filter((id) => id !== ''))];
  if (ids.length === 0) return [];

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
  return requestedIds.flatMap((id, index) => {
    const row = byId.get(id);
    return row === undefined ? [] : [{ row, position: index + 1 }];
  }).map(({ row, position }) => ({
    id: row.id,
    position,
    ...(row.ocr_text !== '' && { ocrText: row.ocr_text }),
    ...(row.vision_analysis !== '' && { visionAnalysis: row.vision_analysis }),
    ...(row.caption !== '' && { caption: row.caption }),
  }));
}

export async function listImages(db: Pool, page: number, pageSize: number): Promise<PaginatedList<KnowledgeImage>> {
  const offset = (page - 1) * pageSize;

  const [rowsResult, countResult] = await Promise.all([
    db.query<ImageRow>(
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

  return { items: images, total, page, pageSize, hasMore: offset + images.length < total };
}
