/**
 * services/tagSuggestions.ts
 * Review operations for the pending_tag_suggestions table.
 */
import type { Pool } from 'pg';
import { NotFoundError } from '../types/errors.js';
import { tagKey } from './taxonomyService.js';

type Db = Pick<Pool, 'query'>;

/** Suggestions seen on fewer items than this are hidden unless the user asks for all of them. */
const MIN_VISIBLE_COUNT = 3;

export interface PendingSuggestion {
  id: string;
  suggestedName: string;
  suggestedCount: number;
  exampleContent: string[];
  status: 'pending' | 'accepted' | 'rejected' | 'merged';
  mergedToId: string | null;
  createdAt: string;
  /** An existing tag this suggestion is probably the same as — merging is then the better action. */
  likelyMatch: { id: string; name: string } | null;
}

function toSlug(name: string): string {
  return name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
}

export async function listTagSuggestions(db: Db, includeWeak: boolean): Promise<PendingSuggestion[]> {
  const minCount = includeWeak ? 0 : MIN_VISIBLE_COUNT;
  const rows = await db.query<{
    id: string; suggested_name: string; suggested_count: number;
    example_content: string[]; status: string; merged_to_id: string | null; created_at: string;
  }>(
    `SELECT id, suggested_name, suggested_count, example_content, status, merged_to_id, created_at
     FROM pending_tag_suggestions
     WHERE status = 'pending' AND suggested_count >= $1
     ORDER BY suggested_count DESC, created_at DESC
     LIMIT 400`, [minCount],
  );
  const tags = await db.query<{ id: string; name: string }>(`SELECT id, name FROM tags`);
  const byKey = new Map(tags.rows.map((t) => [tagKey(t.name), t]));
  return rows.rows.map((r) => ({
    id: r.id, suggestedName: r.suggested_name, suggestedCount: r.suggested_count,
    exampleContent: r.example_content, status: r.status as PendingSuggestion['status'],
    mergedToId: r.merged_to_id, createdAt: r.created_at,
    likelyMatch: byKey.get(tagKey(r.suggested_name)) ?? null,
  }));
}

/** How many pending suggestions are shown by default vs hidden as weak. */
export async function countTagSuggestions(db: Db): Promise<{ strong: number; weak: number }> {
  const r = await db.query<{ strong: string; weak: string }>(
    `SELECT count(*) FILTER (WHERE suggested_count >= $1) AS strong,
            count(*) FILTER (WHERE suggested_count < $1) AS weak
     FROM pending_tag_suggestions WHERE status = 'pending'`, [MIN_VISIBLE_COUNT],
  );
  return { strong: Number(r.rows[0]?.strong ?? 0), weak: Number(r.rows[0]?.weak ?? 0) };
}

/** Creates (or promotes) the suggested concept tag and marks the suggestion accepted. Returns the tag id. */
export async function acceptTagSuggestion(
  db: Db, id: string | undefined, parentId: string | null, colour: string | null,
): Promise<string> {
  const suggestion = await db.query<{ suggested_name: string }>(
    `SELECT suggested_name FROM pending_tag_suggestions WHERE id = $1 AND status = 'pending'`, [id],
  );
  if (suggestion.rows.length === 0) throw new NotFoundError(`Suggestion ${id} not found`);
  const name = suggestion.rows[0]!.suggested_name;
  const slug = toSlug(name);

  const tagRow = await db.query<{ id: string }>(
    `INSERT INTO tags (name, slug, role, parent_id, colour) VALUES ($1,$2,'concept',$3,$4)
     ON CONFLICT (slug) DO UPDATE SET role = 'concept', updated_at = now() RETURNING id`,
    [name, slug, parentId, parentId === null ? colour : null],
  );
  const tagId = tagRow.rows[0]!.id;

  await db.query(
    `UPDATE pending_tag_suggestions SET status = 'accepted', updated_at = now() WHERE id = $1`, [id],
  );
  return tagId;
}

export async function rejectTagSuggestion(db: Db, id: string | undefined): Promise<void> {
  const result = await db.query(
    `UPDATE pending_tag_suggestions SET status = 'rejected', updated_at = now()
     WHERE id = $1 AND status = 'pending'`, [id],
  );
  if ((result.rowCount ?? 0) === 0) throw new NotFoundError(`Suggestion ${id} not found`);
}

export async function mergeTagSuggestion(db: Db, id: string | undefined, mergeToTagId: string): Promise<void> {
  const existing = await db.query(`SELECT id FROM tags WHERE id = $1`, [mergeToTagId]);
  if (existing.rows.length === 0) throw new NotFoundError(`Tag ${mergeToTagId} not found`);

  await db.query(
    `UPDATE pending_tag_suggestions
     SET status = 'merged', merged_to_id = $2, updated_at = now()
     WHERE id = $1 AND status = 'pending'`, [id, mergeToTagId],
  );
}

/** Accepts every visible pending suggestion as a concept tag under parentId. Returns how many were accepted. */
export async function acceptAllTagSuggestions(db: Db, parentId: string | null, colour: string | null): Promise<number> {
  const pending = await db.query<{ id: string; suggested_name: string }>(
    `SELECT id, suggested_name FROM pending_tag_suggestions WHERE status = 'pending' AND suggested_count >= $1`, [MIN_VISIBLE_COUNT],
  );

  let accepted = 0;
  for (const row of pending.rows) {
    const slug = toSlug(row.suggested_name);
    await db.query(
      `INSERT INTO tags (name, slug, role, parent_id, colour) VALUES ($1,$2,'concept',$3,$4)
       ON CONFLICT (slug) DO UPDATE SET role = 'concept', updated_at = now()`,
      [row.suggested_name, slug, parentId, parentId === null ? colour : null],
    );
    await db.query(
      `UPDATE pending_tag_suggestions SET status = 'accepted', updated_at = now() WHERE id = $1`,
      [row.id],
    );
    accepted++;
  }
  return accepted;
}

/** Rejects every visible pending suggestion. Returns how many were rejected. */
export async function rejectAllTagSuggestions(db: Db): Promise<number> {
  const result = await db.query(
    `UPDATE pending_tag_suggestions SET status = 'rejected', previous_status = 'pending', dismissed_reason = 'rejected in bulk', updated_at = now()
     WHERE status = 'pending' AND suggested_count >= $1`, [MIN_VISIBLE_COUNT],
  );
  return result.rowCount ?? 0;
}
