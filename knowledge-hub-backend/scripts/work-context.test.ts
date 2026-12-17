import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { changesSince, getProjectChanges, prepareMeeting } from '../src/projects/workContext.js';
import { queryTimeline } from '../src/db/queries.js';
import { dailyReflectionNoteId, getDailyReflectionStatus } from '../src/services/dailyReflection.js';
import { getDb } from '../src/db/db.js';
import { getStagedTranscript, importTranscriptNote, parseTranscript, resetTranscriptImport, submitMeetingTranscripts, transcriptNoteId } from '../src/services/meetingTranscripts.js';
import { linkMeetingOutcome, meetingEvent } from '../src/services/meetingOutcomes.js';
import { endAway, setAway } from '../src/goals/away.js';

const NOW = new Date('2026-10-28T20:00:00Z');
const EVENT = '00000000-0000-4000-8000-000000000001';
const SESSION = '00000000-0000-4000-8000-000000000002';
const pool = (db: PGlite): Pool => db as unknown as Pool;

const transcript = { filename: 'Transcript-2024-02-29-0900-Planning.md', text: '[09:00] Jo: Plan agreed.',
  sourcePath: 'Daily Insights', sourceModifiedAt: '2024-02-29T09:15:00Z' };

test('legacy note identities survive filename case changes and invalid calendar dates are rejected', () => {
  assert.equal(dailyReflectionNoteId('2024-02-29'), '5e700120-5dc9-5006-8f35-5cb57e24cad8');
  assert.equal(transcriptNoteId(transcript.filename.toUpperCase()), '6ec1ffcc-eaa6-5e90-ab7f-2146f60e2a36');
  assert.equal(parseTranscript(transcript.filename, transcript.text).start, '09:00');
  assert.throws(() => parseTranscript(transcript.filename.replace('2024', '2023'), transcript.text), /valid meeting date/);
  assert.throws(() => dailyReflectionNoteId('2023-02-29'), /valid reflection date/);
});

test('transcript recovery preserves the winning note, rolls back cancelled completion and never resets an imported file', async t => {
  const local = new PGlite();
  t.after(() => local.close());
  await local.exec(await readFile(new URL('../src/db/migrations/197_meeting_transcript_imports.sql', import.meta.url), 'utf8'));
  await local.exec('CREATE TABLE notes(id uuid PRIMARY KEY, content text)');
  const db = getDb();
  const abort = new AbortController();
  t.mock.method(db, 'query', (sql: string, args?: unknown[]) => local.query(sql, args));
  t.mock.method(db, 'connect', async () => ({
    async query(sql: string, args?: unknown[]) {
      const result = await local.query(sql, args);
      if (sql.includes('UPDATE meeting_transcript_imports')) abort.abort();
      return result;
    },
    release() {},
  }));
  const { filename, text, sourceModifiedAt } = transcript;
  const noteId = transcriptNoteId(filename);
  await local.query(`INSERT INTO meeting_transcript_imports(id,filename,content_hash,source_path,transcript_text,source_modified_at)
    VALUES ($1,$2,'original','folder',$3,$4)`, [EVENT, filename, text, sourceModifiedAt]);
  await local.query(`INSERT INTO notes VALUES ($1,'Edited after import')`, [noteId]);
  const staged = await getStagedTranscript(db, EVENT);
  assert.ok(staged);
  const resubmit = () => submitMeetingTranscripts(db, [{ ...transcript, filename: filename.toUpperCase() }]);
  assert.equal((await resubmit())[0]?.status, 'in-progress');
  const noModel = () => assert.fail('a recovered or replaced attempt must not call the model');
  await assert.rejects(importTranscriptNote(db, staged, abort.signal, noModel), { name: 'AbortError' });
  assert.deepEqual(await getStagedTranscript(db, EVENT), staged);
  await local.exec(`UPDATE meeting_transcript_imports SET updated_at=now()-interval '2 hours';
    ALTER TABLE meeting_transcript_imports ADD CONSTRAINT reject_replacement CHECK (content_hash='original')`);
  await assert.rejects(resubmit(), /reject_replacement/);
  assert.deepEqual(await getStagedTranscript(db, EVENT), staged);
  const signal = new AbortController().signal;
  await assert.rejects(importTranscriptNote(db, { ...staged, id: SESSION }, signal, noModel), /no longer current/);
  const result = await importTranscriptNote(db, staged, signal, noModel);
  assert.equal(result.created, false);
  assert.equal(result.noteId, noteId);
  assert.equal((await getStagedTranscript(db, EVENT))?.text, '');
  assert.deepEqual(await resubmit(), [{ filename: filename.toUpperCase(), status: 'already-imported', noteId }]);
  const reset = await resetTranscriptImport(db, filename.toLowerCase());
  assert.equal(reset.reset, false);
  assert.equal(reset.noteId, noteId);
  assert.deepEqual((await local.query('SELECT * FROM notes')).rows, [{ id: noteId, content: 'Edited after import' }]);
});

