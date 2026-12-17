import type { Pool } from 'pg';
import { ValidationError } from '../types/errors.js';

export const BRAND_PACK_KEY = 'brand-pack';
const MAX_BRAND_PACK_CHARS = 4_000_000;

/**
 * The owner's brand pack for script visuals: closing mark, Imagine-theme lockups, footer line and picture library.
 * It is held only in the running instance's sync_state (JSON in last_cursor), never in code, so the renderer ships
 * without third-party brand artwork. Null when none is configured; the renderer validates every part it uses.
 */
export async function loadBrandPack(db: Pool): Promise<Record<string, unknown> | null> {
  const { rows } = await db.query<{ last_cursor: string | null }>('SELECT last_cursor FROM sync_state WHERE source = $1', [BRAND_PACK_KEY]);
  const saved = rows[0]?.last_cursor;
  if (saved == null || saved.trim() === '') return null;
  if (saved.length > MAX_BRAND_PACK_CHARS) throw new ValidationError('The saved brand pack is too large.');
  let value: unknown;
  try {
    value = JSON.parse(saved);
  } catch {
    throw new ValidationError('The saved brand pack is not valid JSON.');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('The saved brand pack must be a JSON object.');
  return value as Record<string, unknown>;
}