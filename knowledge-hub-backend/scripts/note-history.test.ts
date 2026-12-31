import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { checkEditsAgainstNote, noteEditRepairContext, projectScriptEdits, scriptSectionReviewContext, validateNoteEdits } from '../src/ai/noteEdits.js';
import { JsonNoteEditor } from '../src/utils/jsonNoteEditor.js';
import { applyNoteEdits, flatten, inlineText } from '../src/utils/noteEditApplier.js';
import { applyBackgroundNoteEdits } from '../src/services/backgroundNoteEdits.js';
import { automaticCheckpointDue, writingFingerprint, parseWriting, writeNote, listNoteVersions, getNoteVersion, restoreArchivedNote } from '../src/services/noteVersionService.js';

const body = (title: string, path = 'current.md', bold = false): string => JSON.stringify({
  title, contentType: 'use-case', githubPath: path,
  contentJson: JSON.stringify([{ id: title, type: 'heading', props: { level: 1 },
    content: [{ type: 'text', text: title, styles: { bold } }],
    children: [{ id: `${title}-child`, type: 'paragraph', content: 'nested' }] }]),
});

test('script review context keeps every prior section heading and bounds original section text', () => {
  const section = (id: string, words: string) => ({
    id, type: 'heading', props: { scriptSection: true }, content: [{ type: 'text', text: id }],
    children: [{ id: `${id}-body`, type: 'paragraph', content: [{ type: 'text', text: words }] }],
  });
  const context = scriptSectionReviewContext([section('Opening', 'Welcome.'), section('Evidence', 'Use the measured result.')]);
  assert.deepEqual(context.headings, ['Opening', 'Evidence']);
  assert.deepEqual(context.sections, [
    { heading: 'Opening', content: 'Welcome.' },
    { heading: 'Evidence', content: 'Use the measured result.' },
  ]);
  assert.equal(context.partial, false);
  const { children, ...flat } = section('Evidence', 'Use the measured result.');
  assert.deepEqual(scriptSectionReviewContext([section('Opening', 'Welcome.'), flat, ...children]), context);

  const bounded = scriptSectionReviewContext([section('Long section', 'x'.repeat(24_001)), section('Closing', 'Thanks.')]);
  assert.deepEqual(bounded.headings, ['Long section', 'Closing']);
  assert.equal(bounded.sections.reduce((total, item) => total + item.content.length, 0), 24_000);
  assert.equal(bounded.partial, true);
});

