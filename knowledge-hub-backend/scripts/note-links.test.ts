import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test, type TestContext } from 'node:test';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { getDb } from '../src/db/db.js';
import { applyNamedReferences, linkNamedReferences, findLinkTargets, noteBacklinks, relinkChangedBlocks, resolveNoteLinks, resolveMentionLabels, suggestLinkTargets, isDistinctiveLinkTitle } from '../src/services/noteLinks.js';
import { noteLinksRouter } from '../src/routes/noteLinks.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { noteMarkdown } from '../src/services/noteMarkdown.js';
import { renderNoteAsText } from '../src/services/noteTextService.js';
import { decideNoteName, groundedNames, noteNames, resolveNoteNameTargets } from '../src/ai/noteNames.js';
import { getFoundryClient } from '../src/ai/foundryClient.js';
import { writeNoteInTransaction } from '../src/services/noteVersionService.js';
import { setOwnerProfileForTests } from '../src/config/ownerProfile.js';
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
    const migrated = writing('Script', [{ type: 'paragraph', content: [
      { type: 'text', text: 'Alex Stone', styles: { textColor: '#3ddbd9' } },
    ] }]);
    const preserved = await insertNoteRecord(pool, { content: migrated }, { stableId: id(5), pending, linkNames: false });
    assert.equal(preserved.note.content, migrated);
    assert.equal((await db.query<{ content: string }>('SELECT content FROM notes WHERE id=$1', [id(5)])).rows[0]?.content, migrated);
    assert.equal(afterCommit.length, 2);
    const edited = writing('Edited since creation', []);
    await client.query('UPDATE notes SET content=$2 WHERE id=$1', [note.id, edited]);
    await client.query(`CREATE FUNCTION reject_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Unexpected retry write'; END; $$`);
    await client.query('CREATE TRIGGER prevent_retry BEFORE UPDATE ON notes FOR EACH ROW EXECUTE FUNCTION reject_update()');
    const retry = await insertNoteRecord(pool, { content, projectId: 'beta' }, { stableId: note.id, pending });
    assert.equal(retry.created, false);
    assert.equal(retry.note.content, edited);
    assert.equal(retry.note.projectId, 'alpha');
    assert.equal(afterCommit.length, 2);
    await assert.rejects(insertNoteRecord(pool, { content: '{' }, { stableId: id(4), pending }), /malformed/);
    assert.equal(afterCommit.length, 2);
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

