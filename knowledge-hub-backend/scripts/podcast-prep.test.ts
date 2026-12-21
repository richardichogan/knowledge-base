import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import type { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import type { FoundryClient } from '../src/ai/foundryClient.js';
import { AiError, AiOutputLimitError } from '../src/types/errors.js';
import { AI_PODCAST_PREP_REQUEST_TIMEOUT_MS } from '../src/config/constants.js';
import { getToolDefinitions } from '../src/ai/chatToolDefinitions.js';
import { executeToolCall } from '../src/ai/chatTools.js';
import { articleProse } from '../src/utils/articleReading.js';
import { getSchedule } from '../src/ai/contentSchedule.js';
import { claimPodcastPrep, generatePodcastPrep, getPodcastPrepStatus, podcastPrepDue, podcastRecordingDate, savePodcastPrepSettings } from '../src/ai/podcastPrep.js';
import { isFreshEvidence, isMicrosoftRelevant, mapPodcastResearch, parsePodcastProposal, rankPodcastCandidates, selectPodcastSources, readPodcastSource, readPodcastEvidence, isNewsItem, showLaneScore, tavilyNewsTopic, renderPodcastBrief, selectEpisodeDocuments, summarisePodcastCoverage, type PodcastEvidence, type PodcastResearchPeriod, type PodcastTopic, type ShowEpisode } from '../src/ai/podcastPrepResearch.js';

const now = new Date('2026-10-15T06:00:00Z');
const recording = '2026-10-16';
const evidence: PodcastEvidence[] = Array.from({ length: 6 }, (_, i) => ({
  id: `source-${i + 1}`, title: `Announcement ${i + 1}`, date: '2026-10-14', text: 'Verified source text',
  url: `https://example.com/news/${i + 1}`,
}));
const topics: PodcastTopic[] = evidence.map((e, i) => ({
  title: `Enterprise topic ${i + 1}`, synopsis: {
    intro: 'Here is the development.',
    importance: 'It matters because enterprises need to make a decision.',
    impact: 'The practical impact is a change to the operating model.',
    gotchas: 'The caveat is that the evidence is still developing.',
  }, angle: 'An enterprise decision.', sourceIds: [e.id],
  showThreadId: i === 0 ? 'show-1' : null, showThread: i === 0 ? 'Agents need an HR-style owner; the new release makes that owner mandatory.' : '',
  priorCoverage: 'EP44: earlier discussion.', change: 'A new dated announcement changes the earlier conclusion.',
  handoff: 'Ask Sam about architectural consequences.', conclusion: 'Check the operational model.', question: 'Who owns the decision?',
}));
const archive: ShowEpisode[] = [{ id: 'show-1', title: 'What Would HR Do With an AI Agent?', date: '2026-10-06', thesis: 'Treat agents like staff.' }];
const researchPeriod: PodcastResearchPeriod = { from: '2026-10-09', through: recording };
const prepared = { proposal: { topics, warnings: [] }, evidence, warnings: [], archive, researchPeriod, researchCutoff: now.toISOString() };

async function fixture(): Promise<{ memory: PGlite; db: Pool }> {
  const memory = new PGlite();
  await memory.exec(`
    CREATE TABLE content_schedule(format text PRIMARY KEY,next_date date,interval_days int,note text,updated_at timestamptz DEFAULT NOW());
    INSERT INTO content_schedule VALUES('podcast','2026-10-16',14,NULL,NOW());
    CREATE TABLE content_items(id uuid,title text,body text,source text,metadata jsonb,published_at timestamptz,indexed_at timestamptz);
    CREATE TABLE ai_chat_sessions(id uuid PRIMARY KEY,title text,persona text,pinned boolean,note_id uuid,from_think boolean NOT NULL DEFAULT false,updated_at timestamptz DEFAULT NOW());
    CREATE TABLE ai_chat_messages(id serial PRIMARY KEY,session_id uuid,role text,content text,persona text,sources text[],context_used jsonb,next_steps text[],note_edit_receipt jsonb,created_at timestamptz DEFAULT NOW());
    CREATE TABLE chat_outputs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),session_id uuid,title text,kind text,format text,updated_at timestamptz DEFAULT NOW());
    CREATE TABLE chat_output_versions(output_id uuid,version int,content text,author text,note text,created_at timestamptz DEFAULT NOW(),PRIMARY KEY(output_id,version));
    CREATE TABLE notes(id uuid PRIMARY KEY,content text,project_id uuid,status text NOT NULL DEFAULT 'active');
    CREATE TABLE podcast_episodes(
      note_id uuid PRIMARY KEY,recording_date date UNIQUE,episode_number int,prep_session_id uuid,script_intro text NOT NULL DEFAULT '',
      script_cards jsonb NOT NULL DEFAULT '[]',script_note_id uuid,transcript text,transcript_filename text,transcript_uploaded_at timestamptz,
      show_notes_session_id uuid,show_notes_note_id uuid,revision int NOT NULL DEFAULT 1,
      prep_document_initialized boolean NOT NULL DEFAULT false,script_document_initialized boolean NOT NULL DEFAULT false,updated_at timestamptz DEFAULT NOW());`);
  await memory.exec(await readFile(new URL('../src/db/migrations/077_podcast_prep.sql', import.meta.url), 'utf8'));
  await memory.exec(await readFile(new URL('../src/db/migrations/249_podcast_prep_overrides.sql', import.meta.url), 'utf8'));
  const query = (sql: string, values?: unknown[]) => memory.query(sql, values);
  const client = { query, release: () => undefined };
  const db = { query, connect: async () => client } as unknown as Pool;
  return { memory, db };
}

test('Thursday preparation is recording-aware and DST-safe, with bounded daytime catch-up', () => {
  assert.equal(podcastPrepDue(recording, now), true);
  assert.equal(podcastPrepDue(recording, new Date('2026-10-15T05:59:00Z')), false);
  assert.equal(podcastPrepDue('2026-10-23', now), false);
  assert.equal(podcastPrepDue('2026-10-19', now), false);
  assert.equal(podcastPrepDue(recording, new Date('2026-10-15T17:00:00Z')), false);
  assert.equal(podcastPrepDue('2026-10-30', new Date('2026-10-29T07:00:00Z')), true);
  assert.equal(podcastPrepDue('2026-10-30', new Date('2026-10-29T06:59:00Z')), false);
  assert.equal(podcastPrepDue(recording, new Date('2026-10-16T06:00:00Z')), false);
  const window = { startHour: 10, endHour: 12 };
  assert.equal(podcastPrepDue(recording, new Date('2026-10-15T08:59:00Z'), window), false);
  assert.equal(podcastPrepDue(recording, new Date('2026-10-15T09:00:00Z'), window), true);
  assert.equal(podcastPrepDue(recording, new Date('2026-10-15T11:00:00Z'), window), false);
  assert.equal(podcastPrepDue('2026-10-23', new Date('2026-10-15T09:00:00Z'), window), false);
});

test('an explicitly documented Monday release resolves to Friday without rewriting the schedule; calendar recording dates take precedence', () => {
  const entry = { format: 'podcast' as const, next: '2026-10-19', daysAway: 4, intervalDays: 14,
    note: 'Recorded on Fridays, released the following Monday; alternates weeks with the newsletter' };
  assert.equal(podcastRecordingDate(entry, now), recording);
  assert.equal(podcastRecordingDate({ ...entry, note: null }, now), '2026-10-19');
  assert.equal(podcastRecordingDate({ ...entry, dateSource: 'calendar' }, now), '2026-10-19');
  assert.equal(podcastRecordingDate(entry, new Date('2026-10-17T06:00Z')), '2026-10-30');
  assert.equal(podcastRecordingDate({ ...entry, cancelledDates: [recording] }, now), '2026-10-30');
  assert.equal(entry.next, '2026-10-19');
});

test('shortlist renders conversational scripts, dated links, reserves and prior coverage without a key-facts list', () => {
  const parsed = parsePodcastProposal(JSON.stringify({ topics, warnings: [] }), evidence, archive);
  assert.equal(parsed.topics.length, 6);
  assert.equal(parsed.topics[0]?.synopsis.gotchas, 'The caveat is that the evidence is still developing.');
  const markdown = renderPodcastBrief(recording, { ...prepared, proposal: parsed }, now);
  assert.match(markdown, /Recommended running order/);
  assert.match(markdown, /Research period: 2026-10-09 through 2026-10-16 \(inclusive\)/);
  assert.match(markdown, /Conversational script drafts/);
  assert.match(markdown, /The practical impact is a change to the operating model\./);
  assert.doesNotMatch(markdown, /Key Facts|Evidence-backed point/);
  assert.match(markdown, /https:\/\/example.com\/news\/1/);
  assert.match(markdown, /EP44/);
  assert.match(markdown, /\(reserve\)/);
  assert.match(markdown, /Continues Cloudy thread:\*\* "What Would HR Do With an AI Agent\?" \(2026-10-06\)/);
  assert.throws(() => parsePodcastProposal(JSON.stringify({ topics: [{ ...topics[0], sourceIds: ['invented'] }], warnings: [] }), evidence, archive), /unknown news source/);
  assert.throws(() => parsePodcastProposal(JSON.stringify({ topics: [topics[0], topics[0]], warnings: [] }), evidence, archive), /distinct/);
  assert.throws(() => parsePodcastProposal(JSON.stringify({ topics: [{ ...topics[0], synopsis: { ...topics[0]!.synopsis, gotchas: '' } }], warnings: [] }), evidence, archive), /empty field/);
  assert.match(parsePodcastProposal(JSON.stringify({ topics: [], warnings: [] }), []).warnings[0]!, /incomplete/);
  assert.throws(() => parsePodcastProposal(JSON.stringify({ topics: [{ ...topics[0], showThreadId: '' }], warnings: [] }), evidence, archive), /lead topic must continue/);
  assert.throws(() => parsePodcastProposal(JSON.stringify({ topics: [{ ...topics[0], showThreadId: 'show-99' }], warnings: [] }), evidence, archive), /unknown Cloudy episode/);
  assert.throws(() => parsePodcastProposal(JSON.stringify({ topics: [{ ...topics[0], showThread: '' }], warnings: [] }), evidence, archive), /empty field/);
  assert.equal(isFreshEvidence('2026-10-14', new Date('2026-10-06'), now), true);
  assert.equal(isFreshEvidence('2026-10-06', new Date('2026-10-06'), now), true);
  assert.equal(isFreshEvidence('2026-10-01', new Date('2026-10-06'), now), false);
  assert.equal(isFreshEvidence('unknown', new Date('2026-10-06'), now), false);
  assert.equal(isFreshEvidence('2026-10-17', new Date('2026-10-06'), now), false);
});

test('episode selection groups transcript/show notes, keeps complete bodies, and does not let a recently edited older episode displace newer ones', () => {
  const rows = ['Cloudy: EP42', 'Cloudy: Episode 44: Show Notes', 'Cloudy: Episode 44 | Transcript', 'CLOUDY: EP43 | Discussion'].map((title, i) => ({
    id: String(i), title, body: 'x'.repeat(42_853), date: '2026-10-06', url: null, metadata: {},
  }));
  const selected = selectEpisodeDocuments(rows);
  assert.deepEqual([...selected.keys()], ['44', '43']);
  assert.equal(selected.get('44')?.length, 2);
});

test('episode coverage uses CMS blog numbering, not the RSS GUID or Spotify numbering', () => {
  const cms = (number: number) => ({
    id: String(number), title: 'Show notes without an episode number', body: 'Full show notes',
    date: '2026-11-30', url: `https://themicrosoftcloudblog.com/2026/11/ep${number}-show/`,
    source: 'cms-podcast-show-notes', metadata: { podcastEpisode: '51183057-08bf-44e2-abd8-b0d8590a1ab2' },
  });
  assert.deepEqual([...selectEpisodeDocuments([cms(48), cms(49)], '50').keys()], ['49', '48']);
  const transcript = { episode: '49', row: { ...cms(49), body: 'Full transcript' } };
  assert.deepEqual(selectEpisodeDocuments([cms(48), cms(49)], null, [transcript]).get('49')?.map(row => row.body), ['Full transcript']);
  assert.equal(selectEpisodeDocuments([{ ...cms(49), source: 'note' }]).size, 0);
  assert.deepEqual([...selectEpisodeDocuments([{ ...cms(49), title: 'Episode 48 show notes' }]).keys()], ['48']);
  assert.deepEqual([...selectEpisodeDocuments([{ ...cms(49), metadata: { podcastEpisode: '50' } }]).keys()], ['49']);
  assert.deepEqual([...selectEpisodeDocuments([{ ...cms(49), title: 'Episode 49 show notes', url: null,
    metadata: { podcastEpisode: '50' } }]).keys()], ['49']);
  assert.equal(selectEpisodeDocuments([{ ...cms(49), url: null, metadata: { podcastEpisode: '50' } }]).size, 0);
  assert.equal(selectEpisodeDocuments([cms(0)]).has('0'), true);
});

test('episode selection skips the episode being recorded and prefers an uploaded transcript over show notes', () => {
  const doc = (title: string, body: string) => ({ id: title, title, body, date: '2026-10-06', url: null, metadata: {} });
  const rows = [doc('Cloudy: EP47 | Prep', 'prep'), doc('Cloudy: Episode 46: Show Notes', 'notes'), doc('Cloudy: Episode 45: Show Notes', 'notes')];
  const transcripts = [{ episode: '46', row: doc('Episode 46 transcript', 'full transcript') }];
  const selected = selectEpisodeDocuments(rows, '47', transcripts);
  assert.deepEqual([...selected.keys()], ['46', '45']);
  assert.deepEqual(selected.get('46')?.map((d) => d.body), ['full transcript']);
});

test('schedule reads are non-mutating, calendar overrides win, and explicit cancellations do not prepare the cancelled recording', async () => {
  const { memory, db } = await fixture();
  try {
    await memory.exec("UPDATE content_schedule SET next_date='2026-10-02'");
    const schedule = await getSchedule(db, now, false);
    assert.equal(schedule.podcast.next, recording);
    assert.equal((await memory.query<{ date: string }>("SELECT to_char(next_date,'YYYY-MM-DD') AS date FROM content_schedule")).rows[0]?.date, '2026-10-02');
    await memory.exec(`INSERT INTO content_items VALUES(gen_random_uuid(),'Podcast Record',NULL,'graph-calendar','{"isCancelled":true}','2026-10-16T09:00Z',NOW())`);
    assert.equal((await getSchedule(db, now, false)).podcast.next, '2026-10-30');
    await memory.exec(`INSERT INTO content_items VALUES(gen_random_uuid(),'Podcast Record',NULL,'graph-calendar','{}','2026-10-23T09:00Z',NOW())`);
    assert.equal((await getSchedule(db, now, false)).podcast.next, '2026-10-23');
  } finally { await memory.close(); }
});

test('once the recording-day "Podcast Record" event has ended, the next recording is due and today is no longer current', async () => {
  const { memory, db } = await fixture();
  try {
    await memory.exec(`INSERT INTO content_items VALUES(gen_random_uuid(),'Podcast Record',NULL,'graph-calendar',
      '{"start":"2026-10-16T09:00:00.000Z","end":"2026-10-16T10:00:00.000Z"}','2026-10-16T09:00Z',NOW())`);
    assert.equal((await getSchedule(db, new Date('2026-10-16T09:30:00Z'), false)).podcast.next, recording);
    const after = await getSchedule(db, new Date('2026-10-16T10:05:00Z'), false);
    assert.equal(after.podcast.next, '2026-10-30');
    assert.deepEqual(after.podcast.recordedDates, [recording]);
    assert.equal(podcastRecordingDate({ ...after.podcast, next: '2026-10-19', dateSource: 'schedule',
      note: 'Recorded on Fridays, released the following Monday' }, new Date('2026-10-16T10:05:00Z')), '2026-10-30');
    assert.equal((await getPodcastPrepStatus(db, new Date('2026-10-16T10:05:00Z'))).nextRecording, '2026-10-30');
  } finally { await memory.close(); }
});

test('leases prevent duplicate jobs, honour retry cooldown, recover interruption, and stop after three automatic attempts', async () => {
  const { memory, db } = await fixture();
  try {
    assert.ok(await claimPodcastPrep(db, recording, false));
    assert.equal(await claimPodcastPrep(db, recording, false), null);
    assert.equal(await claimPodcastPrep(db, recording, true), null);
    await memory.exec("UPDATE podcast_prep_runs SET status='failed',retry_at=NOW()+interval '15 minutes'");
    assert.equal(await claimPodcastPrep(db, recording, false), null);
    await memory.exec("UPDATE podcast_prep_runs SET retry_at=NOW()-interval '1 minute'");
    assert.ok(await claimPodcastPrep(db, recording, false));
    await memory.exec("UPDATE podcast_prep_runs SET started_at=NOW()-interval '31 minutes'");
    assert.equal((await getPodcastPrepStatus(db, now)).run?.status, 'failed');
    assert.ok(await claimPodcastPrep(db, recording, false));
    await memory.exec("UPDATE podcast_prep_runs SET started_at=NOW()-interval '31 minutes'");
    assert.equal(await claimPodcastPrep(db, recording, false), null);
    assert.equal((await getPodcastPrepStatus(db, now)).run?.status, 'failed');
    assert.ok(await claimPodcastPrep(db, recording, true));
  } finally { await memory.close(); }
});

test('one-off dates save without changing the schedule and generation uses the selected research period', async () => {
  const { memory, db } = await fixture();
  try {
    const saved = await savePodcastPrepSettings(db, {
      scheduledRecording: recording,
      recordingDate: '2026-10-19',
      researchFrom: '2026-10-12',
      researchThrough: '2026-10-19',
      expectedRevision: 0,
    }, now);
    assert.equal(saved.nextRecording, '2026-10-19');
    assert.equal(saved.researchFrom, '2026-10-12');
    assert.equal(saved.researchThrough, '2026-10-19');
    assert.equal(saved.oneOffOverride, true);
    assert.equal((await getSchedule(db, now, false)).podcast.next, recording);
    await assert.rejects(savePodcastPrepSettings(db, {
      scheduledRecording: recording,
      recordingDate: '2026-10-19',
      researchFrom: '2026-10-20',
      researchThrough: '2026-10-19',
      expectedRevision: 1,
    }, now), /on or before its end date/);
    assert.equal((await getPodcastPrepStatus(db, now)).nextRecording, '2026-10-19');
    await assert.rejects(savePodcastPrepSettings(db, {
      scheduledRecording: recording, recordingDate: '2026-10-18',
      researchFrom: '2026-10-11', researchThrough: '2026-10-18', expectedRevision: 0,
    }, now), /changed since they were loaded/);
    assert.equal((await getPodcastPrepStatus(db, now)).nextRecording, '2026-10-19');

    let receivedPeriod: PodcastResearchPeriod | undefined;
    const status = await generatePodcastPrep(db, true, now, false, async (_db, _date, _previous, _now, _signal, period) => {
      receivedPeriod = period;
      return { ...prepared, researchPeriod: period!, researchCutoff: now.toISOString() };
    });
    assert.deepEqual(receivedPeriod, { from: '2026-10-12', through: '2026-10-19' });
    assert.equal(status.run?.recordingDate, '2026-10-19');
    const brief = await memory.query<{ content: string }>("SELECT content FROM ai_chat_messages WHERE role='assistant'");
    assert.match(String(brief.rows[0]?.content), /Research period: 2026-10-12 through 2026-10-19 \(inclusive\)/);
  } finally { await memory.close(); }
});

test('Athena can read and revision-check one-off Podcast Prep date changes through its tools', async () => {
  const { memory, db } = await fixture();
  try {
    const definitions = await getToolDefinitions({ external: false });
    assert.ok(definitions.some(tool => tool.function.name === 'get_podcast_prep'));
    assert.ok(definitions.some(tool => tool.function.name === 'save_podcast_prep_dates'));
    const initial = await executeToolCall(db, 'get_podcast_prep', '{}') as { scheduledRecording: string; settingsRevision: number };
    assert.ok(initial.scheduledRecording);
    assert.equal(initial.settingsRevision, 0);
    const changedRecording = new Date(`${initial.scheduledRecording}T12:00:00Z`);
    changedRecording.setUTCDate(changedRecording.getUTCDate() + 1);
    const recordingDate = changedRecording.toISOString().slice(0, 10);
    changedRecording.setUTCDate(changedRecording.getUTCDate() - 7);
    const researchFrom = changedRecording.toISOString().slice(0, 10);
    const saved = await executeToolCall(db, 'save_podcast_prep_dates', JSON.stringify({
      scheduledRecording: initial.scheduledRecording, recordingDate,
      researchFrom, researchThrough: recordingDate, expectedRevision: initial.settingsRevision,
    })) as { nextRecording: string; researchFrom: string; researchThrough: string; settingsRevision: number };
    assert.deepEqual([saved.nextRecording, saved.researchFrom, saved.researchThrough, saved.settingsRevision],
      [recordingDate, researchFrom, recordingDate, 1]);
    const readBack = await executeToolCall(db, 'get_podcast_prep', '{}') as { nextRecording: string; settingsRevision: number };
    assert.deepEqual([readBack.nextRecording, readBack.settingsRevision], [recordingDate, 1]);
    assert.equal((await getSchedule(db, now, false)).podcast.next, recording);
  } finally { await memory.close(); }
});

test('generation posts the brief into the conversation and refresh reads the conversation', async () => {
  const { memory, db } = await fixture();
  try {
    const noteId = '00000000-0000-4000-8000-000000000001';
    await memory.query(`INSERT INTO notes(id,content) VALUES($1,$2)`, [
      noteId, JSON.stringify({ title: 'Prepared episode', contentType: 'podcast-episode', contentJson: '[]' }),
    ]);
    await memory.query(`INSERT INTO podcast_episodes(note_id,recording_date,prep_document_initialized)
      VALUES($1,$2,true)`, [noteId, recording]);
    const status = await generatePodcastPrep(db, true, now, false, async () => prepared);
    assert.equal(status.run?.status, 'ready');
    const run = status.run!;
    assert.ok(run.generatedAt);
    assert.equal(run.outputId, null);
    assert.equal((await memory.query('SELECT * FROM chat_outputs')).rows.length, 0);
    const briefs = await memory.query<{ content: string }>("SELECT content FROM ai_chat_messages WHERE role='assistant'");
    assert.equal(briefs.rows.length, 1);
    assert.match(String(briefs.rows[0]?.content), /# Podcast preparation: 2026-10-16/);
    const savedBrief = await executeToolCall(db, 'read_past_chat', JSON.stringify({ sessionId: run.sessionId }));
    assert.match(JSON.stringify(savedBrief), /Research period: 2026-10-09 through 2026-10-16 \(inclusive\)/);
    await memory.query(`INSERT INTO ai_chat_messages(session_id,role,content) VALUES($1,'user','Prefer commercial implications')`, [run.sessionId]);
    let received = '';
    const refreshed = await generatePodcastPrep(db, true, now, false, async (_db, _date, previous) => { received = previous; return prepared; });
    assert.match(received, /# Podcast preparation: 2026-10-16/);
    assert.match(received, /Prefer commercial implications/);
    assert.equal(refreshed.run?.sessionId, run.sessionId);
    assert.equal((await memory.query("SELECT * FROM ai_chat_messages WHERE role='assistant'")).rows.length, 2);
    assert.equal((await memory.query("SELECT * FROM ai_chat_messages WHERE role='user'")).rows.length, 1);
    assert.equal((await memory.query<{ persona: string }>('SELECT persona FROM ai_chat_sessions')).rows[0]?.persona, 'podcast_prep');
    await generatePodcastPrep(db, false, now, false, async () => { throw new Error('Already prepared: must not rerun'); });
  } finally { await memory.close(); }
});

test('failed research is visible and rescheduled recordings cannot publish into the wrong brief', async () => {
  const { memory, db } = await fixture();
  try {
    await assert.rejects(generatePodcastPrep(db, true, now, false, async () => { throw new Error('Research unavailable'); }), /Research unavailable/);
    assert.equal((await getPodcastPrepStatus(db, now)).run?.status, 'failed');
    assert.equal((await memory.query("SELECT * FROM ai_chat_messages WHERE role='assistant'")).rows.length, 0);
    await assert.rejects(generatePodcastPrep(db, true, now, false, async () => {
      await memory.exec("UPDATE content_schedule SET next_date='2026-10-23'");
      return prepared;
    }), /dates changed/);
    assert.equal((await memory.query("SELECT * FROM ai_chat_messages WHERE role='assistant'")).rows.length, 0);
    await memory.exec("UPDATE content_schedule SET next_date='2026-10-16'");
    await assert.rejects(generatePodcastPrep(db, true, now, false, async () => {
      await savePodcastPrepSettings(db, {
        scheduledRecording: recording, recordingDate: recording,
        researchFrom: '2026-10-08', researchThrough: recording, expectedRevision: 0,
      }, now);
      return prepared;
    }), /dates changed/);
    assert.equal((await memory.query("SELECT * FROM ai_chat_messages WHERE role='assistant'")).rows.length, 0);
    await savePodcastPrepSettings(db, {
      scheduledRecording: recording, recordingDate: recording,
      researchFrom: researchPeriod.from, researchThrough: researchPeriod.through, expectedRevision: 1,
    }, now);
    await assert.rejects(generatePodcastPrep(db, true, now, false, async () => {
      await memory.exec("UPDATE podcast_prep_runs SET started_at=NOW()-interval '31 minutes'");
      return prepared;
    }), /lease expired/);
    assert.equal((await memory.query("SELECT * FROM ai_chat_messages WHERE role='assistant'")).rows.length, 0);
    await memory.exec("UPDATE content_schedule SET next_date='2026-10-19'");
    assert.match((await getPodcastPrepStatus(db, now)).scheduleWarning!, /not a Friday/);
  } finally { await memory.close(); }
});

test('podcast research ranks Cloudy-lane Microsoft AI news first and drops off-lane Microsoft news', () => {
  const generic = { title: 'Startup raises funding for AI agents', url: 'https://example.com/a', date: '2026-10-14T10:00:00Z', text: 'General industry news' };
  const msText = { title: 'New enterprise agent pricing', url: 'https://example.com/b', date: '2026-10-12T10:00:00Z', text: 'Microsoft 365 Copilot licensing changes' };
  const msHost = { title: 'Announcing new capabilities', url: 'https://azure.microsoft.com/blog/x', date: '2026-10-11T10:00:00Z', text: '' };
  const chips = { title: 'Powering Azure infrastructure from grid to chip', url: 'https://azure.microsoft.com/blog/y', date: '2026-10-15T10:00:00Z', text: 'Datacentre power and racks.' };
  const governance = { title: 'Microsoft publishes agent accountability guidance', url: 'https://blogs.microsoft.com/z', date: '2026-10-08T10:00:00Z', text: 'Copilot agents need governance, oversight and audit.' };
  assert.equal(isMicrosoftRelevant(generic), false);
  assert.equal(isMicrosoftRelevant(msText), true);
  assert.equal(isMicrosoftRelevant(msHost), true);
  assert.equal(showLaneScore(chips), 0);
  assert.equal(showLaneScore(msHost), 0);
  assert.ok(showLaneScore(governance) > showLaneScore(generic));
  assert.equal(isNewsItem({ title: 'AZ-900 Microsoft Azure Fundamentals', url: 'https://www.spoclearn.com/us/course/az-900-training' }), false);
  assert.equal(isNewsItem({ title: 'GitHub Copilot app for Beginners', url: 'https://github.blog/ai/copilot-beginners' }), false);
  assert.equal(isNewsItem({ title: 'Agents overview', url: 'https://learn.microsoft.com/en-us/copilot/agents' }), false);
  assert.equal(isNewsItem(governance), true);
  assert.deepEqual(rankPodcastCandidates([generic, chips, msHost, msText, governance]).map((c) => c.url),
    [governance.url, msText.url, generic.url, chips.url, msHost.url]);
  const ranked = { ...msText, url: 'https://example.com/discover', discoverRank: 82.4 };
  const lowerRanked = { ...governance, url: 'https://example.com/discover-low', discoverRank: 40 };
  assert.deepEqual(rankPodcastCandidates([governance, lowerRanked, generic, ranked]).map((c) => c.url),
    [ranked.url, lowerRanked.url, governance.url, generic.url], 'Ranked Discover articles lead in-lane Microsoft web hits, highest rank first');
  const brief = renderPodcastBrief(recording, { ...prepared, evidence: evidence.map((e, i) => i === 0 ? { ...e, discoverRank: 82.4 } : e) }, now);
  assert.match(brief, /Discover rank 82\.4/);
  assert.match(brief, /web news search/);
});

test('podcast sources mix Discover and web news search instead of Discover filling every slot', () => {
  const item = (url: string, discoverRank?: number) => ({ title: 'Microsoft Copilot governance update', url, date: '2026-10-14', text: '',
    ...(discoverRank !== undefined ? { discoverRank } : {}) });
  const discover = Array.from({ length: 20 }, (_, i) => item(`https://example.com/d/${i}`, 90 - i));
  const web = Array.from({ length: 3 }, (_, i) => item(`https://example.com/w/${i}`));
  const dupe = item('https://example.com/d/5');
  const picked = selectPodcastSources([...discover, ...web, dupe], 8, () => true);
  assert.equal(picked.length, 8);
  assert.deepEqual(picked.filter((c) => c.discoverRank === undefined).map((c) => c.url), web.map((w) => w.url), 'every web source is kept');
  assert.deepEqual(picked.filter((c) => c.discoverRank !== undefined).map((c) => c.discoverRank), [90, 89, 88, 87, 86], 'Discover fills the rest in rank order');
  assert.equal(selectPodcastSources([dupe, discover[5]!], 8, () => true)[0]!.discoverRank, 85, 'a URL found by both keeps its Discover rank');
  assert.equal(selectPodcastSources(web, 8, () => true).length, 3, 'web alone still works');
});

test('article reader uses the longest article region, not a byline card', () => {
  const body = 'Microsoft announced new Copilot licensing. '.repeat(40);
  const html = `<html><body><article><h1>Title</h1></article><main><article><p>${body}</p></article></main></body></html>`;
  assert.ok(articleProse(html).length >= 800);
  assert.ok(articleProse(html).includes('Copilot licensing'));
});

test('Tavily news topic is only sent when the schema accepts it', () => {
  assert.equal(tavilyNewsTopic({ enum: ['general'] }), undefined);
  assert.equal(tavilyNewsTopic({ enum: ['general', 'news'] }), 'news');
  assert.equal(tavilyNewsTopic({ type: 'string' }), undefined);
  assert.equal(tavilyNewsTopic(undefined), undefined);
});

test('Tech Community reads the requested full article from page data, never related articles or descriptions', () => {
  const body = '<p>Microsoft Entra identity governance announcement.</p>'.repeat(30);
  const data = { props: { pageProps: { apolloState: {
    'BlogTopicMessage:message:4556460': { body },
    'BlogTopicMessage:message:999': { body: '<p>Unrelated article</p>'.repeat(100) },
  } } } };
  const html = `<html><head><script type="application/ld+json">{"description":"Summary only"}</script></head><body>Loading...
    <script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script></body></html>`;
  const result = articleProse(html, 'https://techcommunity.microsoft.com/blog/entra/example/4556460');
  assert.ok(result.length > 800);
  assert.match(result, /identity governance announcement/);
  assert.doesNotMatch(result, /Unrelated|Loading|Summary only/);
  assert.throws(() => articleProse(html, 'https://techcommunity.microsoft.com/blog/entra/missing/123'), /requested article body/);
});

test('Tech Community pages without embedded article data fail instead of extracting generic page text', () => {
  const html = `<html><body><main><article>${'<p>Related Microsoft article teaser and navigation text.</p>'.repeat(40)}</article></main></body></html>`;
  assert.throws(() => articleProse(html, 'https://techcommunity.microsoft.com/blog/entra/example/4556460'), /__NEXT_DATA__/);
  assert.throws(() => articleProse(html, 'https://techcommunity.microsoft.com/blog/entra/no-id'), /__NEXT_DATA__/);
  const data = `<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"apolloState":{}}}}</script>`;
  assert.throws(() => articleProse(data, 'https://techcommunity.microsoft.com/blog/entra/no-id'), /article ID/);
});

test('research workers preserve order, run at most three requests and propagate source failures', async () => {
  let active = 0;
  let peak = 0;
  const result = await mapPodcastResearch([30, 5, 10, 1, 2], async (delay) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, delay));
    active--;
    return delay;
  });
  assert.deepEqual(result, [30, 5, 10, 1, 2]);
  assert.equal(peak, 3);
  await assert.rejects(mapPodcastResearch([1, 2], async () => { throw new Error('Source returned HTTP 403'); }), /HTTP 403/);
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(mapPodcastResearch([1, 2, 3, 4], async () => {
    calls++;
    controller.abort(new Error('Preparation deadline'));
    return 1;
  }, controller.signal), /deadline/);
  assert.equal(calls, 1);
});

