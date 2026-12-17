import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { getDb } from '../src/db/db.js';
import { applyNamedReferences, linkNamedReferences, findLinkTargets, noteBacklinks, resolveNoteLinks, suggestLinkTargets, isDistinctiveLinkTitle } from '../src/services/noteLinks.js';
import { noteLinksRouter } from '../src/routes/noteLinks.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { noteMarkdown } from '../src/services/noteMarkdown.js';
import { renderNoteAsText } from '../src/services/noteTextService.js';
import { decideNoteName, groundedNames, noteNames } from '../src/ai/noteNames.js';
import { getFoundryClient } from '../src/ai/foundryClient.js';
import { writeNoteInTransaction } from '../src/services/noteVersionService.js';
import { insertNoteRecord } from '../src/services/noteRecords.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const mention = (n: number) => ({ type: 'noteMention', props: { noteId: id(n) } });
const writing = (title: string, content: unknown[]) => JSON.stringify({
  title, contentType: 'note', contentJson: JSON.stringify(content),
});

test('transactional creation returns the stored linked text before any post-commit work can run', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`CREATE TABLE notes (id uuid PRIMARY KEY, content text, project_id text,
    created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
    linked_items text[] DEFAULT '{}', status text DEFAULT 'active')`);
  const pool = getDb();
  const outside = t.mock.method(pool, 'query', async () => assert.fail('creation escaped the caller transaction'));
  t.mock.method(pool, 'connect', async () => ({
    query: (sql: string, args?: unknown[]) => sql.includes('WITH targets AS') ? { rows: [
      { type: 'person', id: id(1), title: 'Alex Stone', title_count: 1 },
      { type: 'company', id: id(2), title: 'Blue Rock', title_count: 1 },
    ] } : db.query(sql, args),
    release() {},
  }));
  const client = await pool.connect();
  const afterCommit: Array<() => void> = [];
  await client.query('BEGIN');
  try {
    const content = writing('Meeting', [{ id: 'speaker', type: 'paragraph', content: 'Alex Stone met Blue Rock and Unknown Name.' }]);
    const pending = { client, afterCommit };
    const { note, created } = await insertNoteRecord(pool, { content, projectId: ' alpha ' }, { stableId: id(3), pending });
    assert.equal(created, true);
    assert.deepEqual((await db.query('SELECT id, content, project_id FROM notes')).rows,
      [{ id: id(3), content: note.content, project_id: 'alpha' }]);
    const saved = JSON.parse(note.content) as { contentJson: string; namedLinkVersion: number };
    assert.equal(saved.namedLinkVersion, 1);
    assert.equal(saved.contentJson.match(/entityMention/g)?.length, 2);
    assert.ok(saved.contentJson.includes(id(1)) && saved.contentJson.includes(id(2)));
    assert.match(saved.contentJson, /Unknown Name/);
    assert.equal(afterCommit.length, 1);
    const edited = writing('Edited since creation', []);
    await client.query('UPDATE notes SET content=$2 WHERE id=$1', [note.id, edited]);
    await client.query(`CREATE FUNCTION reject_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Unexpected retry write'; END; $$`);
    await client.query('CREATE TRIGGER prevent_retry BEFORE UPDATE ON notes FOR EACH ROW EXECUTE FUNCTION reject_update()');
    const retry = await insertNoteRecord(pool, { content, projectId: 'beta' }, { stableId: note.id, pending });
    assert.equal(retry.created, false);
    assert.equal(retry.note.content, edited);
    assert.equal(retry.note.projectId, 'alpha');
    assert.equal(afterCommit.length, 1);
    await assert.rejects(insertNoteRecord(pool, { content: '{' }, { stableId: id(4), pending }), /malformed/);
    assert.equal(afterCommit.length, 1);
    assert.equal(outside.mock.callCount(), 0);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
  assert.deepEqual((await db.query('SELECT id FROM notes')).rows, []);
});

