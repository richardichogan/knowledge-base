import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION = readFileSync(new URL('../src/db/migrations/084_project_parents.sql', import.meta.url), 'utf8');

async function seed(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT, category TEXT, updated_at TIMESTAMPTZ DEFAULT now());
    CREATE TABLE tags (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL, slug TEXT UNIQUE NOT NULL,
      colour TEXT, role TEXT NOT NULL, parent_id UUID REFERENCES tags(id) ON DELETE RESTRICT,
      project_id TEXT REFERENCES projects(id), created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
    CREATE TABLE note_tags (note_id TEXT, tag_id UUID REFERENCES tags(id) ON DELETE CASCADE, source TEXT, PRIMARY KEY (note_id, tag_id));
    CREATE TABLE discover_item_tags (discover_item_id TEXT, tag_id UUID REFERENCES tags(id) ON DELETE CASCADE, is_primary BOOL, source TEXT, PRIMARY KEY (discover_item_id, tag_id));
    CREATE TABLE document_tags (doc_id TEXT, tag_id UUID REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY (doc_id, tag_id));
    CREATE TABLE task_tags (task_id TEXT, tag_id UUID REFERENCES tags(id) ON DELETE CASCADE, source TEXT, PRIMARY KEY (task_id, tag_id));
    CREATE TABLE content_item_tags (content_item_id TEXT, tag_id UUID REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY (content_item_id, tag_id));
    CREATE TABLE cfp_item_tags (cfp_item_id TEXT, tag_id UUID REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY (cfp_item_id, tag_id));
    CREATE TABLE tag_rejections (content_kind TEXT, content_id TEXT, tag_id UUID REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY (content_kind, content_id, tag_id));
    CREATE TABLE tasks (id TEXT PRIMARY KEY, linked_tag_id UUID REFERENCES tags(id));
    CREATE TABLE pending_tag_suggestions (id SERIAL, merged_to_id UUID REFERENCES tags(id));
    CREATE TABLE repo_tag_mappings (id SERIAL, tag_id UUID REFERENCES tags(id));
    CREATE TABLE repo_project_mappings (id SERIAL, project_tag_id UUID REFERENCES tags(id));

    INSERT INTO tags (name, slug, role) VALUES
      ('Work Projects', 'work-projects', 'filing'), ('Eminence', 'eminence', 'filing'),
      ('Independent Ventures', 'independent-ventures', 'filing'), ('Side Projects', 'side-projects', 'filing'),
      ('Content and Eminence', 'content-and-eminence', 'concept');
    INSERT INTO projects VALUES
      ('imagine', 'IMAGINE', 'work'), ('cloudy', 'Cloudy with a Chance of Insights', 'work'),
      ('blog-site', 'Blog Site', 'personal'), ('atlas-ai', 'Atlas AI', 'personal'),
      ('orbit', 'Orbit', 'personal'), ('knowledge-hub', 'Knowledge Hub', 'personal'),
      ('queue-app', 'Queue App', 'personal'), ('content-pipeline', 'Content Pipeline', 'personal'),
      ('wellbeing', 'Wellbeing', 'side-hustle'), ('personal', 'Personal', 'work');
    INSERT INTO tags (name, slug, role, project_id, parent_id) VALUES
      ('IMAGINE', 'imagine', 'filing', 'imagine', (SELECT id FROM tags WHERE slug = 'work-projects')),
      ('Cloudy', 'cloudy', 'filing', 'cloudy', (SELECT id FROM tags WHERE slug = 'eminence')),
      ('Blog Site', 'blog-site', 'filing', 'blog-site', (SELECT id FROM tags WHERE slug = 'eminence')),
      ('Atlas AI', 'atlas-ai', 'filing', 'atlas-ai', (SELECT id FROM tags WHERE slug = 'independent-ventures')),
      ('Wellbeing', 'wellbeing', 'filing', 'wellbeing', (SELECT id FROM tags WHERE slug = 'side-projects')),
      ('Personal', 'personal', 'filing', 'personal', NULL);
    INSERT INTO tags (name, slug, role, project_id, parent_id)
      SELECT name, id, 'filing', id, (SELECT id FROM tags WHERE slug = 'independent-ventures')
        FROM projects WHERE id IN ('orbit', 'knowledge-hub', 'queue-app', 'content-pipeline');
    INSERT INTO note_tags VALUES
      ('eminence-note', (SELECT id FROM tags WHERE slug = 'eminence'), 'manual'),
      ('work-note', (SELECT id FROM tags WHERE slug = 'work-projects'), 'manual');
    INSERT INTO task_tags VALUES ('venture-task', (SELECT id FROM tags WHERE slug = 'independent-ventures'), 'manual');
  `);
  return db;
}

async function migrate(db: PGlite): Promise<void> {
  await db.exec('BEGIN');
  await db.exec(MIGRATION);
  await db.exec('COMMIT');
}

test('migration 084 files every project under Work, Side Projects or Personal and is safe to re-run', async () => {
  const db = await seed();
  await migrate(db);
  await migrate(db);

  const groups = await db.query<{ name: string }>(
    `SELECT name FROM tags WHERE role = 'filing' AND parent_id IS NULL AND project_id IS NULL ORDER BY name`,
  );
  assert.deepEqual(groups.rows.map((row) => row.name), ['Personal', 'Side Projects', 'Work']);

  const placement = await db.query<{ id: string; name: string; category: string; parent: string }>(`
    SELECT p.id, p.name, p.category, g.name AS parent
      FROM projects p JOIN tags t ON t.project_id = p.id JOIN tags g ON g.id = t.parent_id
     ORDER BY p.id`);
  assert.deepEqual(placement.rows, [
    { id: 'atlas-ai', name: 'Atlas AI', category: 'personal', parent: 'Personal' },
    { id: 'blog-site', name: 'Blog Site', category: 'personal', parent: 'Personal' },
    { id: 'cloudy', name: 'Cloudy with a Chance of Insights', category: 'work', parent: 'Work' },
    { id: 'content-pipeline', name: 'Content Pipeline', category: 'personal', parent: 'Personal' },
    { id: 'imagine', name: 'IMAGINE', category: 'work', parent: 'Work' },
    { id: 'knowledge-hub', name: 'Knowledge Hub', category: 'personal', parent: 'Personal' },
    { id: 'orbit', name: 'Orbit', category: 'personal', parent: 'Personal' },
    { id: 'personal', name: 'General', category: 'personal', parent: 'Personal' },
    { id: 'queue-app', name: 'Queue App', category: 'personal', parent: 'Personal' },
    { id: 'wellbeing', name: 'Wellbeing', category: 'side-hustle', parent: 'Side Projects' },
  ]);
  await db.close();
});

test('migration 084 keeps content that was tagged with a retired group', async () => {
  const db = await seed();
  await migrate(db);

  const notes = await db.query<{ note_id: string; name: string }>(
    `SELECT x.note_id, t.name FROM note_tags x JOIN tags t ON t.id = x.tag_id ORDER BY x.note_id`,
  );
  assert.deepEqual(notes.rows, [
    { note_id: 'eminence-note', name: 'Content and Eminence' },
    { note_id: 'work-note', name: 'Work' },
  ]);
  const tasks = await db.query<{ name: string }>(`SELECT t.name FROM task_tags x JOIN tags t ON t.id = x.tag_id`);
  assert.deepEqual(tasks.rows, [{ name: 'Personal' }]);
  await db.close();
});
