import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = await readFile(new URL('../src/db/migrations/213_chat_reading_background_guidance.sql', import.meta.url), 'utf8');
const scriptGuidance = await readFile(new URL('../src/db/migrations/216_script_edit_guidance.sql', import.meta.url), 'utf8');

async function createDatabase(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`CREATE TABLE athena_memories (
    id UUID PRIMARY KEY,
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    scope_type TEXT NOT NULL,
    scope_value TEXT,
    status TEXT NOT NULL,
    origin TEXT NOT NULL
  )`);
  return db;
}

test('Script edit guidance seeds only missing settings and never reactivates a paused reviewer', async t => {
  const db = await createDatabase();
  t.after(() => db.close());
  await db.exec(`INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
    VALUES ('f7abf851-bbca-47dc-a1e6-32800c9d2a9c','instruction','Owner review','feature','script-edit-quality-reviewer','paused','manual')`);
  await db.exec(scriptGuidance);
  await db.exec(`UPDATE athena_memories SET content='Owner consistency' WHERE scope_value='note-edit-consistency'`);
  await db.exec(scriptGuidance);
  const { rows } = await db.query<{ scope_value: string; status: string; content: string }>(
    `SELECT scope_value, status, content FROM athena_memories WHERE kind='instruction' AND scope_type='feature' ORDER BY scope_value`);
  assert.deepEqual(rows.map(row => [row.scope_value, row.status]), [
    ['content-quality-review-repair', 'active'], ['note-edit-consistency', 'active'],
    ['script-edit-quality-reviewer', 'paused'], ['script-length-completion', 'active'],
  ]);
  assert.match(rows[0]!.content, /\{\{findings\}\}/);
  assert.equal(rows[1]!.content, 'Owner consistency');
  assert.equal(rows[2]!.content, 'Owner review');
  assert.match(rows[3]!.content, /\{\{minWords\}\}/);
});

test('migration 213 restores the previous Chat guidance and preserves existing custom settings', async () => {
  const db = await createDatabase();
  try {
    await db.exec(migration);
    await db.exec(migration);

    const seeded = await db.query<{ scope_value: string; content: string; status: string }>(
      `SELECT scope_value, content, status FROM athena_memories ORDER BY scope_value`,
    );
    assert.deepEqual(seeded.rows, [
      {
        scope_value: 'chat-background-tasks',
        content: "These earlier requests are still being worked on separately; their replies will appear when they finish. Don't redo them. If the user asks about one, say it's still going and what it's doing.",
        status: 'active',
      },
      {
        scope_value: 'chat-structured-reading',
        content: 'Preserve concrete facts, conflicts and useful record IDs for original-source retrieval. Do not infer lessons or article contents from titles, or treat operational notifications as substantive findings.',
        status: 'active',
      },
    ]);

    await db.exec(`DELETE FROM athena_memories WHERE scope_value = 'chat-structured-reading';
      INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
      VALUES ('f7abf851-bbca-47dc-a1e6-32800c9d2a9c', 'instruction', 'Owner custom text', 'feature',
        'chat-structured-reading', 'paused', 'manual')`);
    await db.exec(migration);

    const preserved = await db.query<{ content: string; status: string }>(
      `SELECT content, status FROM athena_memories WHERE scope_value = 'chat-structured-reading'`,
    );
    assert.deepEqual(preserved.rows, [{ content: 'Owner custom text', status: 'paused' }]);
    const backgroundCount = await db.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM athena_memories WHERE scope_value = 'chat-background-tasks'`,
    );
    assert.equal(backgroundCount.rows[0]?.count, 1);
  } finally {
    await db.close();
  }
});
