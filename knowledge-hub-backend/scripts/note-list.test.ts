import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { getDb } from '../src/db/db.js';
import { notesRouter } from '../src/routes/notes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { archiveNote } from '../src/services/noteRecords.js';
import { persistNoteIndexPayload, syncNoteNode } from '../src/services/noteIndexing.js';

test('failed mirror removal rolls back archive; a late render cannot republish archived or superseded writing', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`CREATE TABLE notes(id text PRIMARY KEY, content text, status text, project_id text, updated_at timestamptz);
    INSERT INTO notes VALUES ('n1','original','active',NULL,now());
    CREATE TABLE content_items(source text, source_id text PRIMARY KEY, body text);
    INSERT INTO content_items VALUES ('note','n1','original');
    CREATE TABLE lock_mirror(id text REFERENCES content_items(source_id));
    INSERT INTO lock_mirror VALUES ('n1');`);
  const pool = getDb();
  t.mock.method(pool, 'connect', async () => ({
    query: async (sql: string, values?: unknown[]) => {
      const result = await db.query(sql, values);
      return { ...result, rowCount: result.affectedRows };
    },
    release() {},
  }));
  await assert.rejects(archiveNote(pool, 'n1'), /foreign key/i);
  assert.deepEqual((await db.query('SELECT status, content FROM notes')).rows, [{ status: 'active', content: 'original' }]);
  assert.deepEqual((await db.query('SELECT body FROM content_items')).rows, [{ body: 'original' }]);
  const note = { id: 'n1', content: 'original', updatedAt: new Date().toISOString() };
  const payload = { source: 'note' as const, sourceId: note.id, title: 'Title', summary: '', body: note.content,
    projectContext: 'personal', publishedAt: note.updatedAt, url: '/think?noteId=n1', tags: [], metadata: {} };
  await assert.rejects(persistNoteIndexPayload(pool, note, { ...payload, projectContext: 'different' }), /Mismatched/);
  const graph = { ...note, id: '11111111-1111-4111-8111-111111111111', content: '{"title":"Current"}' };
  await db.exec(`CREATE TABLE nodes(id serial PRIMARY KEY, ref_id text, ref_type text, title text, tags text[],
      updated_at timestamptz DEFAULT now(), UNIQUE(ref_id,ref_type));
    CREATE TABLE tags(id text PRIMARY KEY, name text, slug text, parent_id text, colour text, role text, project_id text);
    CREATE TABLE note_tags(note_id text, tag_id text, source text);
    INSERT INTO tags(id,name) VALUES ('tag','Filing');`);
  await db.query("INSERT INTO notes VALUES ($1,$2,'active',NULL,now())", [graph.id, graph.content]);
  await db.query("INSERT INTO note_tags VALUES ($1,'tag','manual')", [graph.id]);
  assert.equal(await syncNoteNode(pool, graph), true);
  await db.exec(`ALTER TABLE content_items ADD COLUMN id serial, ADD COLUMN title text, ADD COLUMN summary text,
    ADD COLUMN published_at timestamptz, ADD COLUMN url text, ADD COLUMN project_context text,
    ADD COLUMN metadata jsonb, ADD COLUMN tags text[], ADD COLUMN foundry_indexed_at timestamptz,
    ADD COLUMN updated_at timestamptz DEFAULT now(), ADD UNIQUE(source,source_id);
    CREATE TABLE note_github_publications(repo text,path text);`);
  const rendered = { ...payload, sourceId: graph.id, body: 'Graph text', tags: ['Old'],
    metadata: { noteId: graph.id, taxonomyTagIds: ['removed'] } };
  assert.equal(await persistNoteIndexPayload(pool, graph, rendered), true);
  assert.deepEqual((await db.query("SELECT tags,metadata->'taxonomyTagIds' AS ids FROM content_items WHERE source_id=$1", [graph.id])).rows,
    [{ tags: ['Filing'], ids: ['tag'] }]);
  for (const statement of ["SET project_id='new'", "SET project_id=NULL, content='new'", "SET content='original', status='archived'"]) {
    await db.query(`UPDATE notes ${statement}`);
    assert.equal(await persistNoteIndexPayload(pool, note, payload), false);
    if (statement.includes('archived')) await db.query('UPDATE notes SET content=$2 WHERE id=$1', [graph.id, graph.content]);
    await db.query("UPDATE nodes SET title='Later'");
    assert.equal(await syncNoteNode(pool, graph), false);
    assert.deepEqual((await db.query('SELECT title,tags FROM nodes')).rows, [{ title: 'Later', tags: ['Filing'] }]);
  }
  assert.deepEqual((await db.query("SELECT body FROM content_items WHERE source_id='n1'")).rows, [{ body: 'original' }]);
});

