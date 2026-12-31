import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { ROUTING_PROMPTS } from '../src/ai/promptGuidance/routing.js';
import { DIALOGUE_PROMPTS } from '../src/ai/promptGuidance/dialogue.js';
import { whenSections } from '../src/ai/guidanceConditions.js';

const migration = await readFile(new URL('../src/db/migrations/213_chat_reading_background_guidance.sql', import.meta.url), 'utf8');
const scriptGuidance = await readFile(new URL('../src/db/migrations/216_script_edit_guidance.sql', import.meta.url), 'utf8');
const routingGuidance = await readFile(new URL('../src/db/migrations/242_decision_routing_guidance.sql', import.meta.url), 'utf8');
const designGuidance = await readFile(new URL('../src/db/migrations/245_design_recovery_guidance.sql', import.meta.url), 'utf8');
const podcastGuidance = await readFile(new URL('../src/db/migrations/246_podcast_script_guidance.sql', import.meta.url), 'utf8');
const dialogueGuidance = await readFile(new URL('../src/db/migrations/248_dialogue_prompt_guidance.sql', import.meta.url), 'utf8');
const screenGuidance = await readFile(new URL('../src/db/migrations/283_existing_tool_guidance.sql', import.meta.url), 'utf8');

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

test('screen guidance preserves existing settings and supplies context safeguards', async t => {
  const db = await createDatabase();
  t.after(() => db.close());
  await db.exec(`ALTER TABLE athena_memories ALTER COLUMN id SET DEFAULT gen_random_uuid();
    INSERT INTO athena_memories (id,kind,content,scope_type,scope_value,status,origin) VALUES
    ('f7abf851-bbca-47dc-a1e6-32800c9d2a9c','instruction','Owner page wording','feature','chat-page-document','active','manual'),
    ('8eed352c-4bd3-4f3d-b1ab-fdbe12b87bc8','instruction','Owner question','feature','meeting-record-outcome','paused','manual')`);
  await db.exec(screenGuidance);
  await db.exec(screenGuidance);
  const { rows } = await db.query<{ scope_value: string; content: string; status: string }>(
    'SELECT scope_value,content,status FROM athena_memories ORDER BY scope_value,id');
  assert.deepEqual(rows.filter(row => row.scope_value === 'meeting-record-outcome'),
    [{ scope_value: 'meeting-record-outcome', content: 'Owner question', status: 'paused' }]);
  const page = rows.filter(row => row.scope_value === 'chat-page-document');
  assert.equal(page.length, 2);
  assert.ok(page.some(row => row.content === 'Owner page wording'));
  const added = page.find(row => row.content !== 'Owner page wording');
  const grounding = whenSections(`Owner page wording\n${added?.content ?? ''}`).get('grounding') ?? '';
  assert.match(grounding, /read_open_watchlist_draft/);
  assert.match(grounding, /not evidence that a meeting took place/);
  assert.match(grounding, /do not assume they are in the saved structure/);
  assert.equal(rows.filter(row => row.scope_value === 'diagram-ask-about-element').length, 1);
});

test('podcast script guidance seeds missing entries without overriding owner settings', async t => {
  const db = await createDatabase();
  t.after(() => db.close());
  await db.exec(`INSERT INTO athena_memories (id,kind,content,scope_type,scope_value,status,origin)
    VALUES ('f7abf851-bbca-47dc-a1e6-32800c9d2a9c','instruction','Owner wording','feature','podcast-topic-opening','paused','manual')`);
  await db.exec(podcastGuidance);
  await db.exec(podcastGuidance);
  const { rows } = await db.query<{ scope_value: string; status: string; content: string }>(
    'SELECT scope_value,status,content FROM athena_memories ORDER BY scope_value');
  assert.equal(rows.length, 9);
  assert.deepEqual(rows.find(row => row.scope_value === 'podcast-topic-opening'),
    { scope_value: 'podcast-topic-opening', status: 'paused', content: 'Owner wording' });
  assert.ok(rows.every(row => row.content.trim().length > 0));
});

test('Design recovery guidance preserves existing settings and does not duplicate seeds', async t => {
  const db = await createDatabase();
  t.after(() => db.close());
  await db.exec(`INSERT INTO athena_memories (id,kind,content,scope_type,scope_value,status,origin)
    VALUES ('f7abf851-bbca-47dc-a1e6-32800c9d2a9c','instruction','Owner wording','feature','design-spec-safety','paused','manual')`);
  await db.exec(designGuidance);
  await db.exec(designGuidance);
  const { rows } = await db.query<{ scope_value: string; status: string; content: string }>(
    'SELECT scope_value,status,content FROM athena_memories ORDER BY scope_value');
  assert.equal(rows.length, 14);
  assert.deepEqual(rows.find(row => row.scope_value === 'design-spec-safety'),
    { scope_value: 'design-spec-safety', status: 'paused', content: 'Owner wording' });
  assert.ok(rows.every(row => row.content.trim().length > 0));
});

test('routing guidance seeds all settings without changing existing or paused settings', async t => {
  const db = await createDatabase();
  t.after(() => db.close());
  await db.exec(`INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
    VALUES ('f7abf851-bbca-47dc-a1e6-32800c9d2a9c','instruction','Owner wording','feature','routing-authorises-edit','paused','manual')`);
  await db.exec(routingGuidance);
  await db.exec(routingGuidance);
  const { rows } = await db.query<{ scope_value: string; status: string; content: string }>(
    `SELECT scope_value, status, content FROM athena_memories ORDER BY scope_value`);
  assert.deepEqual(rows.map(row => row.scope_value), ROUTING_PROMPTS.map(item => item.id).sort());
  assert.deepEqual(rows.find(row => row.scope_value === 'routing-authorises-edit'),
    { scope_value: 'routing-authorises-edit', status: 'paused', content: 'Owner wording' });
  assert.ok(rows.every(row => row.content.trim().length > 0));
});

test('dialogue guidance seeds every runtime prompt without overriding custom or paused settings', async t => {
  const db = await createDatabase();
  t.after(() => db.close());
  await db.exec(`INSERT INTO athena_memories (id,kind,content,scope_type,scope_value,status,origin)
    VALUES ('f7abf851-bbca-47dc-a1e6-32800c9d2a9c','instruction','Owner wording','feature','dialogue-mode-deliver','paused','manual')`);
  await db.exec(dialogueGuidance);
  await db.exec(dialogueGuidance);
  const { rows } = await db.query<{ scope_value: string; status: string; content: string }>(
    'SELECT scope_value,status,content FROM athena_memories ORDER BY scope_value');
  assert.deepEqual(rows.map(row => row.scope_value), DIALOGUE_PROMPTS.map(item => item.id).sort());
  assert.deepEqual(rows.find(row => row.scope_value === 'dialogue-mode-deliver'),
    { scope_value: 'dialogue-mode-deliver', status: 'paused', content: 'Owner wording' });
  assert.ok(rows.every(row => row.content.trim().length > 0));
});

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