test('coverage retries only the capped chunk with a larger allowance and retains successful summaries', async () => {
  const calls: Array<{ text: string; tokens: number | undefined }> = [];
  const client: Pick<FoundryClient, 'chat'> = {
    chat: async (_model, messages, tokens, timeout) => {
      assert.equal(timeout, AI_PODCAST_PREP_REQUEST_TIMEOUT_MS);
      const input = JSON.parse(String(messages[1]?.content)) as { text: string };
      calls.push({ text: input.text, tokens });
      if (input.text === 'Long source' && tokens === 1500) throw new AiOutputLimitError();
      return `Complete summary of ${input.text}`;
    },
  };
  const doc = { title: 'Episode 44', date: '2026-10-06', url: null };
  const summaries = await mapPodcastResearch(['Short source', 'Long source'],
    body => summarisePodcastCoverage('44', doc, body, undefined, client));
  assert.deepEqual(summaries, ['Complete summary of Short source', 'Complete summary of Long source']);
  assert.deepEqual(calls.filter(c => c.text === 'Short source').map(c => c.tokens), [1500]);
  assert.deepEqual(calls.filter(c => c.text === 'Long source').map(c => c.tokens), [1500, 3000]);
});

test('coverage splits only after its bounded retry and includes every source character in order', async () => {
  const doc = { title: 'Episode 44', date: '2026-10-06', url: 'https://example.test/episode' };
  const source = 'First argument.\nSecond argument.\nThird argument.';
  const calls: Array<{ text: string; tokens: number | undefined }> = [];
  const client: Pick<FoundryClient, 'chat'> = {
    chat: async (_model, messages, tokens) => {
      const input = JSON.parse(String(messages[1]?.content)) as typeof doc & { text: string; episode: string };
      assert.equal(input.episode, '44');
      assert.equal(input.title, doc.title);
      assert.equal(input.date, doc.date);
      assert.equal(input.url, doc.url);
      calls.push({ text: input.text, tokens });
      if (input.text === source) throw new AiOutputLimitError();
      return input.text;
    },
  };
  const result = await summarisePodcastCoverage('44', doc, source, undefined, client);
  assert.deepEqual(calls.map(c => c.tokens), [1500, 3000, 1500, 1500]);
  assert.equal(calls[2]!.text + calls[3]!.text, source);
  assert.equal(result, `${calls[2]!.text}\n\n${calls[3]!.text}`);
});