test('review and timing project only the addressed card, including later edits to its replacement', () => {
  const section = (id: string) => ({
    id, type: 'heading', props: { level: 2, scriptSection: true }, content: [{ type: 'text', text: 'Repeated' }],
    children: [{ id: `${id}-body`, type: 'paragraph', content: [{ type: 'text', text: 'Same three words.' }] }],
  });
  const saved = [section('first'), section('second')];
  const { edits, problems } = validateNoteEdits([
    { action: 'replace_section', sectionId: 'second', markdown: 'New words.' },
    { action: 'replace_text', sectionId: 'second', find: 'New', markdown: 'Revised' },
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(projectScriptEdits(edits, saved), {
    markdown: '## Repeated\n\nSame three words.\n\n## Repeated\n\nRevised words.', words: 5, failed: [],
  });
  assert.deepEqual(projectScriptEdits(edits, saved, true), {
    markdown: '## Repeated\n\nRevised words.', words: 5, failed: [],
  });
  assert.deepEqual(noteEditRepairContext(saved, edits).paragraphs, ['Repeated', 'Same three words.']);
  const expanded = projectScriptEdits([{ action: 'add_to_section', sectionId: 'second',
    markdown: '## New example\n\nAdditional proof.', summary: 'Expand the second card' }], saved, true);
  assert.deepEqual(expanded.failed, []);
  assert.match(expanded.markdown, /New example[\s\S]+Additional proof\./);
  assert.equal(expanded.markdown.match(/Same three words\./g)?.length, 1);
  assert.match(projectScriptEdits([{ action: 'delete_section', heading: 'Repeated', summary: 'Ambiguous' }], saved).failed.join(' '), /stable Script section ID/);
  assert.match(projectScriptEdits([{ action: 'replace_every', find: 'absent', markdown: 'new', summary: 'No match' }], saved).failed.join(' '), /No matching text/);
  assert.deepEqual(saved, [section('first'), section('second')]);
  assert.equal(projectScriptEdits(edits, [saved[0]!]).failed.length, 2);
});

test('a Script rewrite stores every section card at the editor card level, whatever heading level Athena wrote', () => {
  const saved = [
    { id: 'title', type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: 'Pilot' }] },
    { id: 'old', type: 'heading', props: { level: 2, scriptSection: true }, content: [{ type: 'text', text: 'Old' }],
      children: [{ id: 'old-body', type: 'paragraph', content: [{ type: 'text', text: 'Old words.' }] }] },
  ];
  const { edits, problems } = validateNoteEdits([{ action: 'replace_all', markdown: '### Hook\n\nOpen strong.\n\n# Close\n\nThank you.' }]);
  assert.deepEqual(problems, []);
  const projected = projectScriptEdits(edits, saved);
  assert.deepEqual(projected.failed, []);
  assert.equal(projected.words, 4);
  assert.match(projected.markdown, /^# Pilot$/m);
  assert.match(projected.markdown, /^## Hook$/m);
  assert.match(projected.markdown, /^## Close$/m);
  assert.doesNotMatch(projected.markdown, /^(?:###|# Close)/m);
  const editor = new JsonNoteEditor(structuredClone(saved));
  assert.equal(applyNoteEdits(editor, edits, { script: true }).applied, 1);
  assert.deepEqual(flatten(editor.document).filter(block => block.type === 'heading')
    .map(block => [inlineText(block), block.props?.['level'], block.props?.['scriptSection'] ?? false]),
  [['Pilot', 1, false], ['Hook', 2, true], ['Close', 2, true]]);
});

test('a scoped text edit cannot fall through to a table in another card', () => {
  const editor = new JsonNoteEditor([
    { id: 'first', type: 'heading', props: { scriptSection: true }, children: [
      { type: 'table', content: { type: 'tableContent', rows: [{ cells: [[{ type: 'text', text: 'Only here' }]] }] } },
    ] },
    { id: 'second', type: 'heading', props: { scriptSection: true }, children: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Other text' }] },
    ] },
  ]);
  const before = structuredClone(editor.document);
  const result = applyNoteEdits(editor, [{ action: 'replace_text', sectionId: 'second', find: 'Only here',
    markdown: 'Wrong target', summary: 'Change text' }], { script: true });
  assert.equal(result.applied, 0);
  assert.deepEqual(editor.document, before);
});

test('canonical writing and exact interval boundaries', () => {
  const writing = parseWriting(body('A'));
  // Change IDs only, keeping heading text untouched.
  const blocks = JSON.parse(writing.contentJson);
  blocks[0].id = 'new-id'; blocks[0].children[0].id = 'new-child';
  const differentIds = { ...writing, contentJson: JSON.stringify(blocks) };
  assert.equal(writingFingerprint(writing), writingFingerprint(differentIds));
  assert.notEqual(writingFingerprint(writing), writingFingerprint(parseWriting(body('A', 'current.md', true))));
  const withLink = structuredClone(blocks);
  withLink[0].children[0].content = [{ type: 'link', href: 'https://example.test/original', content: [{ type: 'text', text: 'nested', styles: {} }] }];
  assert.notEqual(writingFingerprint(writing), writingFingerprint({ ...writing, contentJson: JSON.stringify(withLink) }));
  assert.equal(writingFingerprint(writing), writingFingerprint(parseWriting(body('A', 'different.md'))));
  const at = new Date('2026-10-08T10:00:00Z');
  assert.equal(automaticCheckpointDue(at, new Date(at.getTime() + 1_799_999)), false);
  assert.equal(automaticCheckpointDue(at, new Date(at.getTime() + 1_800_000)), true);
  assert.equal(automaticCheckpointDue(null, at), true);
  assert.throws(() => parseWriting('{"contentJson":"bad"}'));
  assert.equal(JSON.parse(parseWriting('legacy text').contentJson)[0].content, 'legacy text');
});

test('a whole-note rewrite that repeats the kept title as a heading or a plain line shows the title once', () => {
  const text = (value: string) => ({ type: 'text', text: value, styles: {} });
  for (const markdown of ['Plan\n\nNew body.', '## Plan\n\nNew body.', '**Plan**\n\nNew body.', 'New body.']) {
    const editor = new JsonNoteEditor([{ type: 'heading', props: { level: 1 }, content: [text('Plan')] },
      { type: 'paragraph', content: [text('Old body.')] }]);
    assert.equal(applyNoteEdits(editor, [{ action: 'replace_all', markdown, summary: 'Rewrite' }]).applied, 1);
    assert.deepEqual(editor.document.map(block => [block.type, inlineText(block)]), [['heading', 'Plan'], ['paragraph', 'New body.']], markdown);
  }
});

test('background edits preserve nested IDs, links, styles and the original saved document', () => {
  const mention = { type: 'entityMention', props: { entityType: 'person', entityId: 'contact', originalText: 'Alex' } };
  const link = { type: 'link', href: 'https://example.test', content: [{ type: 'text', text: 'Monday', styles: { bold: true } }] };
  const original = [{ id: 'parent', type: 'bulletListItem', children: [
    { id: 'child', type: 'paragraph', content: [mention, link] },
  ] }];
  const editor = new JsonNoteEditor(original);
  const edit = (find: string) => applyNoteEdits(editor, [{ action: 'replace_text', find, markdown: 'Tuesday', summary: 'Change day' }]);
  const across = new JsonNoteEditor(original);
  const crossing = (markdown: string) => applyNoteEdits(across, [{ action: 'replace_text', find: 'AlexMonday', markdown, summary: 'Change day' }]).applied;
  assert.equal(crossing('Alex on Tuesday'), 1);
  assert.deepEqual(across.document[0]?.children?.[0]?.content, [mention, { type: 'text', text: ' on Tuesday', styles: {} }],
    'the person stays linked where the name survives, and no empty web link is left behind');
  assert.deepEqual(editor.document, original);
  assert.equal(edit('Monday').applied, 1);
  assert.equal(editor.document[0]?.id, 'parent');
  const child = editor.document[0]?.children?.[0];
  assert.equal(child?.id, 'child');
  assert.deepEqual(child?.content, [mention, { ...link, content: [{ type: 'text', text: 'Tuesday', styles: { bold: true } }] }]);
  assert.equal(link.content[0]?.text, 'Monday');
});

test('background replacements keep generated IDs and respect duplicate and protected table text', () => {
  const text = (value: string) => ({ type: 'text', text: value, styles: {} });
  const tagged = { type: 'tableCell', props: { colspan: 2 }, content: [{ ...text('Risk'), styles: { risk: 'tag-1' } }] };
  const source = [{ type: 'paragraph', content: [text('Monday')] },
    { type: 'table', content: { type: 'tableContent', rows: [{ cells: [[text('Monday')], tagged] }] } }];
  const editor = new JsonNoteEditor(source);
  const before = structuredClone(editor.document);
  const edit = (action: string, find: string, markdown: string) =>
    applyNoteEdits(editor, [{ action, find, markdown, summary: 'Revise text' }]);
  assert.ok(before[0]?.id && before[1]?.id && before[0].id !== before[1].id);
  assert.equal(edit('replace_text', 'Monday', 'Tuesday').applied, 0);
  for (const action of ['replace_text', 'replace_every']) {
    assert.equal(edit(action, 'Risk', '').applied, 0);
    assert.deepEqual(editor.document, before);
  }
  assert.equal(edit('replace_text', 'Risk', 'Concern').applied, 1);
  assert.equal(editor.document[1]?.id, before[1].id);
  assert.deepEqual(editor.document[1]?.content, { type: 'tableContent', rows: [{ cells: [
    [text('Monday')], { ...tagged, content: [{ ...text('Concern'), styles: { risk: 'tag-1' } }] },
  ] }] });
  assert.equal(tagged.content[0]?.text, 'Risk');
  assert.ok(source.every(block => !('id' in block)));
});

test('a table row copied with | separators changes only the cells whose text differs, and only when unambiguous', () => {
  const text = (value: string) => ({ type: 'text', text: value, styles: {} });
  const table = { type: 'table', props: { textColor: 'default' }, content: { type: 'tableContent', rows: [
    ['Metric', 'Result'], ['Renewal rate', 'Pending result'], ['Churn rate', { type: 'tableCell', content: [text('Pending review')] }],
  ].map(cells => ({ cells: cells.map(cell => typeof cell === 'string' ? [text(cell)] : cell) })) } };
  const run = (find: string, markdown: string) => {
    const editor = new JsonNoteEditor([structuredClone(table)]);
    const before = structuredClone(editor.document);
    const { edits } = validateNoteEdits([{ action: 'replace_text', find, markdown, summary: 'Record the result' }]);
    return { editor, before, problems: checkEditsAgainstNote(edits, before), result: applyNoteEdits(editor, edits) };
  };
  const cells = (blocks: unknown[]) => (blocks[0] as { content: { rows: { cells: unknown[] }[] } }).content.rows
    .map(row => row.cells.map(cell => ((Array.isArray(cell) ? cell : (cell as { content: unknown[] }).content)[0] as { text: string }).text));

  const copied = run('| Renewal rate | Pending result |', '| Renewal rate | 69% |');
  assert.deepEqual(copied.problems, []);
  assert.equal(copied.result.applied, 1);
  assert.deepEqual(cells(copied.editor.document), [['Metric', 'Result'], ['Renewal rate', '69%'], ['Churn rate', 'Pending review']]);
  assert.deepEqual(copied.editor.document[0]?.props, copied.before[0]?.props);
  assert.equal(copied.editor.document[0]?.id, copied.before[0]?.id);

  const partial = run('rate | Pending review', 'growth | Closed');
  assert.deepEqual(partial.problems, []);
  assert.equal(partial.result.applied, 1);
  const expected = structuredClone(partial.before[0]?.content) as { rows: { cells: unknown[] }[] };
  expected.rows[2] = { ...expected.rows[2], cells: [[text('Churn growth')], { type: 'tableCell', content: [text('Closed')] }] };
  assert.deepEqual(partial.editor.document[0]?.content, expected);

  for (const [find, markdown] of [['rate | Pending', 'rate | Done'], ['| Renewal rate | Pending result |', '69%']] as const) {
    const rejected = run(find, markdown);
    assert.equal(rejected.problems.length, 1);
    assert.equal(rejected.result.applied, 0);
    assert.deepEqual(rejected.editor.document, rejected.before);
  }
});

test('bulk edits preflight malformed tables and do not count rejected paragraph replacements', () => {
  const paragraph = { id: 'p', type: 'paragraph', content: [{ type: 'text', text: 'Risk', styles: {} }] };
  const edit = { action: 'replace_every', find: 'Risk', markdown: '', summary: 'Remove risk label' };
  const malformed = new JsonNoteEditor([paragraph, { type: 'table', content: { type: 'tableContent', rows: [{ cells: [null] }] } }]);
  const original = structuredClone(malformed.document);
  const rejected = applyNoteEdits(malformed, [edit]);
  assert.equal(rejected.applied, 0);
  assert.match(rejected.failed[0] ?? '', /unsupported cells/);
  assert.deepEqual(malformed.document, original);
  const tagged = { ...paragraph, content: [{ type: 'text', text: 'Risk', styles: { risk: 'tag-1' } }] };
  const protectedEditor = new JsonNoteEditor([tagged]);
  const blocked = applyNoteEdits(protectedEditor, [edit]);
  assert.equal(blocked.applied, 0);
  assert.match(blocked.failed[0] ?? '', /Changed 0, but left 1 paragraph/);
  assert.deepEqual(protectedEditor.document, [tagged]);
});

test('malformed saved children cannot be replaced by an empty subtree during a background edit', () => {
  const source = [{ type: 'heading', children: { id: 'unexpected' } }];
  assert.throws(() => new JsonNoteEditor(source), /invalid block children/);
  assert.deepEqual(source[0]?.children, { id: 'unexpected' });
  assert.throws(() => new JsonNoteEditor([{ type: 'heading', children: [null] }]), /invalid block/);
});

test('isolated PostgreSQL migration and full transactional policy', async () => {
  const { PGlite } = await import(process.env['NOTE_HISTORY_DB_MODULE'] ?? '@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`CREATE TABLE notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    linked_items UUID[] NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'active', project_id UUID);
  `);
  const migration = await readFile(new URL('../src/db/migrations/060_note_history.sql', import.meta.url), 'utf8');
  await db.exec(migration);
  await db.exec(migration); // Redeploy-safe.
  await db.exec(await readFile(new URL('../src/db/migrations/061_note_github_publications.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../src/db/migrations/158_note_version_task_audit.sql', import.meta.url), 'utf8'));
  const client = { query: (sql: string, values?: unknown[]) => db.query(sql, values), release() {} };
  const pool = { ...client, connect: async () => client } as unknown as Pool;
  const create = async (content: string) => (await db.query('INSERT INTO notes (content) VALUES ($1) RETURNING id', [content])).rows[0].id as string;
  const id = await create(body('Original'));
  const other = await create(body('Other'));
  const taggedBody = JSON.stringify({ title: 'Tagged', contentType: 'note', contentJson: JSON.stringify([
    { type: 'paragraph', content: [{ type: 'text', text: 'Keep me', styles: {
      followUp: '11111111-1111-4111-8111-111111111111',
    } }] },
  ]) });
  const taggedId = await create(taggedBody);
  const task = { turnId: 'turn', sessionId: 'session', request: 'Replace the selected passage' };
  const malformed = JSON.stringify({ title: 'Keep', contentType: 'note', contentJson: JSON.stringify([
    { id: 'body', type: 'paragraph', content: [{ type: 'text', text: 'Keep me' }], children: [null] },
  ]) });
  const invalidId = await create(malformed);
  for (const [noteId, initial] of [[invalidId, malformed], [taggedId, taggedBody]] as const) {
    const result = await applyBackgroundNoteEdits(pool, noteId, [
      { action: 'replace_text', summary: 'Delete passage', find: 'Keep me', markdown: '', expectedRevision: 0 },
    ], task);
    assert.equal(result.receipt.state, 'blocked');
    assert.equal(result.receipt.applied, 0);
    assert.equal(result.note, null);
    assert.equal(result.outcomes[0]?.outcome, 'skipped');
    assert.match(result.outcomes[0]?.reason ?? '', noteId === invalidId ? /invalid block/ : /tagged passage/);
    assert.deepEqual((await db.query('SELECT content, revision FROM notes WHERE id=$1', [noteId])).rows,
      [{ content: initial, revision: 0 }]);
    assert.deepEqual(await listNoteVersions(pool, noteId), []);
  }
  await db.exec(`CREATE TABLE ai_chat_messages (id text PRIMARY KEY, role text NOT NULL, note_edit_receipt jsonb);
    INSERT INTO ai_chat_messages (id, role) VALUES ('message', 'assistant')`);
  const taskId = await create(body('Initial'));
  const edit = { action: 'append' as const, summary: 'Append text', markdown: 'Added once', expectedRevision: 0 };
  for (const cancelAt of ['FOR UPDATE', 'UPDATE ai_chat_messages']) {
    const controller = new AbortController();
    const interrupted = {
      ...pool,
      connect: async () => ({
        ...client,
        query: async (sql: string, values?: unknown[]) => {
          const result = await client.query(sql, values);
          if (sql.includes(cancelAt)) controller.abort(new Error('Cancelled during delivery'));
          return result;
        },
      }),
    };
    await assert.rejects(applyBackgroundNoteEdits(interrupted as Pool, taskId, [edit],
      { ...task, messageId: 'message' }, controller.signal), /Cancelled during delivery/);
    assert.deepEqual(await listNoteVersions(pool, taskId), []);
    assert.deepEqual((await db.query('SELECT content, revision FROM notes WHERE id=$1', [taskId])).rows,
      [{ content: body('Initial'), revision: 0 }]);
    assert.equal((await db.query('SELECT note_edit_receipt FROM ai_chat_messages')).rows[0].note_edit_receipt, null);
  }
  await assert.rejects(applyBackgroundNoteEdits(pool, taskId, [edit], { ...task, messageId: 'missing' }), /no longer available/);
  assert.deepEqual(await listNoteVersions(pool, taskId), []);
  assert.deepEqual((await db.query('SELECT content, revision FROM notes WHERE id=$1', [taskId])).rows,
    [{ content: body('Initial'), revision: 0 }]);
  const success = await applyBackgroundNoteEdits(pool, taskId, [edit], { ...task, messageId: 'message' });
  assert.equal(success.receipt.state, 'saved');
  assert.equal(success.receipt.noteId, taskId);
  assert.ok(success.receipt.versionId);
  assert.equal((await getNoteVersion(pool, taskId, success.receipt.versionId)).audit?.turnId, task.turnId);
  assert.deepEqual((await db.query('SELECT note_edit_receipt FROM ai_chat_messages')).rows[0].note_edit_receipt, success.receipt);
  await assert.rejects(applyBackgroundNoteEdits(pool, taskId, [{ ...edit, expectedRevision: 1 }],
    { ...task, turnId: 'conflict', messageId: 'message' }), /no longer available/);
  assert.deepEqual((await db.query('SELECT note_edit_receipt FROM ai_chat_messages')).rows[0].note_edit_receipt, success.receipt);
  const stale = await applyBackgroundNoteEdits(pool, taskId, [edit], { ...task, turnId: 'later' });
  assert.equal(stale.receipt.state, 'blocked');
  assert.match(stale.receipt.error ?? '', /note changed/);
  assert.equal(stale.receipt.versionId, undefined);
  assert.equal((await listNoteVersions(pool, taskId)).length, 1);
  assert.deepEqual((await db.query('SELECT content, revision FROM notes WHERE id=$1', [taskId])).rows,
    [{ content: success.note?.content, revision: 1 }]);
  await assert.rejects(writeNote(pool, taggedId, { content: body('Older client'), expectedRevision: 0 }), /remove tagged passages/);
  const unchanged = (await db.query('SELECT content, revision FROM notes WHERE id = $1', [taggedId])).rows[0];
  assert.equal(unchanged.content, taggedBody);
  assert.equal(unchanged.revision, 0);
  const deliberatelyEdited = await writeNote(pool, taggedId, {
    content: body('Updated editor'), expectedRevision: 0, passageTagsSupported: true,
  });
  assert.equal(deliberatelyEdited.revision, 1);
  const project = '11111111-1111-4111-8111-111111111111';
  await db.query('UPDATE notes SET project_id = $2, linked_items = ARRAY[$3::uuid] WHERE id = $1', [id, project, other]);
  const count = async () => (await listNoteVersions(pool, id)).length;
  let saved = await writeNote(pool, id, { content: body('Original'), expectedRevision: 0 });
  assert.equal(saved.revision, 0);
  assert.equal(await count(), 0);
  saved = await writeNote(pool, id, { content: body('Original', 'new.md'), expectedRevision: 0 });
  assert.equal(await count(), 0, 'metadata does not checkpoint');
  saved = await writeNote(pool, id, { content: body('First edit'), expectedRevision: saved.revision });
  const original = (await listNoteVersions(pool, id))[0]!;
  assert.equal((await getNoteVersion(pool, id, original.id)).writing.title, 'Original');
  for (let i = 0; i < 100; i++) {
    saved = await writeNote(pool, id, { content: body(`Edit ${i}`), expectedRevision: saved.revision });
  }
  assert.equal(await count(), 1, '100 saves in one interval create only one automatic checkpoint');
  await assert.rejects(writeNote(pool, id, { content: body('stale'), expectedRevision: 0 }), /changed elsewhere/);
  await assert.rejects(writeNote(pool, id, { content: body('missing revision') }), /changed elsewhere/);
  assert.equal(await count(), 1);
  await db.exec(`UPDATE notes SET last_history_at = clock_timestamp() - interval '30 minutes' WHERE id = '${id}'`);
  saved = await writeNote(pool, id, { content: body('Interval crossed'), expectedRevision: saved.revision });
  assert.equal(await count(), 2);
  const automaticClock = (await db.query('SELECT last_history_at FROM notes WHERE id = $1', [id])).rows[0].last_history_at;
  saved = await writeNote(pool, id, { content: body('Unsaved live draft', 'keep-current.md', true), protect: true, expectedRevision: saved.revision });
  assert.equal(await count(), 3);
  assert.equal((await getNoteVersion(pool, id, (await listNoteVersions(pool, id))[0]!.id)).writing.title, 'Unsaved live draft');
  saved = await writeNote(pool, id, { content: saved.content, protect: true, expectedRevision: saved.revision });
  assert.equal(await count(), 3, 'dedup consecutive checkpoints');
  await assert.rejects(writeNote(pool, other, { restoreId: original.id, expectedRevision: 0 }), /not found/);
  saved = await writeNote(pool, id, { restoreId: original.id, expectedRevision: saved.revision });
  assert.equal(JSON.parse(saved.content).title, 'Original');
  assert.equal(JSON.parse(saved.content).githubPath, 'keep-current.md');
  assert.ok(!('tags' in saved));
  assert.equal(saved.projectId, project);
  assert.deepEqual(saved.linkedItems, [other]);
  assert.equal(await count(), 3, 'restore reuses exact latest protected checkpoint');
  assert.deepEqual((await db.query('SELECT last_history_at FROM notes WHERE id = $1', [id])).rows[0].last_history_at, automaticClock);
  const noOp = await writeNote(pool, id, { restoreId: original.id, expectedRevision: saved.revision });
  assert.equal(noOp.revision, saved.revision);
  saved = await writeNote(pool, id, { appendBlocks: [{ type: 'paragraph', content: 'appended' }] });
  assert.equal(JSON.parse(JSON.parse(saved.content).contentJson).length, 2);
  for (let i = 0; i < 35; i++) {
    saved = await writeNote(pool, id, { content: body(`Protected ${i}`), protect: true, expectedRevision: saved.revision });
  }
  assert.equal(await count(), 30, 'all reasons share latest-30 cap');
  const latest = (await listNoteVersions(pool, id))[0]!;
  assert.equal((await getNoteVersion(pool, id, latest.id)).writing.title, 'Protected 34');
  const oldestRetained = (await listNoteVersions(pool, id))[29]!;
  const selectedBeforePruning = await getNoteVersion(pool, id, oldestRetained.id);
  saved = await writeNote(pool, id, { restoreId: oldestRetained.id, expectedRevision: saved.revision, content: body('Exact unsaved restore draft') });
  assert.equal(JSON.parse(saved.content).title, selectedBeforePruning.writing.title);
  assert.equal(JSON.parse(saved.content).contentJson, selectedBeforePruning.writing.contentJson, 'full rich body restored without truncation');
  const restoredCheckpoint = (await listNoteVersions(pool, id))[0]!;
  assert.equal((await getNoteVersion(pool, id, restoredCheckpoint.id)).writing.title, 'Exact unsaved restore draft');
  assert.equal(restoredCheckpoint.reason, 'before_restore');
  assert.equal(await count(), 30, 'oldest selected version can be restored before pruning');
  await assert.rejects(getNoteVersion(pool, id, original.id), /not found/, 'oldest checkpoint pruned');
  const beforeFailure = saved.content;
  await db.exec(`CREATE FUNCTION fail_note_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced rollback'; END; $$;
    CREATE TRIGGER fail_update BEFORE UPDATE ON notes FOR EACH ROW EXECUTE FUNCTION fail_note_update();`);
  await assert.rejects(writeNote(pool, id, { content: body('Must roll back'), protect: true, expectedRevision: saved.revision }), /forced rollback/);
  assert.equal((await db.query('SELECT content FROM notes WHERE id = $1', [id])).rows[0].content, beforeFailure);
  assert.equal(await count(), 30);
  assert.equal((await listNoteVersions(pool, id))[0]!.id, restoredCheckpoint.id, 'insertion and pruning rolled back');
  await db.exec('DROP TRIGGER fail_update ON notes');
  const localWriting = parseWriting(body('Exact recovered local writing', 'must-not-replace-publication.md', true));
  saved = await writeNote(pool, id, { restoreWriting: localWriting, expectedRevision: saved.revision });
  assert.equal(JSON.parse(saved.content).title, localWriting.title);
  assert.equal(JSON.parse(saved.content).contentJson, localWriting.contentJson);
  assert.equal(JSON.parse(saved.content).githubPath, JSON.parse(beforeFailure).githubPath);
  assert.equal(saved.projectId, project);
  assert.ok(!('tags' in saved));
  assert.deepEqual(saved.linkedItems, [other]);
  const recoveryCheckpoint = (await listNoteVersions(pool, id))[0]!;
  assert.equal(recoveryCheckpoint.reason, 'before_restore');
  assert.equal((await getNoteVersion(pool, id, recoveryCheckpoint.id)).writing.contentJson, parseWriting(beforeFailure).contentJson);
  assert.equal(await count(), 30);
  await assert.rejects(writeNote(pool, id, { restoreWriting: parseWriting(body('Unreviewed overwrite')), expectedRevision: 0 }), /changed elsewhere/);
  assert.equal((await db.query('SELECT content FROM notes WHERE id=$1', [id])).rows[0].content, saved.content);
  await db.query("UPDATE notes SET status = 'archived' WHERE id = $1", [id]);
  await assert.rejects(listNoteVersions(pool, id), /archived/);
  assert.equal((await db.query('SELECT count(*)::integer AS count FROM note_versions WHERE note_id = $1', [id])).rows[0].count, 30);
  await assert.rejects(restoreArchivedNote(pool, id, 0), /changed elsewhere/);
  const restored = await restoreArchivedNote(pool, id, saved.revision!);
  assert.equal(restored.restored, true);
  assert.equal(restored.note.content, saved.content);
  assert.equal(restored.note.projectId, project);
  assert.ok(!('tags' in restored.note));
  assert.deepEqual(restored.note.linkedItems, [other]);
  assert.equal(restored.note.revision, saved.revision! + 1, 'Restore invalidates pre-archive writers');
  const repeated = await restoreArchivedNote(pool, id, saved.revision!);
  assert.equal(repeated.restored, false);
  assert.equal(repeated.note.revision, restored.note.revision);
  await assert.rejects(writeNote(pool, id, { content: body('Old in-flight autosave'), expectedRevision: saved.revision }), /changed elsewhere/);
  const newer = await writeNote(pool, id, { content: body('Post-restore writing'), expectedRevision: restored.note.revision });
  const lateRetry = await restoreArchivedNote(pool, id, saved.revision!);
  assert.equal(lateRetry.restored, false);
  assert.equal(lateRetry.note.content, newer.content, 'A delayed restore retry cannot overwrite newer active writing');
  assert.equal(await count(), 30);
  await db.query('DELETE FROM notes WHERE id = $1', [id]);
  assert.equal((await db.query('SELECT count(*)::integer AS count FROM note_versions WHERE note_id = $1', [id])).rows[0].count, 0);
  await db.close();
});