async function fixture(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT, goal TEXT, lifecycle_state TEXT, expected_outputs TEXT[], target_end_date DATE);
    INSERT INTO projects VALUES('p1','Project One','Ship safely','active','{}',NULL),('p2','Other project','Private','active','{}',NULL);
    CREATE TABLE notes(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), content TEXT, project_id TEXT, status TEXT, updated_at TIMESTAMPTZ);
    CREATE TABLE tasks(id TEXT PRIMARY KEY, title TEXT, project_id TEXT, status TEXT, due_date DATE, updated_at TIMESTAMPTZ);
    CREATE TABLE ai_chat_sessions(id UUID PRIMARY KEY, project_id TEXT);
    CREATE TABLE chat_decisions(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), text TEXT, status TEXT, session_id UUID, updated_at TIMESTAMPTZ);
    CREATE TABLE chat_outputs(id UUID, title TEXT, kind TEXT, session_id UUID, updated_at TIMESTAMPTZ);
    CREATE TABLE chat_output_versions(output_id UUID, version INT);
    CREATE TABLE project_register_items(id UUID DEFAULT gen_random_uuid(), project_id TEXT, kind TEXT, title TEXT, detail TEXT DEFAULT '',
      status TEXT, resolution TEXT DEFAULT '', owner TEXT DEFAULT '', due_date DATE, task_id TEXT, source_type TEXT DEFAULT 'manual',
      source_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ, resolved_at TIMESTAMPTZ);
    CREATE TABLE content_items(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source TEXT, source_id TEXT, title TEXT, summary TEXT DEFAULT '',
      body TEXT DEFAULT '', published_at TIMESTAMPTZ, indexed_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW(),
      project_context TEXT, metadata JSONB DEFAULT '{}', tags TEXT[] DEFAULT '{}', url TEXT);
    CREATE TABLE content_item_tags(content_item_id UUID, tag_id TEXT);
    CREATE TABLE note_github_publications(repo TEXT, path TEXT);
    CREATE TABLE people(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT, emails TEXT[] DEFAULT '{}');
    CREATE TABLE person_agenda_items(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), person_id UUID, text TEXT, status TEXT DEFAULT 'open',
      created_by TEXT DEFAULT 'richard', created_at TIMESTAMPTZ DEFAULT NOW(), raised_at TIMESTAMPTZ);
    CREATE TABLE meeting_outcomes(event_id UUID PRIMARY KEY, note_id UUID, title_key TEXT, meeting_title TEXT, meeting_start TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE sync_state(source TEXT PRIMARY KEY, last_sync_at TIMESTAMPTZ, last_cursor TEXT, item_count INT NOT NULL DEFAULT 0, last_error TEXT, updated_at TIMESTAMPTZ);
    INSERT INTO tasks VALUES('t1','Current task','p1','in-progress',NULL,'2026-10-28T18:00Z'),
      ('t2','Another project','p2','in-progress',NULL,'2026-10-28T19:00Z'),
      ('t3','Old task','p1','completed',NULL,'2026-10-01T10:00Z');
    INSERT INTO ai_chat_sessions VALUES('${SESSION}','p1');
    INSERT INTO chat_decisions(text,status,session_id,updated_at) VALUES('Use manual approval','open','${SESSION}','2026-10-28T17:00Z');
    INSERT INTO project_register_items(project_id,kind,title,status,updated_at) VALUES('p1','risk','Approval needs an owner','open','2026-10-28T16:00Z');
    INSERT INTO content_items(id,source,source_id,title,body,published_at,project_context,metadata) VALUES
      ('${EVENT}','graph-calendar','event-one','Design review','Discuss the proposal','2026-10-29T10:00Z','personal','{"attendees":["Sam"],"isCancelled":false}'),
      (gen_random_uuid(),'github-pr','pr-1','Updated PR','','2026-10-01T10:00Z','p1','{"updatedAt":"2026-10-28T15:00:00Z"}'),
      (gen_random_uuid(),'github-pr','pr-2','Reindex only','','2026-10-01T10:00Z','p1','{}'),
      (gen_random_uuid(),'github-pr','pr-3','Other project PR','','2026-10-28T15:00Z','p2','{}');
  `);
  const content = JSON.stringify({ title: 'Current spec', contentType: 'spec',
    contentJson: JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text: 'Every payment needs approval.' }], children: [] }]) });
  await db.query(`INSERT INTO notes(content,project_id,status,updated_at) VALUES($1,'p1','active','2026-10-28T14:00Z'),($1,'p2','active','2026-10-28T19:00Z')`, [content]);
  return db;
}

test('project changes use linked scope and source activity, never indexing time', async () => {
  const db = await fixture();
  try {
    const report = await getProjectChanges(pool(db), 'p1', '2026-10-28T00:00:00Z', NOW);
    assert.deepEqual(report.items.map(item => item.title), ['Current task', 'Use manual approval', 'Approval needs an owner', 'Updated PR', 'Current spec']);
    assert.equal(report.truncated, false);
    assert.ok(report.items.every(item => !item.title.includes('Other') && !item.title.includes('Reindex')));
    assert.ok(report.items.find(item => item.kind === 'note')?.href.startsWith('/think?noteId='));
    await assert.rejects(getProjectChanges(pool(db), 'missing', report.since, NOW), /not found/);
    await db.exec(`INSERT INTO tasks SELECT 'bulk-'||n,'Bulk task','p1','backlog',NULL,'2026-10-28T19:00Z' FROM generate_series(1,35) n`);
    const bounded = await getProjectChanges(pool(db), 'p1', report.since, NOW);
    assert.equal(bounded.items.length, 30);
    assert.equal(bounded.truncated, true);
  } finally { await db.close(); }
});

test('meeting preparation is manual, explicit-project and read-only with evidence', async () => {
  const db = await fixture();
  try {
    const invitation = await prepareMeeting(pool(db), EVENT, undefined, NOW);
    assert.equal(invitation.projectId, null);
    assert.equal(invitation.cockpit, null);
    assert.equal(invitation.notes.length, 0);
    assert.ok(invitation.limitations.some(item => item.includes('No workstream selected')));
    const brief = await prepareMeeting(pool(db), EVENT, 'p1', NOW);
    assert.equal(brief.notes.length, 1);
    assert.equal(brief.notes[0]?.text, 'Every payment needs approval.');
    assert.equal(brief.register[0]?.title, 'Approval needs an owner');
    assert.equal(brief.cockpit?.commitments.available, true);
    assert.ok(!JSON.stringify(brief).includes('Another project'));
    assert.equal((await db.query<{ n: number }>('SELECT COUNT(*)::int n FROM notes')).rows[0]?.n, 2);
    await assert.rejects(prepareMeeting(pool(db), 'invalid'), /valid calendar/);
    await assert.rejects(prepareMeeting(pool(db), EVENT, 'missing'), /not found/);
  } finally { await db.close(); }
});

const reflectionNote = (text: string): string => JSON.stringify({ title: 'Daily reflection', contentType: 'daily-reflection',
  contentJson: JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text }], children: [] }]) });
async function saveReflection(db: PGlite, date: string, text: string): Promise<void> {
  await db.query(`INSERT INTO notes(id,content,project_id,status,updated_at) VALUES($1,$2,'p2','active',NOW())`,
    [dailyReflectionNoteId(date), reflectionNote(text)]);
}

test('meeting preparation includes only recent reflections that mention the workstream or meeting title', async () => {
  const db = await fixture();
  try {
    await saveReflection(db, '2026-10-27', 'Project One needs a decision on approval owners.');
    await saveReflection(db, '2026-10-26', 'A quiet day on unrelated work.');
    await saveReflection(db, '2026-10-23', 'The design review slipped a week.');
    await saveReflection(db, '2026-10-10', 'Project One kickoff, more than two weeks ago.');
    const brief = await prepareMeeting(pool(db), EVENT, 'p1', NOW);
    assert.deepEqual(brief.reflections.map(item => item.date), ['2026-10-27', '2026-10-23']);
    assert.equal(brief.notes.length, 1);
    const invitation = await prepareMeeting(pool(db), EVENT, undefined, NOW);
    assert.deepEqual(invitation.reflections.map(item => item.date), ['2026-10-23']);
  } finally { await db.close(); }
});

test('reflection status continues from the last saved reflection and offers a missed working day', async () => {
  const db = await fixture();
  try {
    await db.exec(`CREATE TABLE daily_insights_reports(report_date DATE PRIMARY KEY, processed_at TIMESTAMPTZ);
      CREATE TABLE daily_insights_tasks(task_id TEXT, last_report_date DATE);
      ALTER TABLE tasks ADD COLUMN archived BOOLEAN DEFAULT false;
      INSERT INTO daily_insights_reports VALUES('2026-10-23','2026-10-23T08:00Z')`);
    await saveReflection(db, '2026-10-22', 'Thursday reflection.');
    const monday = new Date('2026-10-26T18:00:00Z');
    const status = await getDailyReflectionStatus(pool(db), monday);
    assert.equal(status.date, '2026-10-26');
    assert.equal(status.previousReflection?.date, '2026-10-22');
    assert.equal(status.missedReflectionDate, '2026-10-23');
    const catchUp = await getDailyReflectionStatus(pool(db), monday, '2026-10-23');
    assert.equal(catchUp.date, '2026-10-23');
    assert.equal(catchUp.reflectionNoteId, null);
    assert.equal(catchUp.missedReflectionDate, null);
    await saveReflection(db, '2026-10-23', 'Friday, caught up.');
    assert.equal((await getDailyReflectionStatus(pool(db), monday)).missedReflectionDate, null);
    await assert.rejects(getDailyReflectionStatus(pool(db), monday, '2026-10-27'), /future/);
  } finally { await db.close(); }
});

test('meeting preparation shows what to raise with attendees and outcomes recorded after earlier meetings of the same title', async () => {
  const db = await fixture();
  try {
    const earlier = '00000000-0000-4000-8000-000000000003';
    const outcome = '00000000-0000-4000-8000-000000000004';
    await db.query(`INSERT INTO content_items(id,source,source_id,title,published_at,project_context) VALUES($1,'graph-calendar','event-zero','design  REVIEW!','2026-10-22T10:00Z','personal')`, [earlier]);
    await db.query(`INSERT INTO notes(id,content,project_id,status,updated_at) VALUES($1,$2,'p2','active',NOW())`, [outcome, reflectionNote('Agreed to pilot with one team.')]);
    await linkMeetingOutcome(pool(db), await meetingEvent(pool(db), earlier), outcome);
    const person = (await db.query<{ id: string }>(`INSERT INTO people(name) VALUES('Sam') RETURNING id::text`)).rows[0]!.id;
    await db.query(`INSERT INTO person_agenda_items(person_id,text) VALUES($1,'Budget sign-off'),($1,'Already raised')`, [person]);
    await db.query(`UPDATE person_agenda_items SET status='raised' WHERE text='Already raised'`);
    const brief = await prepareMeeting(pool(db), EVENT, undefined, NOW);
    assert.deepEqual(brief.toRaise.map(entry => [entry.person, entry.items.map(item => item.text)]), [['Sam', ['Budget sign-off']]]);
    assert.deepEqual(brief.previousOutcomes.map(item => item.text), ['Agreed to pilot with one team.']);
    assert.equal(brief.outcomeNoteId, null);
    // The earlier meeting has no earlier outcome of its own, and reports the note recorded for it.
    const first = await prepareMeeting(pool(db), earlier, undefined, NOW);
    assert.equal(first.previousOutcomes.length, 0);
    assert.equal(first.outcomeNoteId, outcome);
    await db.query(`UPDATE notes SET status='archived' WHERE id=$1`, [outcome]);
    assert.equal((await prepareMeeting(pool(db), EVENT, undefined, NOW)).previousOutcomes.length, 0, 'a deleted outcome note is not shown');
  } finally { await db.close(); }
});

test('away mode stops reflection prompts and catch-up for the days away, and ends on the return date', async () => {
  const db = await fixture();
  try {
    await db.exec(`CREATE TABLE daily_insights_reports(report_date DATE PRIMARY KEY, processed_at TIMESTAMPTZ);
      CREATE TABLE daily_insights_tasks(task_id TEXT, last_report_date DATE);
      ALTER TABLE tasks ADD COLUMN archived BOOLEAN DEFAULT false;
      INSERT INTO daily_insights_reports VALUES('2026-10-23','2026-10-23T08:00Z')`);
    const thursday = new Date('2026-10-22T15:00:00Z');
    const friday = new Date('2026-10-23T17:30:00Z');
    const monday = new Date('2026-10-26T17:30:00Z');
    await assert.rejects(setAway(pool(db), { until: '2026-10-22' }, 'richard', thursday), /after the start/);
    await assert.rejects(setAway(pool(db), { from: '2026-10-21', until: '2026-10-26' }, 'richard', thursday), /past/);
    assert.deepEqual(await setAway(pool(db), { until: '2026-10-26' }, 'richard', thursday), { active: true, from: '2026-10-22', until: '2026-10-26' });
    assert.deepEqual((await getDailyReflectionStatus(pool(db), friday)).away, { until: '2026-10-26' });
    const back = await getDailyReflectionStatus(pool(db), monday);
    assert.equal(back.away, null, 'away ends on the return date');
    assert.equal(back.missedReflectionDate, null, 'a day away is not offered for catch-up');
    // Ending early keeps only the days already away.
    assert.equal((await endAway(pool(db), friday)).active, false);
    assert.equal((await getDailyReflectionStatus(pool(db), monday)).missedReflectionDate, '2026-10-23');
  } finally { await db.close(); }
});

test('upcoming calendar selects nearest first without changing the default timeline order', async () => {
  const db = await fixture();
  try {
    await db.exec(`INSERT INTO content_items(source,source_id,title,published_at,project_context) VALUES
      ('graph-calendar','near','Near','2026-10-29T09:00Z','personal'),
      ('graph-calendar','far','Far','2026-10-30T09:00Z','personal')`);
    const options = { source: 'graph-calendar', pageSize: 1, rangeStart: '2026-10-28T00:00Z', rangeEnd: '2026-11-01T00:00Z' };
    assert.equal((await queryTimeline(pool(db), { ...options, ascending: true })).items[0]?.title, 'Near');
    assert.equal((await queryTimeline(pool(db), options)).items[0]?.title, 'Far');
    assert.throws(() => changesSince('not a date', NOW), /valid timestamp/);
    assert.throws(() => changesSince('2027-01-01T00:00Z', NOW), /valid timestamp/);
  } finally { await db.close(); }
});
