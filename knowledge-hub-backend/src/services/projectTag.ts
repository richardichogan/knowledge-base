import type { Pool } from 'pg';
import { ValidationError } from '../types/errors.js';
import { IDENTITY_PALETTE, type IdentityColour } from './identityPalette.js';

function toSlug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
}

async function assertGroup(db: Pick<Pool, 'query'>, groupId: string): Promise<void> {
  const r = await db.query(
    `SELECT 1 FROM tags WHERE id = $1 AND role = 'filing' AND parent_id IS NULL AND project_id IS NULL`, [groupId],
  );
  if (r.rows.length === 0) throw new ValidationError('groupId must be a workstream group', { groupId: 'invalid' });
}

/**
 * Keep the project's filing tag in step with the project: same name, same colour,
 * under the chosen group. Creates the tag if the project has none.
 * `groupId` undefined leaves the group unchanged; null makes the project ungrouped.
 */
export async function syncProjectTag(db: Pick<Pool, 'query'>, projectId: string, groupId: string | null | undefined): Promise<void> {
  const project = await db.query<{ name: string; colour: IdentityColour }>(
    'SELECT name, colour FROM projects WHERE id = $1', [projectId],
  );
  const row = project.rows[0];
  if (row === undefined) return;
  const hex = IDENTITY_PALETTE[row.colour] ?? IDENTITY_PALETTE.gray;
  if (groupId) await assertGroup(db, groupId);

  const existing = await db.query<{ id: string }>('SELECT id FROM tags WHERE project_id = $1', [projectId]);
  const tagId = existing.rows[0]?.id;
  if (tagId !== undefined) {
    const params: unknown[] = [tagId, row.name, hex];
    let parentSql = '';
    if (groupId !== undefined) { params.push(groupId); parentSql = `, parent_id = $${params.length}`; }
    await db.query(`UPDATE tags SET name = $2, colour = $3${parentSql}, updated_at = NOW() WHERE id = $1`, params);
    return;
  }
  const base = toSlug(projectId);
  const taken = await db.query<{ slug: string }>(`SELECT slug FROM tags WHERE slug = $1 OR slug LIKE $1 || '-%'`, [base]);
  const slugs = new Set(taken.rows.map((r) => r.slug));
  let slug = base;
  for (let i = 2; slugs.has(slug); i++) slug = `${base}-${i}`;
  await db.query(
    `INSERT INTO tags (name, slug, role, parent_id, colour, project_id) VALUES ($1, $2, 'filing', $3, $4, $5)`,
    [row.name, slug, groupId ?? null, hex, projectId],
  );
}