test('creation pass links all unique named references while preserving styles, code, nested writing and existing links', async () => {
  const target = { type: 'note' as const, id: id(1), title: 'Imagine architecture', href: `/think?noteId=${id(1)}` };
  const protectedLink = { type: 'link', href: target.href, content: [{ type: 'text', text: target.title, styles: {} }] };
  const blocks = [{ type: 'paragraph', content: [
    { type: 'text', text: 'Read Imagine ', styles: { bold: true } },
    { type: 'text', text: 'architecture today.', styles: { italic: true } },
    protectedLink,
    { type: 'text', text: 'Imagine architecture', styles: { code: true } },
  ], children: [{ type: 'paragraph', content: [{ type: 'text', text: '[[Imagine architecture]]', styles: {} }] }] }];
  const converted = applyNamedReferences(blocks, [target]);
  const linked = { type: 'noteMention', props: { noteId: target.id, originalText: target.title } };
  assert.deepEqual(converted, [{ type: 'paragraph', content: [
    { type: 'text', text: 'Read ', styles: { bold: true } }, linked,
    { type: 'text', text: ' today.', styles: { italic: true } }, protectedLink,
    { type: 'text', text: 'Imagine architecture', styles: { code: true } },
  ], children: [{ type: 'paragraph', content: [linked] }] }]);
  assert.deepEqual(applyNamedReferences(converted, [target]), converted, 'repeat passes do not duplicate links');
  assert.deepEqual(applyNamedReferences([{ type: 'codeBlock', content: [{ type: 'text', text: target.title }] }], [target]),
    [{ type: 'codeBlock', content: [{ type: 'text', text: target.title }] }]);
  const pool = getDb();
  const rows = Array.from({ length: 12 }, (_, index) => ({ type: 'note', id: id(index + 10), title: `Architecture reference ${index}`, url: null, title_count: 1 }));
  const query = mock.method(pool, 'query', async () => ({ rows }));
  try {
    const result = JSON.parse(await linkNamedReferences(pool, writing('New note', [{ type: 'paragraph',
      content: [{ type: 'text', text: rows.map(row => row.title).join('; '), styles: {} }] }]), id(90))) as { automaticNamedLinks: boolean; contentJson: string };
    assert.equal(result.automaticNamedLinks, true);
    assert.equal((result.contentJson.match(/noteMention/g) ?? []).length, 12, 'creation pass is not limited to eight suggestions');
  } finally { query.mock.restore(); }
});

test('new imports link repeated short identities, but not URLs or parts of an ambiguous longer name', async t => {
  const pool = getDb();
  const rows = ['Alex', 'Alex Smith', 'Alex Smith', 'Review'].map((title, i) => ({
    type: 'person', id: id(i + 1), title, url: null, title_count: title === 'Alex Smith' ? 2 : 1,
  }));
  t.mock.method(pool, 'query', async () => ({ rows }));
  const raw = writing('Meeting', [{ id: 'speaker', type: 'paragraph', content: 'Alex: Review ALEX and Alex Smith at https://alex.example or alex@example.org.' }]);
  const result = JSON.parse(await linkNamedReferences(pool, raw)) as { namedLinkVersion: number; contentJson: string };
  assert.equal(result.namedLinkVersion, 1);
  const blocks = JSON.parse(result.contentJson) as { id: string; content: { text?: string; props?: { originalText: string } }[] }[];
  assert.equal(blocks[0]?.id, 'speaker');
  assert.deepEqual(blocks[0]?.content.map(span => span.text ?? span.props?.originalText),
    ['Alex', ': Review ', 'ALEX', ' and Alex Smith at https://alex.example or alex@example.org.']);
  assert.deepEqual(groundedNames([{ type: 'person', name: 'Alex' }, { type: 'company', name: 'Invented' },
    { type: 'person', name: 'Alexan' }, { type: 'company', name: 'Review' }], 'Alex and Alexander: Review'), [{ type: 'person', name: 'Alex' }]);
});