test('coverage recovery remains bounded and propagates outages and cancellation without extra calls', async () => {
  const doc = { title: 'Episode 44', date: '2026-10-06', url: null };
  let calls = 0;
  const limited: Pick<FoundryClient, 'chat'> = {
    chat: async () => { calls++; throw new AiOutputLimitError(); },
  };
  await assert.rejects(summarisePodcastCoverage('44', doc, 'Complete source', undefined, limited), AiOutputLimitError);
  assert.equal(calls, 4, 'one original retry, then one half retry without recursive splitting');
  calls = 0;
  const outage = new AiError('Provider unavailable');
  const offline: Pick<FoundryClient, 'chat'> = { chat: async () => { calls++; throw outage; } };
  await assert.rejects(summarisePodcastCoverage('44', doc, 'Complete source', undefined, offline), error => error === outage);
  assert.equal(calls, 1);
  calls = 0;
  const controller = new AbortController();
  const stopped: Pick<FoundryClient, 'chat'> = {
    chat: async () => { calls++; controller.abort(new Error('Preparation deadline')); throw new AiOutputLimitError(); },
  };
  await assert.rejects(summarisePodcastCoverage('44', doc, 'Complete source', controller.signal, stopped), /Preparation deadline/);
  assert.equal(calls, 1);
});

