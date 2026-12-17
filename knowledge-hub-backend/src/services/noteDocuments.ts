/**
 * Documents attached to Think notes. An attachment is a link to one Library
 * record (content_items); the same document can sit on several notes and
 * detaching never deletes it. Used by the note routes and Athena's tools so
 * both go through the same validation.
 */

import type { Pool } from 'pg';
import { BYTES_PER_KIB, BYTES_PER_MIB } from '../config/constants.js';
import { NotFoundError, ValidationError } from '../types/errors.js';
import { documentBlobUrl, storeUploadedDocument, type UploadedFile } from './documentUpload.js';

/** Library sources that can be attached to a note. */
export const ATTACHABLE_SOURCES = ['user-upload', 'onedrive-document', 'github-doc', 'github-content-store', 'ica-document'] as const;

/** The pre-196 upload cap: an older upload whose stored text is exactly this long was cut off. */
const LEGACY_UPLOAD_CAP = 50_000;
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export type NoteDocumentTextState = 'complete' | 'partial' | 'none';

export interface NoteDocument {
  contentItemId: string;
  title: string;
  filename: string | null;
  source: string;
  sizeBytes: number | null;
  /** Characters of extracted text stored for reading. */
  chars: number;
  textState: NoteDocumentTextState;
  /** Opens the original file; null when no original is available. */
  openUrl: string | null;
  attachedAt: string;
}

interface Row {
  id: string;
  title: string | null;
  source: string;
  url: string | null;
  metadata: Record<string, unknown> | null;
  chars: number;
  attached_at: Date;
}

function textState(row: Row): NoteDocumentTextState {
  const m = row.metadata ?? {};
  if (row.chars === 0) return 'none';
  if (m['textComplete'] === true) return 'complete';
  if (m['truncated'] === true || m['extractionState'] === 'partial') return 'partial';
  if (row.source === 'user-upload' && row.chars === LEGACY_UPLOAD_CAP) return 'partial';
  return 'complete';
}

function openUrl(row: Row): string | null {
  const blobPath = row.metadata?.['blobPath'];
  if (row.source === 'user-upload' && typeof blobPath === 'string' && blobPath !== '') {
    try { return documentBlobUrl(blobPath); } catch { /* storage not configured: fall back to the stored link */ }
  }
  return typeof row.url === 'string' && /^https?:\/\//i.test(row.url) ? row.url : null;
}

function toDocument(row: Row): NoteDocument {
  const m = row.metadata ?? {};
  const size = Number(m['sizeBytes']);
  return {
    contentItemId: row.id,
    title: row.title?.trim() || (typeof m['filename'] === 'string' ? m['filename'] : 'Untitled document'),
    filename: typeof m['filename'] === 'string' ? m['filename'] : null,
    source: row.source,
    sizeBytes: Number.isFinite(size) && size > 0 ? size : null,
    chars: row.chars,
    textState: textState(row),
    openUrl: openUrl(row),
    attachedAt: row.attached_at.toISOString(),
  };
}

function requireUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value.trim())) throw new ValidationError(`Provide a valid ${label} id.`);
  return value.trim().toLowerCase();
}

async function requireActiveNote(db: Pool, noteId: string): Promise<{ projectId: string | null }> {
  const { rows } = await db.query<{ project_id: string | null }>(
    `SELECT project_id FROM notes WHERE id = $1 AND status = 'active'`, [noteId]);
  if (!rows[0]) throw new NotFoundError('Note');
  return { projectId: rows[0].project_id };
}

export async function listNoteDocuments(db: Pool, noteIdInput: unknown): Promise<NoteDocument[]> {
  const noteId = requireUuid(noteIdInput, 'note');
  await requireActiveNote(db, noteId);
  const { rows } = await db.query<Row>(
    `SELECT ci.id, ci.title, ci.source, ci.url, ci.metadata, COALESCE(length(ci.body), 0)::int AS chars, nd.attached_at
       FROM note_documents nd JOIN content_items ci ON ci.id = nd.content_item_id
      WHERE nd.note_id = $1
      ORDER BY nd.attached_at, ci.title`, [noteId]);
  return rows.map(toDocument);
}