test('only new notes are scanned; cached, grounded decisions are revision-checked and recorded atomically', async t => {
  const db = new PGlite();
  t.after(async () => db.close());
  await db.exec(`
    CREATE TABLE notes(id uuid PRIMARY KEY, content text, revision integer DEFAULT 0, status text DEFAULT 'active',
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), last_history_at timestamptz DEFAULT now(),
      linked_items text[] DEFAULT '{}', project_id text);
    CREATE TABLE athena_memories(id uuid PRIMARY KEY,kind text,content text,scope_type text,scope_value text,
      status text,origin text,created_at timestamptz DEFAULT now());
    CREATE TABLE companies(id uuid PRIMARY KEY,name text,description text,website text);
    CREATE TABLE projects(id text);
    CREATE TABLE company_projects(company_id uuid, project_id text);
    CREATE TABLE note_github_publications(note_id uuid,status text,error text,updated_at timestamptz);
  `);
  await db.exec(await readFile(new URL('../src/db/migrations/211_think_note_names.sql', import.meta.url), 'utf8'));
  const pool = getDb();
  const query = async (sql: string, args?: unknown[]) => {
    if (sql.includes('WITH targets AS')) {
      const names = args?.[0];
      return { rows: Array.isArray(names) && names.includes('known person')
        ? [{ type: 'person', id: id(7), title: 'Known Person' }] : [] };
    }
    if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
    const result = await db.query(sql, args);
    return { ...result, rowCount: result.affectedRows };
  };
  t.mock.method(pool, 'query', query);
  t.mock.method(pool, 'connect', async () => ({ query, release() {} }));
  const company = { type: 'company', name: 'Newco' };
  const person = { type: 'person', name: 'New Person' };
  const model = t.mock.method(getFoundryClient('note-insights'), 'chatBulk', async () =>
    JSON.stringify({ names: [company, person, person, { type: 'person', name: 'Known Person' }, { type: 'company', name: 'Absent' }] }));
  const source = { automaticNamedLinks: true, title: 'Test', contentType: 'note',
    contentJson: JSON.stringify([{ type: 'paragraph', content: 'Known Person and New Person met Newco at Newco.' }]) };
  await db.query('INSERT INTO notes(id,content) VALUES($1,$2)', [id(1), JSON.stringify(source)]);
  assert.equal(await noteNames(pool, id(1), 'ensure'), null);
  const client = await pool.connect();
  const old = await writeNoteInTransaction(client, id(1), { expectedRevision: 0, content: JSON.stringify({ ...source, namedLinkVersion: 1 }) });
  assert.equal(JSON.parse(old.note.content).namedLinkVersion, undefined);
  assert.equal(model.mock.callCount(), 0);
  await db.query('INSERT INTO notes(id,content) VALUES($1,$2)', [id(2), JSON.stringify({ ...source, namedLinkVersion: 1 })]);
  const scan = async () => {
    let result = await noteNames(pool, id(2), 'ensure');
    for (let i = 0; result?.status === 'pending' && i < 5; i++) result = await noteNames(pool, id(2), 'ensure');
    assert.ok(result && result.status === 'done');
    return { revision: result.revision, signature: result.signature, candidates: result.candidates };
  };
  const view = await scan();
  assert.deepEqual(view.candidates, [company, person]);
  await decideNoteName(pool, id(2), { ...view, ...person, action: 'dismiss' });
  assert.deepEqual((await scan()).candidates, [company]);
  assert.equal(model.mock.callCount(), 1);
  const updated = await writeNoteInTransaction(client, id(2), { expectedRevision: 0, content: JSON.stringify({
    ...source, contentJson: source.contentJson.replace('met', 'visited'),
  }) });
  assert.equal(JSON.parse(updated.note.content).namedLinkVersion, 1);
  await assert.rejects(decideNoteName(pool, id(2), { ...view, ...company, action: 'create' }), /changed/);
  assert.equal((await db.query('SELECT id FROM companies')).rows.length, 0);
  const current = await scan();
  assert.deepEqual(current.candidates, [company]);
  const savedNote = (await db.query<{ revision: number }>('SELECT revision FROM notes WHERE id=$1', [id(2)])).rows[0];
  const savedScan = (await db.query<{ revision: number; signature: string; status: string; candidates: typeof current.candidates;
    dismissed: string[] }>('SELECT revision,signature,status,candidates,dismissed FROM note_name_suggestions WHERE note_id=$1', [id(2)])).rows[0];
  assert.equal(savedNote?.revision, current.revision);
  assert.equal(savedScan?.revision, current.revision);
  assert.equal(savedScan?.signature, current.signature);
  assert.equal(savedScan?.status, 'done');
  assert.deepEqual(savedScan?.candidates, [company, person, { type: 'person', name: 'Known Person' }]);
  assert.deepEqual(savedScan?.dismissed, ['new person']);
  const result = await decideNoteName(pool, id(2), { ...current, ...company, action: 'create' });
  assert.equal((await db.query('SELECT id FROM companies')).rows.length, 1);
  assert.equal(result?.note.content.match(/entityMention/g)?.length, 2);
  assert.match(result!.note.content, /visited/);
});

