/**
 * Stores an uploaded document as a Library record: extracts its full text,
 * saves the original file to the kb-documents blob container and persists a
 * `user-upload` content_items row, then best-effort indexes it for search.
 * Shared by the Library upload and the note attachment upload so both create
 * the same kind of record.
 */

import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { BlobSASPermissions, generateBlobSASQueryParameters } from '@azure/storage-blob';
import { IMAGE_SAS_EXPIRY_YEARS, BLOB_UPLOAD_TIMEOUT_MS, HTTP_STATUS } from '../config/constants.js';
import { KnowledgeHubError, ValidationError } from '../types/errors.js';
import { extractDocumentText } from '../integrations/github/documentExtractor.js';
import { upsertContentItem } from '../db/queries.js';
import { indexContentItem } from '../ai/foundryIqIndexer.js';
import { getAthenaStorage } from './athenaStorage.js';
import { localSourceId, type LocalUploadFields } from './localDocuments.js';

/** Blob container for uploaded user documents (docx/xlsx/pptx/pdf/md). */
export const KB_DOCUMENTS_CONTAINER = 'kb-documents';
export const UPLOAD_ALLOWED_EXTS = ['pdf', 'docx', 'pptx', 'xlsx', 'csv', 'md', 'markdown', 'txt', 'drawio', 'vsdx'];
export const UPLOAD_SUMMARY_CHARS = 500;

export class UnsupportedDocumentTypeError extends KnowledgeHubError {
  public constructor(ext: string) {
    super(`Unsupported file type: .${ext}. Supported: PDF, DOCX, PPTX, XLSX, CSV, MD, TXT`, HTTP_STATUS.BAD_REQUEST, 'UNSUPPORTED_DOCUMENT_TYPE');
    this.name = 'UnsupportedDocumentTypeError';
  }
}

export interface UploadedFile { buffer: Buffer; originalname: string; mimetype?: string }

export interface StoreDocumentInput {
  file: UploadedFile;
  projectId: unknown;
  projectName?: unknown;
  title?: string;
  local?: LocalUploadFields | null;
}

export interface StoredDocument {
  contentItemId: string;
  filename: string;
  ext: string;
  blobName: string;
  blobUrl: string;
  /** The full extracted text, exactly as stored. */
  text: string;
  project: { id: string; name: string };
}

export function documentExtension(filename: string): string {
  return filename.toLowerCase().split('.').pop() || '';
}

export async function resolveProject(db: Pool, projectId: unknown, fallbackName: unknown): Promise<{ id: string; name: string }> {
  const id = typeof projectId === 'string' && projectId.trim() !== '' ? projectId.trim() : 'personal';
  const result = await db.query<{ id: string; name: string }>(`SELECT id, name FROM projects WHERE id = $1`, [id]);
  const row = result.rows[0];
  if (row !== undefined) return row;
  if (typeof fallbackName === 'string' && fallbackName.trim() !== '') return { id, name: fallbackName.trim() };
  if (id === 'personal') return { id: 'personal', name: 'Personal' };
  return { id, name: id };
}

/** Read-only link to a stored upload's original file. */
export function documentBlobUrl(blobName: string): string {
  const { service, credential } = getAthenaStorage();
  const blob = service.getContainerClient(KB_DOCUMENTS_CONTAINER).getBlockBlobClient(blobName);
  const expiresOn = new Date();
  expiresOn.setFullYear(expiresOn.getFullYear() + IMAGE_SAS_EXPIRY_YEARS);
  const sas = generateBlobSASQueryParameters(
    { containerName: KB_DOCUMENTS_CONTAINER, blobName, permissions: BlobSASPermissions.parse('r'), expiresOn }, credential).toString();
  return `${blob.url}?${sas}`;
}

export async function storeUploadedDocument(db: Pool, input: StoreDocumentInput): Promise<StoredDocument> {
  const { file } = input;
  const filename = file.originalname || 'document';
  const ext = documentExtension(filename);
  if (!UPLOAD_ALLOWED_EXTS.includes(ext)) throw new UnsupportedDocumentTypeError(ext);

  const extraction = await extractDocumentText(file.buffer, filename);
  if (!extraction.text.trim()) throw new ValidationError(extraction.error || `Could not extract any text from "${filename}".`);
  const text = extraction.text;
  const project = await resolveProject(db, input.projectId, input.projectName);

  const { service } = getAthenaStorage();
  const container = service.getContainerClient(KB_DOCUMENTS_CONTAINER);
  await container.createIfNotExists();
  const blobId = randomUUID();
  const blobName = `${blobId}-${filename.replace(/[^a-z0-9.-]/gi, '_')}`;
  await container.getBlockBlobClient(blobName).uploadData(file.buffer, {
    blobHTTPHeaders: { blobContentType: file.mimetype || 'application/octet-stream' },
    abortSignal: AbortSignal.timeout(BLOB_UPLOAD_TIMEOUT_MS),
  });
  const blobUrl = documentBlobUrl(blobName);

  const local = input.local ?? null;
  const title = input.title?.trim() || filename.replace(/\.[^.]+$/, '');
  const sourceId = local !== null ? localSourceId(local.localKey) : blobId;
  const summary = text.slice(0, UPLOAD_SUMMARY_CHARS);
  const publishedAt = new Date().toISOString();
  const { id: contentItemId } = await upsertContentItem(db, {
    source: 'user-upload',
    sourceId,
    title,
    summary,
    body: text,
    publishedAt,
    url: blobUrl,
    projectContext: project.id,
    metadata: {
      filename,
      blobPath: blobName,
      contentType: file.mimetype ?? '',
      sizeBytes: file.buffer.length,
      projectName: project.name,
      // The whole extraction is stored; readers can rely on body being the complete text.
      textComplete: true,
      extractedChars: text.length,
      ...(local !== null && {
        localKey: local.localKey,
        localPath: local.localPath,
        localHash: local.localHash,
        deviceId: local.deviceId,
        deviceName: local.deviceName,
      }),
    },
    tags: [project.id],
  });

  // Best-effort: searchable immediately rather than waiting on the next backfill.
  void indexContentItem({
    id: contentItemId, source: 'user-upload', sourceId, title, summary, body: text,
    publishedAt, indexedAt: new Date().toISOString(), url: blobUrl, projectContext: project.id,
    metadata: { projectName: project.name }, tags: [project.id],
  }).catch((err: unknown) => {
    console.error('[documents] Foundry IQ index push failed for upload', err instanceof Error ? err.message : err);
  });

  return { contentItemId, filename, ext, blobName, blobUrl, text, project };
}
