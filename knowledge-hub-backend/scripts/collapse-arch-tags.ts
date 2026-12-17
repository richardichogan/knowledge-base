/* eslint-disable no-console */
import { Pool, type PoolClient } from 'pg';
import 'dotenv/config';

async function collapse(db: PoolClient): Promise<string[]> {
  const { rows: parents } = await db.query<{ id: string }>(
    "SELECT id FROM tags WHERE slug = 'architecture-and-method'",
  );
  const parentId = parents[0]?.id;
  if (!parentId || parents.length !== 1) throw new Error('Expected one architecture-and-method parent tag');
  const { rows: childRows } = await db.query<{ id: string }>(
    'SELECT id FROM tags WHERE parent_id = $1', [parentId],
  );
  const childIds = childRows.map((r) => r.id);
  const report = [`Children to collapse: ${childIds.length}`];

  const compositeTables: Array<[string, string]> = [
    ['content_item_tags',  'content_item_id'],
    ['note_tags',          'note_id'],
    ['discover_item_tags', 'discover_item_id'],
    ['task_tags',          'task_id'],
    ['cfp_item_tags',      'cfp_item_id'],
    ['document_tags',      'doc_id'],
  ];

  for (const [tbl, col] of compositeTables) {
    // Insert parent-tag row for each distinct item that has a child-tag row (skip conflicts)
    await db.query(
      `INSERT INTO ${tbl} (${col}, tag_id)
       SELECT DISTINCT ${col}, $1::uuid
       FROM ${tbl}
       WHERE tag_id = ANY($2::uuid[])
       ON CONFLICT DO NOTHING`,
      [parentId, childIds],
    );
    // Delete all child-tag rows
    const deleted = await db.query(
      `DELETE FROM ${tbl} WHERE tag_id = ANY($1::uuid[])`,
      [childIds],
    );
    report.push(`  ${tbl}: deleted ${deleted.rowCount ?? 0} rows`);
  }

  // Tables with standalone PK — just delete
  await db.query('DELETE FROM cert_output_tags  WHERE tag_id = ANY($1::uuid[])', [childIds]);
  await db.query('DELETE FROM repo_tag_mappings WHERE tag_id = ANY($1::uuid[])', [childIds]);

  const deleted = await db.query('DELETE FROM tags WHERE parent_id = $1 AND id = ANY($2::uuid[])', [parentId, childIds]);
  if (deleted.rowCount !== childIds.length) throw new Error('Child tags changed during consolidation');
  report.push(`\nDeleted ${deleted.rowCount} child tags`);
  const { rows } = await db.query<{ count: string }>('SELECT COUNT(*) FROM tags');
  if (!rows[0]) throw new Error('Missing final tag count');
  report.push(`Final tag count: ${rows[0].count}`);
  const { rows: byRole } = await db.query<{ role: string; count: string }>(
    'SELECT role, COUNT(*) FROM tags GROUP BY role ORDER BY role',
  );
  return [...report, ...byRole.map(row => `  ${row.role}: ${row.count}`)];
}

async function main(): Promise<void> {
  const pool = new Pool({ connectionString: process.env['DATABASE_URL'] });
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const report = await collapse(client);
      await client.query('COMMIT');
      console.log(report.join('\n'));
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  } finally { await pool.end(); }
}

main().catch((e) => { console.error(e); process.exit(1); });