test('person mentions retain the original written name in exports and edit matching', async t => {
  const pool = getDb();
  const person = { type: 'entityMention', props: { entityType: 'person', entityId: id(1), originalText: 'Alex' } };
  t.mock.method(pool, 'query', async () => ({ rows: [{ type: 'person', id: id(1), title: 'Alex Owner', url: null }] }));
  const content = writing('Source', [{ type: 'paragraph', content: [person] }]);
  const blocks = await resolveNoteLinks(pool, content);
  assert.match(JSON.stringify(blocks), /"text":"Alex"/);
  assert.doesNotMatch(JSON.stringify(blocks), /Alex Owner/);
  const label = await resolveMentionLabels(pool, [person]);
  assert.equal(label(person), 'Alex');
  const excluded = await resolveMentionLabels(pool, [person], new Set([id(1)]));
  assert.equal(excluded(person), undefined);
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

test('a background edit links names in the blocks it wrote and leaves names the user had unlinked', async t => {
  const pool = getDb();
  t.mock.method(pool, 'query', async () => ({ rows: ['Contoso', 'Fabrikam'].map((title, i) => ({
    type: 'company', id: id(i + 1), title, url: null, title_count: 1 })) }));
  const paragraph = (blockId: string, text: string) => ({ id: blockId, type: 'paragraph', content: [{ type: 'text', text, styles: {} }] });
  const untouched = paragraph('untouched', 'Contoso stays plain.');
  const after = await relinkChangedBlocks(pool, { contentType: 'note',
    before: [paragraph('edited', 'Fabrikam was first.'), untouched],
    after: [paragraph('edited', 'Contoso beat Fabrikam.'), untouched] }) as { content: { type: string; text?: string; props?: { entityId?: string } }[] }[];
  assert.deepEqual(after[0]?.content.map(span => span.props?.entityId ?? span.text), [id(1), ' beat Fabrikam.']);
  assert.deepEqual(after[1], untouched);
});

async function nameSuggestionDb(t: TestContext) {
  const db = new PGlite();
  t.after(async () => db.close());
  await db.exec(`
    CREATE TABLE notes(id uuid PRIMARY KEY, content text, revision integer DEFAULT 0, status text DEFAULT 'active',
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), last_history_at timestamptz DEFAULT now(),
      linked_items text[] DEFAULT '{}', project_id text);
    CREATE TABLE athena_memories(id uuid PRIMARY KEY,kind text,content text,scope_type text,scope_value text,
      status text,origin text,created_at timestamptz DEFAULT now());
    CREATE TABLE people(id uuid PRIMARY KEY,name text NOT NULL,emails text[] NOT NULL DEFAULT '{}');
    CREATE TABLE companies(id uuid PRIMARY KEY,name text,description text,website text);
    CREATE TABLE projects(id text);
    CREATE TABLE company_projects(company_id uuid, project_id text);
    CREATE TABLE note_github_publications(note_id uuid,status text,error text,updated_at timestamptz);
  `);
  await db.exec(await readFile(new URL('../src/db/migrations/211_think_note_names.sql', import.meta.url), 'utf8'));
  await db.query("INSERT INTO people VALUES ($1, 'Known Person')", [id(7)]);
  const pool = getDb();
  const query = async (sql: string, args?: unknown[]) => {
    if (sql.includes('WITH targets AS')) {
      if (sql.includes('AS title_count')) return db.query(`SELECT 'person' AS type, id::text, name AS title, 1 AS title_count
        FROM people WHERE strpos(lower($1),lower(name)) > 0`, [args?.[0]]);
      return db.query("SELECT 'person' AS type, id::text, name AS title FROM people WHERE lower(name) = ANY($1::text[])", [args?.[0]]);
    }
    if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
    const result = await db.query(sql, args);
    return { ...result, rowCount: result.affectedRows };
  };
  t.mock.method(pool, 'query', query);
  t.mock.method(pool, 'connect', async () => ({ query, release() {} }));
  return { db, pool };
}

test('only new notes are scanned; cached, grounded decisions are revision-checked and recorded atomically', async t => {
  const { db, pool } = await nameSuggestionDb(t);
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
  const afterCreate = await noteNames(pool, id(2), 'ensure');
  assert.equal(afterCreate?.status, 'done');
  assert.equal(afterCreate?.revision, result?.note.revision);
  assert.deepEqual(afterCreate?.candidates, []);
  assert.equal(model.mock.callCount(), 2, 'only the initial writing and the changed writing need detection');
});

test('person matches prefer exact titles, then first and last names, then conservative spelling variants', async t => {
  const { db, pool } = await nameSuggestionDb(t);
  await db.query(`INSERT INTO people VALUES ($1,'Mírella Vale'), ($2,'Vale Stone'), ($3,'Known'), ($4,'Mirellas Lake')`,
    [id(2), id(3), id(4), id(5)]);
  const names = ['MIRELLA', 'Mirrela', 'Mirela', 'Mirelal', 'Vale', 'Known', 'Mirellas', 'Mirella Brown', 'Mira']
    .map(name => ({ type: 'person' as const, name }));
  const matches = await resolveNoteNameTargets(pool, id(1), [...names, { type: 'company', name: 'Stone' }]);
  assert.deepEqual(matches.map(target => [target.id, target.matchedName, target.matchKind]), [
    [id(4), undefined, undefined],
    [id(2), 'MIRELLA', 'first-name'], [id(2), 'Mirrela', 'spelling'], [id(2), 'Mirela', 'spelling'],
    [id(2), 'Mirelal', 'spelling'], [id(2), 'Vale', 'surname'], [id(3), 'Vale', 'first-name'],
    [id(5), 'Mirellas', 'first-name'],
  ]);
});

test('owner first name resolves to the owner rather than another contact, but not without a unique owner or meeting context', async t => {
  const { db, pool } = await nameSuggestionDb(t);
  setOwnerProfileForTests({ name: 'Alex Owner', firstName: 'Alex' });
  t.after(() => { setOwnerProfileForTests(); });
  await db.query(`INSERT INTO people VALUES ($1,'Alex Other'), ($2,'Alex Owner')`, [id(2), id(3)]);
  const names = [{ type: 'person' as const, name: 'Alex' }];
  const regular = await resolveNoteNameTargets(pool, id(1), names);
  assert.deepEqual(regular.map(target => [target.id, target.matchedName, target.requiresClarification]), [[id(3), 'Alex', undefined]]);
  const meetingWithoutRoster = await resolveNoteNameTargets(pool, id(1), names, undefined, false);
  assert.equal(meetingWithoutRoster.length, 2);
  assert.ok(meetingWithoutRoster.every(target => target.requiresClarification));
  await db.query('DELETE FROM people WHERE id=$1', [id(3)]);
  assert.deepEqual(await resolveNoteNameTargets(pool, id(1), names), []);
});

test('new ordinary notes link the owner first name only to the uniquely identified owner', async t => {
  const { db, pool } = await nameSuggestionDb(t);
  setOwnerProfileForTests({ name: 'Alex Owner', firstName: 'Alex' });
  t.after(() => { setOwnerProfileForTests(); });
  await db.query(`INSERT INTO people VALUES ($1,'Alex Other'), ($2,'Alex Owner')`, [id(2), id(3)]);
  const content = writing('Discussion', [{ type: 'paragraph', content: 'Alex spoke to ALEX.' }]);
  const linked = await linkNamedReferences(pool, content);
  assert.equal((linked.match(new RegExp(id(3), 'g')) ?? []).length, 2);
  assert.match(linked, /originalText/);
  await db.query('DELETE FROM people WHERE id=$1', [id(3)]);
  assert.doesNotMatch(await linkNamedReferences(pool, content), /entityMention/);
  await db.query("INSERT INTO people VALUES ($1,'Alex')", [id(4)]);
  const meeting = JSON.stringify({ title: 'Meeting', contentType: 'meeting',
    contentJson: JSON.stringify([{ type: 'paragraph', content: 'Alex spoke.' }]) });
  assert.doesNotMatch(await linkNamedReferences(pool, meeting), /entityMention/);
});

test('owner-name handling does not replace a same-named company link', async t => {
  const pool = getDb();
  setOwnerProfileForTests({ name: 'Alex Owner', firstName: 'Alex' });
  t.after(() => { setOwnerProfileForTests(); });
  t.mock.method(pool, 'query', async (sql: string) => {
    if (sql.includes('WITH targets AS')) return { rows: [{ type: 'company', id: id(4), title: 'Alex', url: null, title_count: 1 }] };
    throw new Error('Unexpected query');
  });
  const linked = await linkNamedReferences(pool, writing('Discussion', [{ type: 'paragraph', content: 'Alex' }]));
  assert.match(linked, /"entityType\\":\\"company\\"/);
  assert.doesNotMatch(linked, new RegExp(id(3)));
});

test('cached person mentions resolve against current contacts without creating duplicates or guessing between people', async t => {
  const { db, pool } = await nameSuggestionDb(t);
  const names = ['Alex', 'Alex Green', 'Unknown', 'Mirell'].map(name => ({ type: 'person', name }));
  const company = { type: 'company', name: 'North' };
  const model = t.mock.method(getFoundryClient('note-insights'), 'chatBulk', async () =>
    JSON.stringify({ names: [...names, company] }));
  const existingLink = mention(12);
  const content = JSON.stringify({ namedLinkVersion: 1, title: 'Meeting', contentType: 'note',
    contentJson: JSON.stringify([{ type: 'paragraph', content: [
      { type: 'text', text: 'Mirell and Unknown met North. Alex called ALEX and Alex Green. ' },
      existingLink,
    ] }]) });
  await db.query('INSERT INTO notes(id,content) VALUES($1,$2)', [id(1), content]);
  let first = await noteNames(pool, id(1), 'ensure');
  for (let i = 0; first?.status === 'pending' && i < 5; i++) first = await noteNames(pool, id(1));
  assert.ok(first?.candidates.some(item => item.name === 'Alex'));
  await db.query(`INSERT INTO people VALUES ($1,'Mirella Vale'), ($2,'Alex North'), ($3,'Alex South')`, [id(2), id(3), id(4)]);
  const view = await noteNames(pool, id(1));
  assert.ok(view && view.status === 'done');
  assert.deepEqual(view.candidates, [{ type: 'person', name: 'Alex Green' }, { type: 'person', name: 'Unknown' }, company]);
  assert.ok(view.existing.some(target => target.matchedName === 'Mirell' && target.requiresClarification));
  const choices = view.existing.filter(target => target.matchedName === 'Alex');
  assert.deepEqual(choices.map(target => target.id), [id(3), id(4)]);
  assert.ok(choices.every(target => target.requiresClarification));
  const decision = { revision: view.revision, signature: view.signature, type: 'person', name: 'Alex' };
  await assert.rejects(decideNoteName(pool, id(1), { ...decision, action: 'create' }), /changed/);
  await assert.rejects(decideNoteName(pool, id(1), { ...decision, action: 'link', targetId: id(2) }), /changed/);
  await db.query("UPDATE people SET name='Other South' WHERE id=$1", [id(4)]);
  await assert.rejects(decideNoteName(pool, id(1), { ...decision, action: 'link', targetId: id(4) }), /changed/);
  await decideNoteName(pool, id(1), { ...decision, action: 'dismiss', name: 'Mirell' });
  assert.equal((await noteNames(pool, id(1)))?.existing.some(target => target.matchedName === 'Mirell'), false);
  assert.deepEqual((await db.query('SELECT content, revision FROM notes')).rows, [{ content, revision: 0 }]);
  assert.equal(model.mock.callCount(), 1);
  await db.query("UPDATE people SET name='Alex South' WHERE id=$1", [id(4)]);
  const saved = await decideNoteName(pool, id(1), { ...decision, action: 'link', targetId: id(4) });
  assert.equal(saved?.note.revision, 1);
  const wrapper = JSON.parse(saved!.note.content) as { contentJson: string };
  const blocks = JSON.parse(wrapper.contentJson) as { content: unknown[] }[];
  assert.deepEqual(blocks[0]?.content, [
    { type: 'text', text: 'Mirell and Unknown met North. ' },
    { type: 'entityMention', props: { entityType: 'person', entityId: id(4), originalText: 'Alex' } },
    { type: 'text', text: ' called ' },
    { type: 'entityMention', props: { entityType: 'person', entityId: id(4), originalText: 'ALEX' } },
    { type: 'text', text: ' and Alex Green. ' }, existingLink,
  ]);
  assert.equal((await db.query('SELECT id FROM people')).rows.length, 4);
  const next = await noteNames(pool, id(1), 'ensure');
  assert.ok(next && next.status === 'done');
  assert.equal(next.revision, saved.note.revision);
  assert.notEqual(next.signature, view.signature);
  assert.deepEqual(next.candidates, view.candidates, 'keep the longer name and the unrelated suggestions');
  assert.deepEqual(next.existing, [], 'neither the linked alias nor a dismissed name should reappear');
  assert.equal(model.mock.callCount(), 1);
  await assert.rejects(decideNoteName(pool, id(1), { ...decision, action: 'link', targetId: id(3) }), /changed/);
  await db.query("UPDATE athena_memories SET content=content || ' changed' WHERE scope_value='think-note-names'");
  await assert.rejects(decideNoteName(pool, id(1), { ...next, ...company, action: 'create' }), /changed/);
  assert.equal((await db.query('SELECT id FROM companies')).rows.length, 0);
  assert.equal((await noteNames(pool, id(1)))?.status, 'unchecked');
  assert.equal(model.mock.callCount(), 1, 'a read cannot launch a replacement scan');
});

test('a meeting email identifies the full display name and speaker, never a bare nickname or an unrelated note', async t => {
  const { db, pool } = await nameSuggestionDb(t);
  await db.query(`INSERT INTO people VALUES ($1,'Leon Grove',ARRAY['other@example.org','lg@example.org']),
    ($2,'Lee Field',ARRAY['lf@example.org'])`, [id(2), id(3)]);
  const meeting = (header: string, contentType = 'meeting') => JSON.stringify({ title: 'Planning', contentType,
    contentJson: JSON.stringify([
      { type: 'paragraph', content: [{ type: 'text', text: 'Attendees: ' }, { type: 'text', text: header }] },
      { type: 'paragraph', content: '[09:10] Lee Grove: Lee agreed.' },
    ]) });
  const header = 'Lee Grove <LG@example.org>';
  const linked = await linkNamedReferences(pool, meeting(header));
  const body = (JSON.parse(linked) as { contentJson: string }).contentJson;
  assert.equal(body.split(id(2)).length - 1, 2);
  assert.equal(body.match(/"originalText":"Lee Grove"/g)?.length, 2);
  assert.match(body, /<LG@example.org>/);
  assert.match(body, /: Lee agreed\./);
  assert.doesNotMatch(await linkNamedReferences(pool, meeting(header, 'note')), /entityMention/);
  assert.doesNotMatch(await linkNamedReferences(pool, meeting(`${header}; Lee Grove <lf@example.org>`)), /entityMention/);
});

test('saved meeting suggestions use the roster, recheck email on confirmation and preserve existing attendee links', async t => {
  const { db, pool } = await nameSuggestionDb(t);
  await db.query(`INSERT INTO people VALUES ($1,'Leon Grove',ARRAY['lg@example.org']), ($2,'Lee Field','{}'),
    ($3,'Alex North','{}'), ($4,'Alex South','{}')`, [id(2), id(3), id(4), id(5)]);
  const linked = { type: 'entityMention', props: { entityType: 'person', entityId: id(5) } };
  const source = JSON.stringify({ title: 'Planning', contentType: 'meeting', namedLinkVersion: 1,
    contentJson: JSON.stringify([
      { type: 'paragraph', content: [{ type: 'text', text: 'Attendees: Lee Grove <lg@example.org>; ' }, linked] },
      { type: 'paragraph', content: '[09:10] Lee Grove: Lee and Alex agreed.' },
    ]) });
  await db.query('INSERT INTO notes(id, content) VALUES ($1,$2)', [id(1), source]);
  const names = ['Lee Grove', 'Lee', 'Alex'].map(name => ({ type: 'person', name }));
  t.mock.method(getFoundryClient('note-insights'), 'chatBulk', async () => JSON.stringify({ names }));
  let view = await noteNames(pool, id(1), 'ensure');
  for (let i = 0; view?.status === 'pending' && i < 5; i++) view = await noteNames(pool, id(1));
  assert.ok(view && view.status === 'done');
  assert.deepEqual(view.candidates, []);
  assert.deepEqual(view.existing.map(match => [match.matchedName, match.id, match.attendeeMatch]), [
    ['Lee Grove', id(2), 'email'], ['Lee', id(2), 'email'], ['Alex', id(5), 'mention'],
  ]);
  assert.doesNotMatch(JSON.stringify(view), /@example/);
  const decision = { revision: view.revision, signature: view.signature, type: 'person', name: 'Lee Grove', action: 'link', targetId: id(2) };
  await db.query("UPDATE people SET emails='{}' WHERE id=$1", [id(2)]);
  await assert.rejects(decideNoteName(pool, id(1), decision), /changed/);
  assert.deepEqual((await db.query('SELECT content FROM notes')).rows, [{ content: source }]);
  await db.query("UPDATE people SET emails=ARRAY['lg@example.org'] WHERE id=$1", [id(2)]);
  const saved = await decideNoteName(pool, id(1), decision);
  assert.ok(saved);
  assert.ok(saved.note.content.includes(id(5)));
  assert.equal(saved.note.content.split(id(2)).length - 1, 2);
  const refreshed = await noteNames(pool, id(1));
  assert.deepEqual(refreshed?.attendees?.[0], { name: 'Lee Grove', contacts: [{ id: id(2), name: 'Leon Grove' }], via: 'mention' });
  assert.ok(refreshed && refreshed.status === 'done');
  assert.deepEqual(refreshed.existing.map(target => [target.matchedName, target.id]), [['Lee', id(2)], ['Alex', id(5)]]);
  const second = await decideNoteName(pool, id(1), { ...decision, name: 'Lee', revision: refreshed.revision, signature: refreshed.signature });
  assert.equal(second?.note.revision, 2);
  assert.deepEqual((await noteNames(pool, id(1)))?.existing.map(target => target.matchedName), ['Alex']);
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
