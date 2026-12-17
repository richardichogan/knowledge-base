import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { TestContext } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';

export async function projectDatabase(t: TestContext, pool: Pool): Promise<PGlite> {
  const db = new PGlite();
  t.after(() => db.close());
  const schema = await readFile(new URL('../../src/db/schema.sql', import.meta.url), 'utf8');
  const projects = /CREATE TABLE IF NOT EXISTS projects \([\s\S]*?\n\);/.exec(schema)?.[0];
  assert.ok(projects);
  await db.exec(`${projects}
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS icon text DEFAULT 'folder';
    CREATE TABLE tags(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, slug text UNIQUE,
      role text, parent_id uuid, colour text, project_id text UNIQUE, updated_at timestamptz);
    CREATE TABLE companies(id uuid PRIMARY KEY, name text);
    CREATE TABLE company_projects(company_id uuid, project_id text, role text);
    CREATE TABLE project_offering_links(project_id text, offering_id text, relation text);`);
  const query = (sql: string, params?: unknown[]) => db.query(sql, params);
  t.mock.method(pool, 'query', query);
  t.mock.method(pool, 'connect', async () => ({ query, release: () => {} }));
  return db;
}