test('note summaries exhaust stable pages and filter saved writing, types and explicit/legacy project scopes', async () => {
  const db = new PGlite();
  const parent = '11111111-1111-4111-8111-111111111111';
  const child = '22222222-2222-4222-8222-222222222222';
  const extra = '33333333-3333-4333-8333-333333333333';
  const otherChild = '44444444-4444-4444-8444-444444444444';
  const id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  const writing = (title: string, type = 'note', text = 'Body') => JSON.stringify({
    title, contentType: type, contentJson: JSON.stringify([{ type: 'paragraph', content: [{ text }] }]),
  });
  await db.exec(`CREATE TABLE notes (
    id UUID PRIMARY KEY, content TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT '2026-10-01',
    updated_at TIMESTAMPTZ DEFAULT '2026-10-02',
    linked_items TEXT[] DEFAULT '{}', status TEXT DEFAULT 'active', project_id TEXT, revision INTEGER DEFAULT 1);
    CREATE TABLE tags (id UUID PRIMARY KEY, parent_id UUID);
    CREATE TABLE note_tags (note_id UUID REFERENCES notes(id), tag_id UUID REFERENCES tags(id),
      PRIMARY KEY(note_id,tag_id));
    CREATE TABLE podcast_episodes (note_id UUID PRIMARY KEY REFERENCES notes(id),
      show_notes_note_id UUID REFERENCES notes(id), script_note_id UUID REFERENCES notes(id));`);
  const migration = await readFile(new URL('../src/db/migrations/064_note_list_metadata.sql', import.meta.url), 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(await readFile(new URL('../src/db/migrations/060_note_history.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../src/db/migrations/061_note_github_publications.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../src/db/migrations/158_note_version_task_audit.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../src/db/migrations/200_note_demo_manifest.sql', import.meta.url), 'utf8'));
  await db.query('INSERT INTO tags VALUES ($1,NULL),($2,$1),($3,NULL)', [parent, child, extra]);
  await db.query('INSERT INTO tags VALUES ($1,$2)', [otherChild, parent]);
  for (let i = 0; i < 105; i++) {
    await db.query('INSERT INTO notes (id,content,project_id) VALUES ($1,$2,$3)',
      [id(i), writing(`Title ${String(i).padStart(3, '0')}`, i === 104 ? 'blog' : 'note',
        i === 104 ? 'Hidden needle and 50%_literal' : 'Body'), 'alpha']);
  }
  await db.query('INSERT INTO notes (id,content) VALUES ($1,$2),($3,$4),($5,$6)',
    [id(105), writing('Legacy alpha'), id(106), 'Plain legacy text', id(108),
      JSON.stringify([{ type: 'heading', content: [] }, { type: 'heading', content: [{ text: 'Ignored second heading' }] },
        { type: 'paragraph', content: [{ text: 'Paragraph ' }, { text: 'fallback' }] }])]);
  await db.query('INSERT INTO notes (id,content,project_id) VALUES ($1,$2,$3)', [id(107), writing('Explicit beta'), 'beta']);
  await db.query("INSERT INTO notes (id,content,status) VALUES ($1,$2,'archived')", [id(109), writing('Archived needle')]);
  await db.query('INSERT INTO note_tags VALUES ($1,$2),($1,$3),($4,$2),($5,$2)',
    [id(104), child, extra, id(105), id(107)]);
  await db.query('INSERT INTO note_tags VALUES ($1,$2)', [id(105), otherChild]);

  const pool = getDb();
  const databaseListRows: Record<string, unknown>[][] = [];
  const query = mock.method(pool, 'query', async (sql: string, values?: unknown[]) => {
    const result = await db.query<Record<string, unknown>>(sql, values);
    if (sql.includes(' AS taxonomy_tag_ids')) databaseListRows.push(result.rows);
    return result;
  });
  const connect = mock.method(pool, 'connect', async () => ({ query: (sql: string, values?: unknown[]) => db.query(sql, values), release() {} }));
  let queuedIndexing = 0;
  const originalTimeout = globalThis.setTimeout;
  const timers = mock.method(globalThis, 'setTimeout', (callback: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    if (delay === 30_000) {
      queuedIndexing++;
      return originalTimeout(() => undefined, 0);
    }
    return originalTimeout(callback, delay, ...args);
  });
  const app = express();
  app.use(express.json());
  app.use('/api/notes', notesRouter);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => { server.once('listening', resolve); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  type Page = { items: { id: string; title: string; contentType: string; preview: string; content?: string; taxonomyTagIds: string[] }[];
    total: number; page: number; hasMore: boolean };
  const read = async (params = ''): Promise<Page> => {
    databaseListRows.length = 0;
    const response = await fetch(`http://127.0.0.1:${address.port}/api/notes?view=summary&pageSize=100&${params}`);
    assert.equal(response.status, 200);
    const envelope = await response.json() as { success: boolean; data: Page };
    assert.equal(envelope.success, true);
    assert.equal(databaseListRows.length, 1);
    for (const row of databaseListRows[0]!) {
      assert.deepEqual(Object.keys(row).sort(),
        ['id', 'created_at', 'updated_at', 'project_id', 'taxonomy_tag_ids', 'preview', 'list_metadata'].sort(),
        'summary queries must transfer only fields used to build the list');
      assert.equal(typeof row.preview, 'string');
      assert.ok([...String(row.preview)].length <= 200, 'the database preview itself must be bounded');
    }
    return envelope.data;
  };
  try {
    for (const sort of ['modified', 'created', 'title']) {
      const first = await read(`sort=${sort}`);
      const second = await read(`sort=${sort}&page=2`);
      assert.equal(first.total, 109);
      assert.equal(first.items.length, 100);
      assert.equal(first.hasMore, true);
      assert.equal(second.items.length, 9);
      assert.equal(second.hasMore, false);
      assert.equal(new Set([...first.items, ...second.items].map((item) => item.id)).size, 109);
      assert.deepEqual((await read(`sort=${sort}`)).items, first.items);
      assert.ok(first.items.every((item) => !('content' in item)), 'summary pages must not expose full bodies');
    }
    assert.deepEqual((await read('q=needle')).items.map((item) => item.id), [id(104)]);
    assert.equal((await read('q=50%25_literal')).total, 1, 'wildcards must be literal');
    assert.equal((await read('q=%27%20OR%201%3D1%20--')).total, 0);
    assert.deepEqual((await read('contentType=blog')).items.map((item) => item.id), [id(104)]);
    assert.equal((await read('projectId=alpha')).total, 105);
    assert.equal((await read(`projectId=alpha&projectTagIds=${child}`)).total, 106);
    assert.equal((await read(`projectId=other-legacy&projectTagIds=${otherChild}`)).total, 0,
      'legacy project resolution must use the same first child tag as the displayed list');
    assert.deepEqual((await read(`projectId=beta&projectTagIds=${child}`)).items.map((item) => item.id),
      [id(107), id(105)]);
    assert.equal((await read('projectId=__none__')).total, 2);
    const archived = await read('status=archived&sort=modified');
    assert.equal(archived.total, 1);
    assert.deepEqual(archived.items.map(item => item.id), [id(109)]);
    const hidden = await fetch(`http://127.0.0.1:${address.port}/api/notes/${id(109)}`);
    assert.equal(hidden.status, 404, 'Normal deep links cannot open archived writing');
    const preview = await fetch(`http://127.0.0.1:${address.port}/api/notes/${id(109)}?status=archived`);
    assert.equal(preview.status, 200);
    for (const [route, payload] of [
      ['bad-id/restore-archive', { expectedRevision: 1 }],
      [`${id(109)}/restore-archive`, { expectedRevision: -1 }],
      ['bad-id/recover-draft', { expectedRevision: 1, writing: JSON.parse(writing('Local')) }],
      [`${id(0)}/recover-draft`, { writing: JSON.parse(writing('Local')) }],
      [`${id(0)}/recover-draft`, { expectedRevision: 1, writing: [] }],
      [`${id(0)}/recover-draft`, { expectedRevision: 1, writing: { contentJson: '[]' } }],
      [`${id(0)}/recover-draft`, { expectedRevision: 1, writing: { title: 'Local', contentType: 'note', contentJson: '{}' } }],
    ] as const) {
      const response: Response = await fetch(`http://127.0.0.1:${address.port}/api/notes/${route}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      assert.equal(response.status, 422, `Recovery uses the existing validation envelope: ${route}`);
    }
    assert.equal((await read(`tagIds=${child},${extra}`)).total, 3, 'multiple matching tags must not duplicate rows');
    await db.query('UPDATE notes SET content=$2 WHERE id=$1', [id(105), JSON.stringify({
      title: 'Legacy alpha', contentType: 'note', contentJson: JSON.stringify([{ type: 'paragraph',
        content: [{ type: 'text', text: 'Folder passage', styles: { important: parent } }] }]),
    })]);
    for (const [tag, expectedCount] of [[child, 1], [extra, 0]] as const) {
      const response: Response = await fetch(`http://127.0.0.1:${address.port}/api/notes/passage-tags/search?q=Folder&tagIds=${tag}`);
      assert.equal(response.status, 200);
      assert.equal((await response.json() as { data: { items: unknown[] } }).data.items.length, expectedCount,
        'Passage hits obey the same explicit taxonomy filter');
    }
    assert.equal((await fetch(`http://127.0.0.1:${address.port}/api/notes/passage-tags/search?q=Folder&tagIds=invalid`)).status, 422);
    assert.equal((await read(`projectId=alpha&projectTagIds=${child}&tagIds=${child}&contentType=blog&q=needle`)).total, 1);
    assert.equal((await read('q=Plain%20legacy')).items[0]?.title, 'Untitled');
    assert.equal((await read('q=Ignored%20second%20heading')).items[0]?.title, 'Untitled');
    const metadata = await db.query<{ metadata: { title: string; contentType: string } }>(
      'SELECT note_list_metadata($1) AS metadata', [writing('Wrapped title', 'article', 'Nested text')]);
    assert.deepEqual(metadata.rows[0]?.metadata, { title: 'Wrapped title', contentType: 'article' });
    for (const params of ['page=NaN', 'page=-1', 'page=1.5', 'pageSize=0', 'page=9007199254740991',
      'sort=invalid', 'tagIds=invalid', 'projectTagIds=invalid', 'q=a&q=b', 'status=all', 'status=active&status=archived', 'structure=invalid']) {
      const response: Response = await fetch(`http://127.0.0.1:${address.port}/api/notes?${params}`);
      assert.ok(response.status >= 400 && response.status < 500, params);
      assert.equal((await response.json() as { success: boolean }).success, false);
    }
    const post = async (route: string, payload: unknown) => {
      const response = await fetch(`http://127.0.0.1:${address.port}/api/notes/${route}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      return { status: response.status, body: await response.json() as { success: boolean; data: { revision?: number; content?: string; projectId?: string; restored?: boolean; note?: { revision: number } } } };
    };
    const exactWriting = JSON.parse(writing('Recovered route', 'note', 'Exact rich route body')) as { title: string; contentType: string; contentJson: string };
    const recovered = await post(`${id(0)}/recover-draft`, { expectedRevision: 1, writing: exactWriting });
    assert.equal(recovered.status, 200);
    assert.equal(recovered.body.success, true);
    assert.equal(recovered.body.data.revision, 2);
    assert.equal(recovered.body.data.projectId, 'alpha');
    assert.equal(JSON.parse(recovered.body.data.content!).contentJson, exactWriting.contentJson);
    const checkpoint = await db.query<{ reason: string; writing: { title: string } }>('SELECT reason,writing FROM note_versions WHERE note_id = $1', [id(0)]);
    assert.equal(checkpoint.rows[0]?.reason, 'before_restore');
    assert.equal(checkpoint.rows[0]?.writing.title, 'Title 000');
    const staleRecovery = await post(`${id(0)}/recover-draft`, { expectedRevision: 1, writing: exactWriting });
    assert.equal(staleRecovery.status, 409);
    const restoredArchive = await post(`${id(109)}/restore-archive`, { expectedRevision: 1 });
    assert.equal(restoredArchive.status, 200);
    assert.equal(restoredArchive.body.data.restored, true);
    assert.equal(restoredArchive.body.data.note?.revision, 2);
    const repeatedArchive = await post(`${id(109)}/restore-archive`, { expectedRevision: 1 });
    assert.equal(repeatedArchive.status, 200);
    assert.equal(repeatedArchive.body.data.restored, false);
    assert.equal(repeatedArchive.body.data.note?.revision, 2);
    assert.equal(queuedIndexing, 2, 'Only accepted writing recovery and actual archive transition queue normal indexing; fixture callbacks never execute.');
    assert.equal((await read('status=archived')).total, 0);

    await db.query('INSERT INTO notes(id,content) VALUES($1,$2),($3,$4),($5,$6)', [
      id(120), writing('Podcast episode', 'podcast-episode'),
      id(121), writing('Owned show notes', 'podcast-show-notes', 'Episode-owned reference content'),
      id(122), writing('Owned script', 'podcast-script', 'Episode-owned script content'),
    ]);
    await db.query('INSERT INTO podcast_episodes VALUES($1,$2,$3)', [id(120), id(121), id(122)]);
    assert.deepEqual((await read('q=Episode-owned')).items.map(item => item.id), [id(120)]);
    assert.equal((await read('contentType=podcast-show-notes')).total, 0);
    assert.equal((await read('contentType=podcast-script')).total, 0);
    const owned = await fetch(`http://127.0.0.1:${address.port}/api/notes/${id(121)}`);
    assert.equal(owned.status, 200, 'The episode editor can still load its owned show notes');

    await db.exec(`
      CREATE TABLE designs(id UUID PRIMARY KEY,parent_note_id UUID,source_note_id UUID,source_use_case_id UUID);
      CREATE TABLE design_assets(design_id UUID,source_type TEXT,source_id TEXT,role TEXT,excluded BOOLEAN,
        PRIMARY KEY(design_id,source_type,source_id));
      CREATE TABLE note_links(source_note_id UUID,target_note_id UUID);
      CREATE TABLE use_cases(id UUID PRIMARY KEY,spec_note_id UUID);
      CREATE TABLE use_case_sources(use_case_id UUID,source_type TEXT,source_id TEXT);
    `);
    await db.query('INSERT INTO notes(id,content) VALUES($1,$2),($3,$4)', [
      id(110), writing('Publishing package', 'design'), id(111), writing('Second package', 'design'),
    ]);
    await db.query('UPDATE notes SET content=$2 WHERE id=$1', [id(104), writing('Title 104', 'spec', 'Hidden needle and 50%_literal')]);
    await db.query('UPDATE notes SET content=$2 WHERE id=$1', [id(105), writing('Legacy alpha', 'architecture')]);
    await db.query('INSERT INTO notes(id,content) VALUES($1,$2),($3,$4)', [
      id(112), writing('Digital Steward', 'note', 'Shared governance reference'),
      id(113), writing('Reference specification', 'spec', 'Reference-only document'),
    ]);
    await db.query('INSERT INTO designs VALUES($1,$1,$2,NULL),($3,$3,NULL,$3)', [id(110), id(104), id(111)]);
    await db.query('INSERT INTO note_links VALUES($1,$2),($1,$3),($1,$4)', [id(104), id(105), id(112), id(113)]);
    await db.query("INSERT INTO design_assets VALUES($1,'note',$2,'use_case',false),($1,'note',$3,'reference',false),($4,'note',$5,'reference',false)",
      [id(110), id(106), id(113), id(111), id(112)]);
    await db.query('INSERT INTO use_cases VALUES($1,$2)', [id(111), id(107)]);
    await db.query("INSERT INTO use_case_sources VALUES($1,'note',$2),($1,'note',$3)", [id(111), id(104), id(112)]);
    const flat = await read();
    const grouped = await read('structure=designs');
    const secondPage = await read('structure=designs&page=2');
    const groupedIds = [...grouped.items, ...secondPage.items].map(item => item.id);
    assert.deepEqual((await read('structure=designs&q=Episode-owned')).items.map(item => item.id), [id(120)]);
    assert.ok(!groupedIds.includes(id(121)) && !groupedIds.includes(id(122)));
    assert.equal(flat.total - grouped.total, 4, 'Count distinct originals, including shared memberships, before pagination');
    for (const hiddenId of [104, 105, 106, 107]) assert.ok(!groupedIds.includes(id(hiddenId)));
    for (const visibleId of [108, 110, 111, 112, 113]) assert.ok(groupedIds.includes(id(visibleId)));
    assert.equal(new Set(groupedIds).size, grouped.total);
    assert.deepEqual(new Set((await read(`structure=designs&tagIds=${child},${extra}`)).items.map(item => item.id)),
      new Set([id(110), id(111)]), 'Tagged Design members appear through their grouped parents, once each');
    await db.query('INSERT INTO note_tags VALUES($1,$2)', [id(121), extra]);
    assert.deepEqual(new Set((await read(`structure=designs&tagIds=${extra}`)).items.map(item => item.id)),
      new Set([id(110), id(111), id(120)]), 'Episode-owned note tags surface the episode rather than hidden child notes');
    assert.equal(secondPage.hasMore, false);
    assert.deepEqual(new Set((await read('structure=designs&q=needle')).items.map(item => item.id)),
      new Set([id(109), id(110), id(111)]), 'Search linked bodies returns their parents, while standalone matches remain visible');
    assert.deepEqual((await read('structure=designs&q=Digital%20Steward')).items.map(item => item.id), [id(112)],
      'A shared reference returns its own note, not the Designs that mention it');
    assert.deepEqual((await read('structure=designs&q=Reference-only&contentType=spec')).items.map(item => item.id), [id(113)],
      'An explicit reference role overrides the inferred document role');
    await db.query("INSERT INTO design_assets VALUES($1,'note',$2,'architecture',true)", [id(110), id(105)]);
    assert.equal((await read('structure=designs')).total, grouped.total + 1, 'Explicit exclusions override inherited links');
    await db.query("UPDATE notes SET status='archived' WHERE id=$1", [id(110)]);
    assert.ok((await read('structure=designs&q=Plain%20legacy')).items.some(item => item.id === id(106)),
      'Archiving a Design reveals originals that have no other active parent');
    await db.query('UPDATE notes SET content=$2 WHERE id=$1', [id(111), writing('No longer a Design')]);
    assert.ok((await read('structure=designs&q=needle')).items.some(item => item.id === id(104)),
      'Retyping the last parent reveals the shared original');
    assert.equal((await fetch(`http://127.0.0.1:${address.port}/api/notes/${id(104)}`)).status, 200,
      'Grouping never removes direct access to an original');

    await db.exec(`CREATE TABLE task_assistance (result_note_id UUID, proposal JSONB);
      CREATE TABLE email_drafts (note_id UUID PRIMARY KEY, task_id TEXT);`);
    const emailMigration = await readFile(new URL('../src/db/migrations/136_task_generated_email_drafts.sql', import.meta.url), 'utf8');
    await db.exec(emailMigration);
    await db.exec(emailMigration);
    for (const [index, title, type] of [
      [130, 'Email draft: existing Hermes result', 'note'],
      [131, 'Email draft: new process result', 'email-draft'],
      [132, 'Email draft: deliberately created in Think', 'email-draft'],
      [133, 'Email draft: ordinary note title', 'note'],
      [134, 'Research: retained task findings', 'research'],
    ] as const) {
      await db.query('INSERT INTO notes(id,content) VALUES($1,$2)', [id(index), writing(title, type, 'Shared email-list search text')]);
    }
    await db.query("INSERT INTO task_assistance VALUES($1,'{\"kind\":\"email\"}'),($2,'{\"kind\":\"research\"}')", [id(130), id(134)]);
    await db.query("INSERT INTO email_drafts(note_id,task_id,task_generated) VALUES($1,'task-1',true),($2,'task-1',false)", [id(131), id(132)]);
    const emailList = await read('structure=designs&excludeTaskEmails=true&q=Shared%20email-list');
    assert.equal(emailList.total, 2, 'Think filters drafts before pagination and counts');
    assert.deepEqual(new Set(emailList.items.map(item => item.id)), new Set([id(133), id(134)]),
      'Drafts live in Plan > Drafts; ordinary notes and research stay in Think');
    assert.equal((await read('q=Shared%20email-list')).total, 5, 'Unfiltered retrieval remains available to Athena');
    assert.equal((await read('excludeTaskEmails=false&q=Shared%20email-list')).total, 5);
    const filteredPages = [await read('structure=designs&excludeTaskEmails=true'), await read('structure=designs&excludeTaskEmails=true&page=2')];
    const filteredIds = filteredPages.flatMap(page => page.items.map(item => item.id));
    assert.equal(new Set(filteredIds).size, filteredPages[0]!.total, 'Filtered pages exhaust the same count without duplicates');
    assert.ok(!filteredIds.includes(id(130)) && !filteredIds.includes(id(131)));
    assert.equal(filteredPages[1]!.hasMore, false);
    for (const index of [130, 131]) {
      const response: Response = await fetch(`http://127.0.0.1:${address.port}/api/notes/${id(index)}`);
      assert.equal(response.status, 200, 'Task links and the normal editor still retrieve full writing');
      const result = await response.json() as { data: { content: string; revision: number } };
      assert.equal(result.data.revision, 1);
      assert.match(result.data.content, /Shared email-list search text/);
    }
    await db.query("UPDATE notes SET status='archived' WHERE id=$1", [id(130)]);
    assert.deepEqual((await read('status=archived&excludeTaskEmails=true&q=Shared%20email-list')).items.map(item => item.id), [id(130)],
      'Recovery lists must retain generated drafts');
    const emoji = '\u{1F600}';
    const longBody = `${'Saved evidence '.repeat(30)}${emoji.repeat(150)}`;
    await db.query('INSERT INTO notes(id,content) VALUES($1,$2)', [id(140), JSON.stringify({
      title: 'Large source-backed Design', contentType: 'design', contentJson: JSON.stringify([
        { type: 'heading', content: [{ text: 'Large source-backed Design' }], children: [
          { type: 'paragraph', content: [{ text: '\tLarge source-backed Design\u00a0' }] },
          { type: 'paragraph', content: [{ text: 'First ' }, { text: 'requirement' }], children: [
            { type: 'paragraph', content: [{ text: 'Nested evidence' }] },
          ] },
        ] },
        { type: 'image', props: { url: `data:image/png;base64,${'a'.repeat(300_000)}` } },
        { type: 'paragraph', content: [{ text: longBody }] },
      ]),
    })]);
    const large = await read('structure=designs&q=Large%20source-backed');
    assert.equal(large.total, 1);
    assert.equal(large.items[0]?.preview,
      `First requirement\nNested evidence\n${longBody}`.slice(0, 200),
      'nested preview ordering and repeated-title removal survive the bounded database projection');
    const complete = await fetch(`http://127.0.0.1:${address.port}/api/notes?pageSize=1&q=Large%20source-backed`);
    assert.equal(complete.status, 200);
    const completeBody = await complete.json() as { data: { items: { content: string }[] } };
    assert.ok(completeBody.data.items[0]?.content.includes('a'.repeat(300_000)),
      'full-note retrieval still supplies the complete saved body and embedded media');
    const fullRow = databaseListRows.at(-1)?.[0];
    assert.ok(fullRow && !('list_metadata' in fullRow) && !('preview' in fullRow) && !('tags' in fullRow),
      'full-note queries must not compute unused summaries or return retired tags');
    await db.query('UPDATE notes SET content=$2 WHERE id=$1', [id(140), JSON.stringify({
      title: 'Large source-backed Design', contentType: 'design', contentJson: JSON.stringify([
        { type: 'paragraph', content: [{ text: emoji.repeat(150) }] },
      ]),
    })]);
    assert.equal((await read('structure=designs&q=Large%20source-backed')).items[0]?.preview,
      emoji.repeat(150).slice(0, 200), 'the public preview retains its existing JavaScript character limit');
    await db.query('UPDATE notes SET content=$2 WHERE id=$1', [id(140),
      JSON.stringify({ title: 'Large source-backed Design', contentType: 'design', contentJson: 'not valid JSON' })]);
    assert.equal((await read('structure=designs&q=Large%20source-backed')).items[0]?.preview, '',
      'malformed legacy bodies remain listable without failing the whole sidebar');
    const invalidEmailFilter = await fetch(`http://127.0.0.1:${address.port}/api/notes?excludeTaskEmails=invalid`);
    assert.equal(invalidEmailFilter.status, 422);
  } finally {
    query.mock.restore();
    connect.mock.restore();
    timers.mock.restore();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await db.close();
  }
});