test('preparation deadline fails the run and never saves a late result or an empty success', async () => {
  const { memory, db } = await fixture();
  try {
    let finish!: (value: typeof prepared) => void;
    const delayed = new Promise<typeof prepared>((resolve) => { finish = resolve; });
    await assert.rejects(generatePodcastPrep(db, true, now, false, () => delayed, 20), /deadline/);
    assert.equal((await getPodcastPrepStatus(db, now)).run?.status, 'failed');
    finish(prepared);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal((await memory.query("SELECT * FROM ai_chat_messages WHERE role='assistant'")).rows.length, 0);
    await assert.rejects(generatePodcastPrep(db, true, now, false, async () => ({
      proposal: { topics: [], warnings: [] }, evidence: [], warnings: [], archive: [],
      researchPeriod, researchCutoff: now.toISOString(),
    })), /no evidenced topics/);
    assert.equal((await memory.query("SELECT * FROM ai_chat_messages WHERE role='assistant'")).rows.length, 0);
  } finally { await memory.close(); }
});

test('a terminal research failure cancels outstanding work before recording failure', async () => {
  const { memory, db } = await fixture();
  try {
    let cancelled = false;
    const failure = new Error('Coverage provider failed');
    await assert.rejects(generatePodcastPrep(db, true, now, false, async (_db, _date, _previous, _now, signal) => {
      assert.ok(signal);
      signal.addEventListener('abort', () => {
        cancelled = true;
        assert.equal(signal.reason, failure);
      }, { once: true });
      throw failure;
    }), error => error === failure);
    assert.equal(cancelled, true);
    assert.equal((await getPodcastPrepStatus(db, now)).run?.status, 'failed');
    assert.equal((await memory.query("SELECT * FROM ai_chat_messages WHERE role='assistant'")).rows.length, 0);
  } finally { await memory.close(); }
});

