/**
 * services/taxonomyTags.ts
 * Operations on the hierarchical tag taxonomy behind /api/taxonomy.
 */
import type { Pool } from 'pg';
import { ValidationError, NotFoundError } from '../types/errors.js';
import type { TaxonomyTag } from '../types/taxonomy.js';
import { selectTaggingCandidates, type TaggingCandidate } from '../jobs/taggingSweepJob.js';

type Db = Pick<Pool, 'query'>;

const PODCAST_RE   = /^EP\d{3}$/;
const NEWSLETTER_RE = /^Edition \d{3}$/;
const NAME_RE       = /^[a-zA-Z0-9][a-zA-Z0-9 -]{0,48}[a-zA-Z0-9]$|^[a-zA-Z0-9]{1,2}$/;

const TAG_NAME_MAX = 50;

function toSlug(name: string): string {
  return name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
}

async function validateName(db: Db, name: string, parentId: string | null): Promise<void> {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > TAG_NAME_MAX) {
    throw new ValidationError('Tag name must be 1–50 characters', {});
  }
  if (parentId !== null) {
    const parent = await db.query<{ name: string }>('SELECT name FROM tags WHERE id = $1', [parentId]);
    const parentName = parent.rows[0]?.name ?? '';
    if (parentName === 'Podcast' && !PODCAST_RE.test(trimmed)) {
      throw new ValidationError('Podcast episode tags must follow the format EP001, EP002 etc.', {});
    }
    if (parentName === 'Newsletter' && !NEWSLETTER_RE.test(trimmed)) {
      throw new ValidationError('Newsletter edition tags must follow the format Edition 001, Edition 002 etc.', {});
    }
  }
  if (!NAME_RE.test(trimmed)) {
    throw new ValidationError('Tag name may only contain letters, numbers, spaces and hyphens', {});
  }
}

/** The full taxonomy as top-level tags with their children. */
export async function listTaxonomyTree(db: Db): Promise<TaxonomyTag[]> {
  const rows = await db.query<{
    id: string; name: string; slug: string; parent_id: string | null;
    colour: string | null; role: 'filing' | 'concept'; project_id: string | null; usage_count: number;
  }>(
    `SELECT t.id, t.name, t.slug, t.parent_id, t.colour, t.role, t.project_id,
            (SELECT COUNT(*)::int FROM note_tags nt WHERE nt.tag_id = t.id) +
            (SELECT COUNT(*)::int FROM discover_item_tags dt WHERE dt.tag_id = t.id) AS usage_count
     FROM tags t ORDER BY t.name ASC`,
  );

  const allTags: TaxonomyTag[] = rows.rows.map((r) => ({
    id: r.id, name: r.name, slug: r.slug, parentId: r.parent_id,
    colour: r.colour, role: r.role, projectId: r.project_id, usageCount: r.usage_count, children: [],
  }));

  const byId = new Map(allTags.map((t) => [t.id, t]));
  const parents: TaxonomyTag[] = [];

  for (const tag of allTags) {
    if (tag.parentId === null) { parents.push(tag); }
    else { byId.get(tag.parentId)?.children?.push(tag); }
  }
  return parents;
}

/** Permanently dismisses a suggested tag name from the review queue. */
export async function dismissTagSuggestion(db: Db, suggestion: string): Promise<void> {
  await db.query(
    `INSERT INTO tag_suggestion_dismissals (suggestion) VALUES ($1) ON CONFLICT DO NOTHING`,
    [suggestion],
  );
}

export async function createTaxonomyTag(
  db: Db, input: { name: string; parentId: string | null; colour: string | null },
): Promise<TaxonomyTag> {
  const { name, parentId, colour } = input;
  await validateName(db, name, parentId);
  const slug = toSlug(name.trim());
  const parentRole = parentId === null ? null
    : (await db.query<{ role: 'filing' | 'concept' }>('SELECT role FROM tags WHERE id = $1', [parentId])).rows[0]?.role ?? null;
  const role = parentRole ?? 'concept';
  // Topics inherit their area's colour; only top-level tags carry one.
  const ownColour = parentId === null ? colour : null;
  const row = await db.query<{ id: string }>(
    `INSERT INTO tags (name, slug, parent_id, colour, role) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [name.trim(), slug, parentId, ownColour, role],
  );
  const tagId = row.rows[0]?.id;
  if (tagId === undefined) throw new Error('Insert failed');
  return { id: tagId, name: name.trim(), slug, parentId, colour: ownColour, role, projectId: null, usageCount: 0 };
}

export async function updateTaxonomyTag(
  db: Db, id: string | undefined, changes: { name?: string | undefined; colour?: string | null | undefined },
): Promise<void> {
  const { name, colour } = changes;
  const existing = await db.query<{ parent_id: string | null; project_id: string | null }>(
    'SELECT parent_id, project_id FROM tags WHERE id = $1', [id],
  );
  if (existing.rows.length === 0) throw new NotFoundError(`Tag ${id} not found`);
  const projectId = existing.rows[0]!.project_id;
  if (projectId !== null && colour !== undefined) {
    throw new ValidationError('This tag is a workstream — change its colour on the workstream', { colour: 'project' });
  }
  if (name !== undefined) await validateName(db, name, existing.rows[0]!.parent_id);
  if (projectId !== null && name !== undefined) {
    await db.query('UPDATE projects SET name = $2, updated_at = NOW() WHERE id = $1', [projectId, name.trim()]);
  }

  const fields: string[] = ['updated_at = NOW()'];
  const params: unknown[] = [id];
  if (name !== undefined) { params.push(name.trim()); fields.push(`name = $${params.length}, slug = $${params.length + 1}`); params.push(toSlug(name.trim())); }
  if (colour !== undefined) { params.push(colour); fields.push(`colour = $${params.length}`); }

  await db.query(`UPDATE tags SET ${fields.join(', ')} WHERE id = $1`, params);
}

/** Deletes a tag; a top-level tag must have no children. */
export async function deleteTaxonomyTag(db: Db, id: string | undefined): Promise<void> {
  const existing = await db.query<{ parent_id: string | null }>(
    'SELECT parent_id FROM tags WHERE id = $1', [id],
  );
  if (existing.rows.length === 0) throw new NotFoundError(`Tag ${id} not found`);
  if (existing.rows[0]!.parent_id === null) {
    const children = await db.query('SELECT 1 FROM tags WHERE parent_id = $1 LIMIT 1', [id]);
    if (children.rows.length > 0) {
      throw new ValidationError('Cannot delete a parent tag that has children — delete children first', {});
    }
  }
  await db.query('DELETE FROM tags WHERE id = $1', [id]);
}

/**
 * Content items and notes to re-tag: items due for tagging (never attempted, or failed and due a
 * retry) and untagged notes; `all` selects every content item and active note.
 */
export async function loadRetagWork(
  db: Pool, all: boolean,
): Promise<{ contentItems: TaggingCandidate[]; notes: Array<{ id: string; content: string }> }> {
  const discoverRows = all
    ? await db.query<TaggingCandidate>(`SELECT id, source, title, summary, body, url, project_context FROM content_items ORDER BY indexed_at DESC`)
    : { rows: await selectTaggingCandidates(db, null) };

  const noteRows = await db.query<{ id: string; content: string }>(all
    ? `SELECT id, content FROM notes WHERE status = 'active'`
    : `SELECT n.id, n.content
       FROM notes n
       LEFT JOIN note_tags nt ON nt.note_id = n.id
       WHERE n.status = 'active' AND nt.note_id IS NULL`,
  );
  return { contentItems: discoverRows.rows, notes: noteRows.rows };
}