export async function attachNoteDocument(db: Pool, noteIdInput: unknown, contentItemIdInput: unknown): Promise<NoteDocument[]> {
  const noteId = requireUuid(noteIdInput, 'note');
  const contentItemId = requireUuid(contentItemIdInput, 'document');
  await requireActiveNote(db, noteId);
  const { rows } = await db.query<{ source: string }>(`SELECT source FROM content_items WHERE id = $1`, [contentItemId]);
  if (!rows[0]) throw new NotFoundError('Document');
  if (!(ATTACHABLE_SOURCES as readonly string[]).includes(rows[0].source)) {
    throw new ValidationError(`Only Library documents can be attached to a note; this record is a ${rows[0].source} item.`);
  }
  await db.query(
    `INSERT INTO note_documents (note_id, content_item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [noteId, contentItemId]);
  return listNoteDocuments(db, noteId);
}

/** Removes the link only; the document stays in the Library and on any other note. */
export async function detachNoteDocument(db: Pool, noteIdInput: unknown, contentItemIdInput: unknown): Promise<{ removed: boolean; documents: NoteDocument[] }> {
  const noteId = requireUuid(noteIdInput, 'note');
  const contentItemId = requireUuid(contentItemIdInput, 'document');
  await requireActiveNote(db, noteId);
  const result = await db.query(`DELETE FROM note_documents WHERE note_id = $1 AND content_item_id = $2`, [noteId, contentItemId]);
  return { removed: (result.rowCount ?? 0) > 0, documents: await listNoteDocuments(db, noteId) };
}

/** Stores a file in the Library under the note's workstream, titled with its file name, and attaches it. */
export async function uploadNoteDocument(db: Pool, noteIdInput: unknown, file: UploadedFile): Promise<{ contentItemId: string; documents: NoteDocument[] }> {
  const noteId = requireUuid(noteIdInput, 'note');
  const note = await requireActiveNote(db, noteId);
  const stored = await storeUploadedDocument(db, { file, projectId: note.projectId ?? 'personal' });
  await db.query(
    `INSERT INTO note_documents (note_id, content_item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [noteId, stored.contentItemId]);
  return { contentItemId: stored.contentItemId, documents: await listNoteDocuments(db, noteId) };
}

function describeSize(bytes: number | null): string {
  if (bytes === null) return 'size unknown';
  if (bytes < BYTES_PER_KIB) return `${bytes} B`;
  if (bytes < BYTES_PER_MIB) return `${Math.round(bytes / BYTES_PER_KIB)} KB`;
  return `${(bytes / BYTES_PER_MIB).toFixed(1)} MB`;
}

const TEXT_STATE_LABEL: Record<NoteDocumentTextState, string> = {
  complete: 'full text stored',
  partial: 'only part of the text is stored',
  none: 'no readable text stored',
};

/**
 * System-context block listing the open note's attached documents, so Athena
 * always knows they exist and reads one only when it is relevant. Documents the
 * user excluded from this chat are counted but not identified.
 */
export async function noteDocumentsContextBlock(db: Pool, noteId: string, excludedIds: ReadonlySet<string> = new Set()): Promise<string> {
  if (!UUID_RE.test(noteId)) return '';
  const { rows } = await db.query<Row>(
    `SELECT ci.id, ci.title, ci.source, ci.url, ci.metadata, COALESCE(length(ci.body), 0)::int AS chars, nd.attached_at
       FROM note_documents nd JOIN content_items ci ON ci.id = nd.content_item_id
       JOIN notes n ON n.id = nd.note_id AND n.status = 'active'
      WHERE nd.note_id = $1
      ORDER BY nd.attached_at, ci.title`, [noteId]);
  if (rows.length === 0) {
    return '## Documents attached to the open note\nNone. When the user asks to attach a Library document, use attach_document_to_note.';
  }
  const visible = rows.filter((row) => !excludedIds.has(row.id.toLowerCase())).map(toDocument);
  const hidden = rows.length - visible.length;
  return [
    '## Documents attached to the open note (titles and metadata only; their text has NOT been read yet)',
    'Read an attached document with read_knowledge_record (kind "content-item", the id below) only when it is relevant to the user\'s ' +
      'request, page through long ones with the returned cursor, and name the document you drew on. Never claim to have read a ' +
      'document you did not retrieve this turn. attach_document_to_note and detach_document_from_note change this list; ' +
      'detaching never deletes the document from the Library.',
    ...visible.map((doc) => `- ${doc.title} (id ${doc.contentItemId}; ${doc.filename ?? doc.source}; ${describeSize(doc.sizeBytes)}; ` +
      `${doc.chars.toLocaleString('en-GB')} characters, ${TEXT_STATE_LABEL[doc.textState]})`),
    ...(hidden > 0 ? [`- ${hidden} further attached document${hidden === 1 ? ' is' : 's are'} excluded from this chat by the user; do not read or describe them.`] : []),
  ].join('\n');
}
