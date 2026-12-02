import type { Pool } from 'pg';

/** Expand graph and note-mirror aliases before filtering legacy blog sources. */
export async function expandBlogExclusions(db: Pool, excluded: ReadonlySet<string>): Promise<Set<string>> {
  const ids = new Set(excluded);
  if (!ids.size) return ids;
  const nodes = await db.query<{ id: string; ref_id: string }>(
    'SELECT id::text, ref_id::text FROM nodes WHERE id::text=ANY($1::text[]) OR ref_id::text=ANY($1::text[])',
    [[...ids]],
  );
  for (const row of nodes.rows) { ids.add(row.id); ids.add(row.ref_id); }
  const mirrors = await db.query<{ id: string; source_id: string | null }>(
    "SELECT id::text, source_id FROM content_items WHERE source='note' AND (id::text=ANY($1::text[]) OR source_id=ANY($1::text[]))",
    [[...ids]],
  );
  for (const row of mirrors.rows) { ids.add(row.id); if (row.source_id) ids.add(row.source_id); }
  const related = await db.query<{ id: string }>('SELECT id::text FROM nodes WHERE ref_id::text=ANY($1::text[])', [[...ids]]);
  for (const row of related.rows) ids.add(row.id);
  return ids;
}
