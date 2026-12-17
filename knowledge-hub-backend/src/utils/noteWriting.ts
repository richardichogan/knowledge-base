import { createHash } from 'node:crypto';
import { ValidationError } from '../types/errors.js';

export interface Writing { title: string; contentType: string; contentJson: string }

const UUID_BYTES = 16;
const VERSION_BYTE = 6;
const VARIANT_BYTE = 8;
const VERSION_MASK = 0x0f;
const VERSION_BITS = 0x50;
const VARIANT_MASK = 0x3f;
const VARIANT_BITS = 0x80;

/** Retain Athena's original SHA-256 derivation and UUID bit layout for already-imported notes. */
export function stableNoteId(source: 'daily-reflection' | 'meeting-transcript', key: string): string {
  const bytes = createHash('sha256').update(`athena-${source}:${key}`).digest().subarray(0, UUID_BYTES);
  bytes[VERSION_BYTE] = (bytes[VERSION_BYTE]! & VERSION_MASK) | VERSION_BITS;
  bytes[VARIANT_BYTE] = (bytes[VARIANT_BYTE]! & VARIANT_MASK) | VARIANT_BITS;
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function parseWriting(content: string): Writing {
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch {
    if (/^\s*[[{]/.test(content)) throw new ValidationError('Note content is malformed; no changes were made', {});
    return { title: 'Untitled', contentType: 'note', contentJson: JSON.stringify([{ type: 'paragraph', content: content }]) };
  }
  if (Array.isArray(parsed)) return { title: 'Untitled', contentType: 'note', contentJson: JSON.stringify(parsed) };
  if (!object(parsed) || typeof parsed.contentJson !== 'string') {
    throw new ValidationError('Note body must contain BlockNote content', {});
  }
  let blocks: unknown;
  try { blocks = JSON.parse(parsed.contentJson); } catch { throw new ValidationError('Note body is malformed; no changes were made', {}); }
  if (!Array.isArray(blocks)) throw new ValidationError('Note body must be a block array', {});
  return {
    title: typeof parsed.title === 'string' ? parsed.title : 'Untitled',
    contentType: typeof parsed.contentType === 'string' ? parsed.contentType : 'note',
    contentJson: parsed.contentJson,
  };
}

function canonical(value: unknown, block = false): unknown {
  if (Array.isArray(value)) return value.map(item => canonical(item, block));
  if (!object(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().filter(key => !(block && key === 'id')).map(key => [
    key, canonical(value[key], key === 'children'),
  ]));
}

export function writingFingerprint(writing: Writing): string {
  return createHash('sha256').update(JSON.stringify(canonical({
    title: writing.title, contentType: writing.contentType,
    blocks: canonical(JSON.parse(writing.contentJson) as unknown, true),
  }))).digest('hex');
}