test('podcast source reads surface HTTP and extraction failures instead of returning summaries', async () => {
  const fetch = mock.method(globalThis, 'fetch', async () => new Response('Forbidden', { status: 403 }));
  try {
    await assert.rejects(readPodcastSource('https://microsoft.com/article'), /https:\/\/microsoft.com\/article: Page returned HTTP 403/);
    fetch.mock.mockImplementation(async () => new Response('<html><main>Just a title</main></html>', { headers: { 'content-type': 'text/html' } }));
    await assert.rejects(readPodcastSource('https://microsoft.com/article'), /Article extraction returned 12 characters/);
    const body = 'Microsoft Copilot enterprise governance. '.repeat(30);
    fetch.mock.mockImplementation(async () => new Response(`<html><article><p>${body}</p></article></html>`, { headers: { 'content-type': 'text/html' } }));
    assert.equal(await readPodcastSource('https://microsoft.com/article'), body.trim());
  } finally { fetch.mock.restore(); }
});

test('unreadable news sources are replaced in ranked order, reported and never cited as evidence', async () => {
  const candidates = Array.from({ length: 20 }, (_, i) => ({
    title: `Article ${i}`, url: `https://example.test/${i}`, date: '2026-10-28', discoverRank: i,
  }));
  const read: string[] = [];
  const result = await readPodcastEvidence(candidates, undefined, async url => {
    read.push(url);
    if (url.endsWith('/1')) throw new Error('Article extraction returned an access challenge');
    return `Read article ${url}. `.repeat(40);
  });
  assert.equal(result.evidence.length, 16);
  assert.equal(read.length, 17);
  assert.deepEqual(result.evidence.map(e => e.url), candidates.filter((_, i) => i !== 1).slice(0, 16).map(c => c.url));
  assert.deepEqual(result.evidence.map(e => e.id), Array.from({ length: 16 }, (_, i) => `source-${i + 1}`));
  assert.equal(result.evidence[0]?.discoverRank, 0);
  assert.match(result.warnings[0]!, /Article 1.*https:\/\/example.test\/1.*access challenge/);
  const brief = renderPodcastBrief(recording, { ...prepared, warnings: result.warnings }, now);
  assert.match(brief, /Research limitations/);
  assert.match(brief, /Unavailable source excluded: Article 1/);
});

test('source replacement stops at its read budget and never turns a total source outage into a brief', async () => {
  const candidates = Array.from({ length: 40 }, (_, i) => ({
    title: `Article ${i}`, url: `https://example.test/${i}`, date: '2026-10-28',
  }));
  let calls = 0;
  await assert.rejects(readPodcastEvidence(candidates, undefined, async () => {
    calls++;
    throw new Error('HTTP 403');
  }), /No readable news sources.*HTTP 403/);
  assert.equal(calls, 32);
  calls = 0;
  const controller = new AbortController();
  await assert.rejects(readPodcastEvidence(candidates, controller.signal, async () => {
    calls++;
    controller.abort(new Error('Preparation deadline'));
    throw new Error('Read interrupted');
  }), /Preparation deadline/);
  assert.equal(calls, 1);
});
