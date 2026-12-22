import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { findUnreadPageItems, pageItems, unreadItemFacts, unreadPageItems, type PageItemSources } from '../src/ai/unreadClaims.js';

const OWNER = 'AAAAAAAA-0000-4000-8000-000000000001';
const owner = OWNER.toLowerCase();
const SHOW_NOTES = '00000000-0000-4000-8000-000000000002';
const SCRIPT = '00000000-0000-4000-8000-000000000003';
const COMPANY = '00000000-0000-4000-8000-000000000004';
const SESSION = '00000000-0000-4000-8000-000000000005';

const podcast = (extra: Partial<NonNullable<PageItemSources['podcast']>> = {}): PageItemSources['podcast'] => ({
  owner: OWNER, transcriptAvailable: true, scriptReadable: true, scriptNoteId: SCRIPT, showNotesNoteId: SHOW_NOTES, ...extra,
});

test('the open page lists only items with their own reader, keyed as the read record keys them', async () => {
  const items = await pageItems('No mentions here.', { podcast: podcast(), company: { id: COMPANY, name: 'Contoso (UK) Ltd.' }, excluded: new Set() });
  assert.deepEqual(items.map(item => [item.key, item.reader, item.args]), [
    [`podcast-transcript:${owner}`, 'read_podcast_transcript', undefined],
    [`podcast-script:${owner}`, 'read_podcast_script', undefined],
    [`podcast-campaign:campaign:${SHOW_NOTES}`, 'read_podcast_campaign', { kind: 'campaign' }],
    [`podcast-campaign:teaser:${owner}`, 'read_podcast_campaign', { kind: 'teaser' }],
    [`company:${COMPANY}`, 'read_open_company', undefined],
  ]);
  const bare = await pageItems('', { podcast: podcast({ transcriptAvailable: false, scriptReadable: false, showNotesNoteId: null }), excluded: new Set() });
  assert.deepEqual(bare.map(item => item.key), [`podcast-campaign:teaser:${owner}`]);
});

test('excluded sources are never items, because their readers refuse them', async () => {
  assert.deepEqual(await pageItems('', { podcast: podcast(), excluded: new Set([owner]) }), []);
  const partial = await pageItems('', { podcast: podcast(), excluded: new Set([SCRIPT.toUpperCase(), SHOW_NOTES]) });
  assert.deepEqual(partial.map(item => item.kind), ['podcast-transcript', 'podcast-campaign']);
  assert.equal(partial[1]?.args?.['kind'], 'teaser');
  assert.deepEqual(await pageItems('', { company: { id: COMPANY }, excluded: new Set([COMPANY]) }), []);
});

test('the Blueprint is looked up only when the reply mentions it, and skipped when a source is excluded', async () => {
  let lookups = 0;
  const design = (sourceIds: string[]) => ({ latestArtifact: async () => { lookups += 1; return { id: 'artifact-7', sourceIds }; } });
  assert.deepEqual(await pageItems('The use case reads well.', { design: design([]), excluded: new Set() }), []);
  assert.equal(lookups, 0);
  const items = await pageItems('The Blueprint shows four workers.', { design: design(['n1']), excluded: new Set() });
  assert.deepEqual(items.map(item => [item.key, item.args]), [['design-blueprint:artifact-7', { artifactId: 'artifact-7' }]]);
  assert.deepEqual(await pageItems('The blueprint is fine.', { design: design(['n1', 'n2']), excluded: new Set(['n2']) }), []);
  assert.deepEqual(await pageItems('No blueprint yet.', { design: { latestArtifact: async () => null }, excluded: new Set() }), []);
});

test('a discussed item needs a read beyond a preview, in this turn or earlier and unchanged since', async () => {
  const items = await pageItems('', { podcast: podcast(), excluded: new Set() });
  const transcript = { kind: 'podcast-transcript', id: owner };
  const reply = 'The transcript shows the guest disagreed.';
  const none = { turn: [], earlier: [], changed: new Set<string>() };
  assert.deepEqual(unreadPageItems(reply, items, none).map(({ item, state }) => [item.kind, state]), [['podcast-transcript', 'never-read']]);
  assert.deepEqual(unreadPageItems(reply, items, { ...none, turn: [{ ...transcript, completeness: 'partial' }] }), []);
  assert.deepEqual(unreadPageItems(reply, items, { ...none, earlier: [{ ...transcript, completeness: 'full' }] }), []);
  assert.deepEqual(unreadPageItems(reply, items, { ...none, earlier: [{ ...transcript, completeness: 'full' }],
    changed: new Set([`podcast-transcript:${owner}`]) }).map(({ state }) => state), ['changed-since-read']);
  assert.deepEqual(unreadPageItems(reply, items, { ...none, turn: [{ ...transcript, completeness: 'preview' }] }).map(({ state }) => state), ['preview-only']);
  assert.deepEqual(unreadPageItems(reply, items, { ...none, earlier: [{ ...transcript, completeness: 'preview' }] }).map(({ state }) => state), ['preview-only']);
  assert.deepEqual(unreadPageItems('A short, friendly answer.', items, none), []);
});