test('automatically linked notes surface only ambiguous destinations for clarification', async () => {
  const pool = getDb();
  const query = mock.method(pool, 'query', async (sql: string) => ({ rows: sql.startsWith('SELECT content')
    ? [{ content: JSON.stringify({ automaticNamedLinks: true, contentJson: '[]' }) }]
    : [
      { type: 'note', id: id(1), title: 'Imagine architecture', url: null, title_count: 1 },
      { type: 'note', id: id(2), title: 'Release checklist', url: null, title_count: 2 },
      { type: 'task', id: id(3), title: 'Release checklist', url: null, title_count: 2 },
    ] }));
  try {
    const result = await suggestLinkTargets(pool, 'Imagine architecture and Release checklist', id(99));
    assert.deepEqual(result.map(item => [item.id, item.requiresClarification]), [[id(2), true], [id(3), true]]);
  } finally { query.mock.restore(); }
});

test('proactive links suppress generic and ambiguous titles without disabling manual linking', async () => {
  for (const title of ['Review', 'Summary', 'Untitled note', 'Task', '  Notes  ', 'Update', 'Spec']) {
    assert.equal(isDistinctiveLinkTitle(title), false, title);
  }
  assert.equal(isDistinctiveLinkTitle('IMAGINE'), true);
  assert.equal(isDistinctiveLinkTitle('ACME'), true);
  const pool = getDb();
  const query = mock.method(pool, 'query', async () => ({ rows: [
    { type: 'task', id: id(1), title: 'Review', url: null, title_count: 1 },
    { type: 'note', id: id(2), title: 'Imagine architecture', url: null, title_count: 1 },
    { type: 'note', id: id(3), title: 'Release checklist', url: null, title_count: 2 },
    { type: 'task', id: id(4), title: 'Release checklist', url: null, title_count: 2 },
    { type: 'project', id: 'acme', title: 'ACME', url: null, title_count: 1 },
  ] }));
  try {
    const result = await suggestLinkTargets(pool, 'Review the Imagine architecture and Release checklist for ACME.');
    assert.deepEqual(result.map(item => item.title), ['Imagine architecture', 'ACME']);
    assert.equal(result[0]?.href, `/think?noteId=${id(2)}`);
    assert.equal((await suggestLinkTargets(pool, 'xImagine architecturex')).length, 0, 'word boundaries still apply');
  } finally { query.mock.restore(); }
});

test('entity link search, atomic derived backlinks, nested content, rename/deletion and exports', async () => {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE notes(id UUID PRIMARY KEY, content TEXT, status TEXT DEFAULT 'active',
      updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE sparks(id UUID PRIMARY KEY, body TEXT, created_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE canvases(id UUID PRIMARY KEY, title TEXT, canvas_type TEXT, deleted_at TIMESTAMPTZ, updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT, lifecycle_state TEXT DEFAULT 'active', updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE tasks(id UUID PRIMARY KEY, title TEXT, archived BOOLEAN DEFAULT false, updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE content_items(id UUID PRIMARY KEY, source TEXT, title TEXT, url TEXT, published_at TIMESTAMPTZ, indexed_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE use_cases(id UUID PRIMARY KEY, title TEXT, stage TEXT DEFAULT 'candidate', updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE people(id UUID PRIMARY KEY, name TEXT, emails TEXT[] DEFAULT '{}', organisation TEXT DEFAULT '', updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE companies(id UUID PRIMARY KEY, name TEXT, updated_at TIMESTAMPTZ DEFAULT NOW());
  `);
  await db.exec(await readFile(new URL('../src/db/migrations/064_note_list_metadata.sql', import.meta.url), 'utf8'));
  const migration = await readFile(new URL('../src/db/migrations/082_note_links.sql', import.meta.url), 'utf8');
  await db.query('INSERT INTO notes(id,content) VALUES($1,$2)', [id(1), writing('Target', [])]);
  await db.query('INSERT INTO notes(id,content) VALUES($1,$2)',
    [id(2), writing('Source', [{ type: 'paragraph', content: [mention(1)] }])]);
  await db.exec(migration);
  await db.exec(migration);
  const pool = getDb();
  const query = mock.method(pool, 'query', (sql: string, values?: unknown[]) => db.query(sql, values));
  try {
    assert.equal((await noteBacklinks(pool, id(1), 0)).items[0]?.id, id(2), 'migration indexes existing references idempotently');
    await db.query('INSERT INTO sparks VALUES($1,$2,NOW())', [id(3), 'Target spark']);
    await db.query("INSERT INTO canvases(id,title,canvas_type) VALUES($1,'Target diagram','diagram'),($2,'Hidden board','brainstorm')", [id(4), id(5)]);
    await db.query("INSERT INTO projects(id,name) VALUES('target-project','Target project')");
    await db.query("INSERT INTO tasks(id,title) VALUES($1,'Target task'),($2,'Target archived task')", [id(6), id(7)]);
    await db.query('UPDATE tasks SET archived=true WHERE id=$1', [id(7)]);
    await db.query("INSERT INTO use_cases(id,title) VALUES($1,'Target use case'),($2,'Target dropped')", [id(8), id(9)]);
    await db.query("UPDATE use_cases SET stage='dropped' WHERE id=$1", [id(9)]);
    await db.query("INSERT INTO content_items(id,source,title,url) VALUES($1,'discovered-article','Target article','https://example.com/a'),($2,'email','Target email','https://example.com/b')", [id(11), id(12)]);
    const found = await findLinkTargets(pool, 'Target');
    assert.deepEqual(new Set(found.map(item => item.type)), new Set(['note', 'spark', 'diagram', 'project', 'task', 'usecase', 'article']));
    assert.ok(found.some(item => item.type === 'article' && item.href === 'https://example.com/a'), 'articles link to their source URL');
    assert.equal(found.some(item => item.title === 'Target email'), false, 'only Discover articles are link targets');
    assert.equal(found.filter(item => item.type === 'task' || item.type === 'usecase').length, 2, 'archived tasks and dropped use cases are excluded');
    assert.ok(found.some(item => item.href === `/plan?taskId=${id(6)}`));
    assert.ok(found.some(item => item.href === `/plan?view=use-cases&useCase=${id(8)}`));
    assert.ok(found.some(item => item.href === `/think?view=sparks&sparkId=${id(3)}`));
    assert.ok(found.some(item => item.href === '/projects?projectId=target-project'));
    assert.equal((await findLinkTargets(pool, '', 'note', id(1))).length, 1);
    assert.equal((await findLinkTargets(pool, 'Target', undefined, undefined, id(1))).some(item => item.id === id(1)), false);
    assert.equal((await findLinkTargets(pool, '%')).length, 0, 'SQL wildcards are literal');
    assert.equal((await findLinkTargets(pool, "' OR TRUE --")).length, 0);
    assert.equal((await suggestLinkTargets(pool, 'Read the Target project now.'))[0]?.id, 'target-project');
    await db.query("INSERT INTO tasks(id,title) VALUES($1,'Review'),($2,'Target project')", [id(40), id(41)]);
    assert.ok((await suggestLinkTargets(pool, 'Review the Target project now.'))
      .every(item => !['Review', 'Target project'].includes(item.title)), 'generic and duplicate destinations are not suggested');
    assert.equal((await findLinkTargets(pool, 'Review'))[0]?.id, id(40), 'manual search still offers generic titles');
    const nested = writing('Source', [{ type: 'table', content: { rows: [{ cells: [{ content: [mention(1), mention(1),
      { type: 'entityMention', props: { entityType: 'project', entityId: 'target-project' } }] }] }] },
      children: [{ type: 'paragraph', content: [mention(1)] }] }]);
    await db.query('UPDATE notes SET content=$2 WHERE id=$1', [id(2), nested]);
    assert.equal((await db.query('SELECT * FROM note_links')).rows.length, 1, 'nested duplicate references are one backlink');
    assert.equal((await db.query('SELECT * FROM note_entity_links')).rows.length, 1);
    await db.exec('BEGIN');
    await db.query('UPDATE notes SET content=$2 WHERE id=$1', [id(2), writing('Source', [])]);
    assert.equal((await db.query('SELECT * FROM note_links')).rows.length, 0);
    await db.exec('ROLLBACK');
    assert.equal((await db.query('SELECT * FROM note_links')).rows.length, 1, 'derived links roll back with writing');
    await db.query('UPDATE notes SET content=$2 WHERE id=$1', [id(1), writing('Renamed target', [])]);
    const plain = writing('Source', [{ type: 'paragraph', content: [{ type: 'text', text: 'See ', styles: {} }, mention(1)] }]);
    assert.ok(JSON.stringify(await resolveNoteLinks(pool, plain)).includes('Renamed target'));
    const markdown = await noteMarkdown(plain, id(2));
    assert.match(markdown, /\[Renamed target\]\(https?:\/\/[^)]+\/think\?noteId=/, 'GitHub export keeps readable, absolute deep links');
    assert.match(await renderNoteAsText(pool, plain), /See Renamed target/, 'Athena and search read resolved titles instead of dropping mentions');
    await db.query("UPDATE notes SET status='archived' WHERE id=$1", [id(2)]);
    assert.equal((await noteBacklinks(pool, id(1), 0)).items.length, 0, 'archived source notes are excluded');
    await db.query("UPDATE notes SET status='archived' WHERE id=$1", [id(1)]);
    assert.equal((await findLinkTargets(pool, '', 'note', id(1))).length, 0);
    assert.ok(JSON.stringify(await resolveNoteLinks(pool, plain)).includes('Unavailable note'));
    await db.query("UPDATE notes SET status='active' WHERE id=ANY($1::uuid[])", [[id(1), id(2)]]);
    await db.query('UPDATE notes SET content=$2 WHERE id=$1', [id(2), writing('Source', [{ type: 'paragraph', content: ['[[Renamed target]]'] }])]);
    assert.equal((await db.query('SELECT * FROM note_links')).rows.length, 0, 'pasted wiki syntax never silently creates references');
    for (let n = 10; n < 33; n++) {
      await db.query('INSERT INTO notes(id,content) VALUES($1,$2)',
        [id(n), writing(`Source ${n}`, [{ type: 'paragraph', content: [mention(1)] }])]);
    }
    const first = await noteBacklinks(pool, id(1), 0);
    const second = await noteBacklinks(pool, id(1), 20);
    assert.equal(first.items.length, 20);
    assert.equal(first.hasMore, true);
    assert.equal(second.items.length, 3);
    assert.equal(second.hasMore, false);
    assert.equal(new Set([...first.items, ...second.items].map(item => item.id)).size, 23);
    await db.query('DELETE FROM notes WHERE id=$1', [id(1)]);
    assert.equal((await db.query('SELECT * FROM note_links')).rows.length, 0);
  } finally { query.mock.restore(); await db.close(); }
});

test('link routes validate query shapes and surface failures', async () => {
  const app = express();
  app.use('/api/notes', noteLinksRouter);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => { server.once('listening', resolve); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const pool = getDb();
  const query = mock.method(pool, 'query', async () => { throw new Error('Link database unavailable'); });
  try {
    for (const route of ['link-targets?type=unknown', 'link-targets?q=a&q=b', `link-targets?q=${'a'.repeat(201)}`,
      'invalid/backlinks', `${id(1)}/backlinks?page=-1`, `${id(1)}/backlinks?page=10001`]) {
      const response: Response = await fetch(`http://127.0.0.1:${address.port}/api/notes/${route}`);
      assert.equal(response.status, 422, route);
      assert.equal((await response.json() as { success: boolean }).success, false);
    }
    const failed = await fetch(`http://127.0.0.1:${address.port}/api/notes/link-targets?q=Target`);
    assert.equal(failed.status, 500, 'lookup failures must not look like an empty successful search');
  } finally {
    query.mock.restore();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