test('mentions match whole words, and a company is recognised by its name with punctuation', async () => {
  const items = await pageItems('', { podcast: podcast(), company: { id: COMPANY, name: 'Contoso (UK) Ltd.' }, excluded: new Set() });
  const none = { turn: [], earlier: [], changed: new Set<string>() };
  const kinds = (reply: string) => unreadPageItems(reply, items, none).map(({ item }) => item.kind === 'podcast-campaign' ? item.args?.['kind'] : item.kind);
  assert.deepEqual(kinds('Transcripts are useful.'), ['podcast-transcript']);
  assert.deepEqual(kinds('The scripts and the teaser both work.'), ['podcast-script', 'teaser']);
  assert.deepEqual(kinds('Contoso  (UK) Ltd. has three open roles.'), ['company']);
  assert.deepEqual(kinds('Contoso (UK) Ltd.s figures'), []);
  assert.deepEqual(kinds('That company is growing.'), ['company']);
  const facts = unreadItemFacts(unreadPageItems('Contoso (UK) Ltd. is growing; the campaign is ready.', items, none));
  assert.deepEqual(facts, [
    { kind: 'podcast-campaign', id: `campaign:${SHOW_NOTES}`, reader: 'read_podcast_campaign', args: { kind: 'campaign' }, state: 'never-read' },
    { kind: 'company', id: COMPANY, title: 'Contoso (UK) Ltd.', reader: 'read_open_company', state: 'never-read' },
  ]);
});

test('earlier reads count until the item changes, and a record that cannot be checked forces a read', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE ai_chat_sessions (id uuid PRIMARY KEY, excluded_sources jsonb NOT NULL DEFAULT '[]');
    CREATE TABLE podcast_episodes (note_id uuid PRIMARY KEY, transcript_uploaded_at timestamptz);
    INSERT INTO ai_chat_sessions (id) VALUES ('${SESSION}');
    INSERT INTO podcast_episodes (note_id, transcript_uploaded_at) VALUES ('${owner}', '2026-12-01T10:00:00Z');
  `);
  await db.exec(await readFile(new URL('../src/db/migrations/261_chat_read_record.sql', import.meta.url), 'utf8'));
  await db.query(`INSERT INTO ai_chat_read_record (session_id, item_kind, item_id, completeness, unit, tool, stamp_source, stamp_key, stamp)
    SELECT $1::uuid, 'podcast-transcript', note_id::text, 'full', 'chars', 'read_podcast_transcript', 'podcast-transcript', note_id::text,
           (extract(epoch FROM transcript_uploaded_at) * 1000000)::bigint::text FROM podcast_episodes`, [SESSION]);
  const pool = db as unknown as Pool;
  const items = await pageItems('', { podcast: podcast(), excluded: new Set() });
  const reply = 'In the transcript you covered pricing first.';
  assert.deepEqual(await findUnreadPageItems(pool, SESSION, reply, items, []), []);
  await db.query(`UPDATE podcast_episodes SET transcript_uploaded_at = '2026-12-02T10:00:00Z'`);
  assert.deepEqual((await findUnreadPageItems(pool, SESSION, reply, items, [])).map(({ state }) => state), ['changed-since-read']);
  assert.deepEqual(await findUnreadPageItems(pool, SESSION, reply, items, [{ kind: 'podcast-transcript', id: owner, completeness: 'partial' }]), []);
  const broken = { query: async () => { throw new Error('database unavailable'); } } as unknown as Pool;
  const warn = t.mock.method(console, 'warn', () => undefined);
  const error = t.mock.method(console, 'error', () => undefined);
  assert.deepEqual((await findUnreadPageItems(broken, SESSION, reply, items, [])).map(({ state }) => state), ['never-read']);
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(error.mock.callCount(), 1);
});
