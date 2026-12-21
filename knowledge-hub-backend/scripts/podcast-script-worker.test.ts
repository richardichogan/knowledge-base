import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { editorialAgent } from '../src/agents/agentIdentity.js';
import { podcastScriptBlocks } from '../src/podcasts/podcastScriptDocument.js';

process.env.DATABASE_URL = 'postgresql://isolated.invalid/podcast-script';
process.env.NODE_ENV = 'development';
const { getSpecialist } = await import('../src/agents/index.js');
const { getFoundryClient } = await import('../src/ai/foundryClient.js');
const { mockFoundry } = await import('./fixtures/mockFoundry.js');
const { createPodcastShowNotes } = await import('../src/ai/podcastShowNotes.js');
const { ensureEpisodeForPrep, saveScript, saveScriptDocumentDraft, draftScript } = await import('../src/podcasts/podcastEpisodeStore.js');
const { cancelNoteIndexing } = await import('../src/services/noteIndexing.js');
const { withAgentAttempt } = await import('../src/agents/attempt.js');
const guidance = new Map([...(await readFile(new URL('../src/db/migrations/246_podcast_script_guidance.sql', import.meta.url), 'utf8'))
  .matchAll(/\(\s*'([^']+)'\s*,\s*\$prompt\$([\s\S]*?)\$prompt\$\)/g)].map(match => [match[1]!, match[2]!]));
const specialist = getSpecialist('podcast-script-writer')!;
const noteId = '00000000-0000-0000-0000-000000000001';
const jobId = '00000000-0000-0000-0000-000000000002';
const synopsis = 'Azure introduces a new deployment option. We can examine the documented limits before trying it with a workload.';
const candidate = { intro: 'Welcome to the episode.', cards: [{ title: 'Azure deployment', synopsis, bullets: ['Check region availability.'] }] };

test('existing intro and topics become script sections without adding stored bullets to spoken content', () => {
  const sections = podcastScriptBlocks('[colour=teal]Welcome[/colour] [pause]', [
    { id: 'topic-a', title: 'Topic A', synopsis: '## Subheading\nA sentence.', bullets: ['Legacy supporting material'] },
  ]);
  assert.equal(sections.length, 3);
  assert.equal(sections[1]!.id, 'topic-a');
  assert.deepEqual(sections[2], { type: 'paragraph', content: [] });
  assert.match(JSON.stringify(sections), /"scriptCue"/);
  assert.match(JSON.stringify(sections), /"textColor":"#3ddbd9"/);
  assert.match(JSON.stringify(sections), /"Subheading"/);
  assert.doesNotMatch(JSON.stringify(sections), /Legacy supporting material/);
  assert.throws(() => podcastScriptBlocks('', [
    { id: 'same', title: 'A', synopsis: '', bullets: [] }, { id: 'same', title: 'B', synopsis: '', bullets: [] },
  ]), /duplicated/);
});

test('script save and job receipt commit together and recover without overwriting later edits', async t => {
  const local = new PGlite();
  const db = new Pool({ connectionString: 'postgresql://isolated.invalid/podcast-script-recovery' });
  t.after(async () => { await db.end(); await local.close(); });
  await local.exec(`CREATE TABLE notes(id UUID PRIMARY KEY,content TEXT,project_id TEXT,status TEXT DEFAULT 'active',
    created_at TIMESTAMPTZ DEFAULT NOW(),updated_at TIMESTAMPTZ DEFAULT NOW(),linked_items TEXT[] DEFAULT '{}');
    CREATE TABLE agent_jobs(id UUID PRIMARY KEY,specialist TEXT,subject_type TEXT,subject_id TEXT,
      assignment_id UUID,status TEXT,attempts INTEGER,lease_owner UUID,lease_until TIMESTAMPTZ,result JSONB,updated_at TIMESTAMPTZ DEFAULT NOW())`);
  for (const name of ['064_note_list_metadata', '119_podcast_episodes', '120_podcast_script_intro', '127_podcast_prep_document', '251_podcast_script_document']) {
    await local.exec(await readFile(new URL(`../src/db/migrations/${name}.sql`, import.meta.url), 'utf8'));
  }
  await local.query('INSERT INTO notes(id,content) VALUES($1,$2)', [noteId,
    JSON.stringify({ title: 'Episode', contentType: 'podcast-episode', contentJson: '[]' })]);
  const owner = '00000000-0000-0000-0000-000000000003';
  await local.query(`INSERT INTO agent_jobs(id,specialist,subject_type,subject_id,status,attempts,lease_owner,lease_until)
    VALUES($1,'podcast-script-writer','podcast-episode',$2,'running',1,$3,clock_timestamp()+interval '1 hour')`, [jobId, noteId, owner]);
  let failReceipt = true;
  const query = async (sql: string, values?: unknown[]) => {
    if (failReceipt && sql.includes("'{podcastScriptReceipt}'")) throw new Error('receipt unavailable');
    const result = await local.query(sql, values);
    return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  t.mock.method(db, 'query', query);
  t.mock.method(db, 'connect', async () => ({ query, release() {} }));
  const signal = new AbortController().signal;
  const worker = { jobId, attempt: 1, signal, progress: () => {} };
  const attempt = { ...worker, owner, assignmentId: null };
  const input = { revision: 1, intro: candidate.intro, cards: candidate.cards };
  await assert.rejects(withAgentAttempt(attempt, () => saveScript(db, noteId, input, worker)), /receipt unavailable/);
  assert.deepEqual((await local.query('SELECT revision,script_intro FROM podcast_episodes')).rows, [{ revision: 1, script_intro: '' }]);
  assert.equal((await local.query<{ result: unknown }>('SELECT result FROM agent_jobs')).rows[0]!.result, null);
  failReceipt = false;
  await withAgentAttempt(attempt, () => saveScript(db, noteId, input, worker));
  await local.query('UPDATE agent_jobs SET attempts=2 WHERE id=$1', [jobId]);
  const recoveryWorker = { ...worker, attempt: 2 };
  const recoveryAttempt = { ...attempt, attempt: 2 };
  const original = await withAgentAttempt(recoveryAttempt, () => draftScript(db, noteId, { revision: 1 }, recoveryWorker));
  assert.equal(original.recoveredChanged, false);
  assert.equal(original.episode.scriptIntro, candidate.intro);
  await local.query("UPDATE podcast_episodes SET script_intro='Later user edit',revision=revision+1 WHERE note_id=$1", [noteId]);
  const recovered = await withAgentAttempt(recoveryAttempt, () => draftScript(db, noteId, { revision: 1 }, recoveryWorker));
  assert.equal(recovered.recoveredChanged, true);
  assert.equal(recovered.episode.scriptIntro, 'Later user edit');
  assert.equal(recovered.episode.revision, 3);
  await local.query(`UPDATE agent_jobs SET result='{"podcastScriptReceipt":null}'::jsonb WHERE id=$1`, [jobId]);
  await assert.rejects(withAgentAttempt(recoveryAttempt, () => draftScript(db, noteId, { revision: 1 }, recoveryWorker)), /receipt is invalid/);
  assert.equal((await local.query<{ script_intro: string }>('SELECT script_intro FROM podcast_episodes')).rows[0]!.script_intro, 'Later user edit');
  await local.query('UPDATE podcast_episodes SET script_document_initialized=TRUE WHERE note_id=$1', [noteId]);
  await assert.rejects(saveScript(db, noteId, { ...input, revision: 3 }), /changed elsewhere/);
  assert.equal((await local.query<{ script_intro: string }>('SELECT script_intro FROM podcast_episodes')).rows[0]!.script_intro, 'Later user edit');
});

test('linked script redraft commits its receipt with the note and preserves legacy bullets', async t => {
  const local = new PGlite();
  const db = new Pool({ connectionString: 'postgresql://isolated.invalid/podcast-document' });
  const scriptId = '00000000-0000-0000-0000-000000000004';
  const owner = '00000000-0000-0000-0000-000000000003';
  t.after(async () => { cancelNoteIndexing(scriptId); await db.end(); await local.close(); });
  await local.exec(`CREATE TABLE notes(id UUID PRIMARY KEY,content TEXT,project_id TEXT,status TEXT DEFAULT 'active',
    revision INT DEFAULT 1,last_history_at TIMESTAMPTZ,created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),linked_items TEXT[] DEFAULT '{}');
    CREATE TABLE note_versions(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),note_id UUID,writing JSONB,
      fingerprint TEXT,revision INT,writing_updated_at TIMESTAMPTZ,created_at TIMESTAMPTZ DEFAULT NOW(),
      reason TEXT,restored_from UUID,audit JSONB);
    CREATE TABLE note_github_publications(note_id UUID,status TEXT,error TEXT,updated_at TIMESTAMPTZ);
    CREATE TABLE agent_jobs(id UUID PRIMARY KEY,specialist TEXT,subject_type TEXT,subject_id TEXT,
      assignment_id UUID,status TEXT,attempts INTEGER,lease_owner UUID,lease_until TIMESTAMPTZ,result JSONB,updated_at TIMESTAMPTZ DEFAULT NOW())`);
  for (const name of ['064_note_list_metadata', '119_podcast_episodes', '120_podcast_script_intro', '127_podcast_prep_document', '251_podcast_script_document']) {
    await local.exec(await readFile(new URL(`../src/db/migrations/${name}.sql`, import.meta.url), 'utf8'));
  }
  const original = JSON.stringify({ title: 'Script', contentType: 'script', contentJson: JSON.stringify([
    { type: 'paragraph', content: [{ type: 'text', text: 'Original', styles: {} }] },
  ]) });
  await local.query('INSERT INTO notes(id,content) VALUES($1,$2),($3,$4)', [noteId,
    JSON.stringify({ title: 'Episode', contentType: 'podcast-episode', contentJson: '[]' }), scriptId, original]);
  const legacy = [{ id: 'legacy', title: 'Old', synopsis: 'Old spoken text', bullets: ['Keep this exactly.'] }];
  await local.query(`UPDATE podcast_episodes SET script_note_id=$2,script_document_initialized=TRUE,script_cards=$3
    WHERE note_id=$1`, [noteId, scriptId, JSON.stringify(legacy)]);
  await local.query(`INSERT INTO agent_jobs(id,specialist,subject_type,subject_id,status,attempts,lease_owner,lease_until)
    VALUES($1,'podcast-script-writer','podcast-episode',$2,'running',1,$3,clock_timestamp()+interval '1 hour')`, [jobId, noteId, owner]);
  let failReceipt = true;
  const query = async (sql: string, values?: unknown[]) => {
    if (failReceipt && sql.includes("'{podcastScriptReceipt}'")) throw new Error('receipt unavailable');
    if (sql.includes('INSERT INTO ai_authored_content')) return { rows: [], rowCount: 1 };
    const result = await local.query(sql, values);
    return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  t.mock.method(db, 'query', query);
  t.mock.method(db, 'connect', async () => ({ query, release() {} }));
  const signal = new AbortController().signal;
  const worker = { jobId, attempt: 1, signal, progress: () => {} };
  const attempt = { ...worker, owner, assignmentId: null };
  const current = { note_id: noteId, revision: 1, script_note_id: scriptId };
  const cards = [{ id: 'new-topic', title: 'New topic', synopsis: 'New spoken text.', bullets: [] }];
  const save = () => withAgentAttempt(attempt, () => saveScriptDocumentDraft(db, current, 'New intro.', cards, worker));
  await assert.rejects(save(), /receipt unavailable/);
  assert.equal((await local.query<{ content: string }>('SELECT content FROM notes WHERE id=$1', [scriptId])).rows[0]?.content, original);
  assert.equal((await local.query<{ revision: number }>('SELECT revision FROM podcast_episodes WHERE note_id=$1', [noteId])).rows[0]?.revision, 1);
  failReceipt = false;
  await save();
  const saved = (await local.query<{ content: string }>('SELECT content FROM notes WHERE id=$1', [scriptId])).rows[0]!.content;
  assert.match(saved, /New spoken text/);
  assert.doesNotMatch(saved, /Keep this exactly/);
  const episode = (await local.query<{ revision: number; script_cards: unknown }>('SELECT revision,script_cards FROM podcast_episodes WHERE note_id=$1', [noteId])).rows[0]!;
  assert.equal(episode.revision, 2);
  assert.deepEqual(episode.script_cards, legacy);
  await assert.rejects(save(), /changed elsewhere/);
  assert.equal((await local.query<{ content: string }>('SELECT content FROM notes WHERE id=$1', [scriptId])).rows[0]?.content, saved);
});

test('failed episode binding leaves no note, and retrying a date keeps the original session and edited prep', async t => {
  const local = new PGlite();
  const db = new Pool({ connectionString: 'postgresql://isolated.invalid/episode-prep' });
  t.after(async () => { await db.end(); await local.close(); });
  await local.exec(`CREATE TABLE notes(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), content TEXT, project_id TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW(), linked_items TEXT[] DEFAULT '{}', status TEXT DEFAULT 'active')`);
  for (const name of ['064_note_list_metadata', '119_podcast_episodes', '120_podcast_script_intro', '127_podcast_prep_document', '251_podcast_script_document']) {
    await local.exec(await readFile(new URL(`../src/db/migrations/${name}.sql`, import.meta.url), 'utf8'));
  }
  const date = '2026-02-03';
  await local.exec('ALTER TABLE podcast_episodes ADD CONSTRAINT fail_binding CHECK(recording_date IS NULL)');
  const query = async (sql: string, args?: unknown[]) => {
    if (sql.includes('WITH targets AS')) return { rows: [], rowCount: 0 };
    const result = await local.query(sql, args);
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
  };
  t.mock.method(db, 'connect', async () => ({ query, release() {} }));
  const outside = t.mock.method(db, 'query', query);
  await assert.rejects(ensureEpisodeForPrep(db, date, jobId, 'Planning'), /fail_binding/);
  assert.equal(outside.mock.callCount(), 0);
  assert.deepEqual((await local.query('SELECT id FROM notes')).rows, []);
  assert.deepEqual((await local.query('SELECT note_id FROM podcast_episodes')).rows, []);
  await local.exec('ALTER TABLE podcast_episodes DROP CONSTRAINT fail_binding');
  const content = JSON.stringify({ title: 'Episode 10', contentType: 'podcast-episode', contentJson: '[{"type":"paragraph","content":"Edited"}]' });
  await local.query('INSERT INTO notes(id,content) VALUES($1,$2)', [noteId, content]);
  await local.query(`UPDATE podcast_episodes SET recording_date=$1,episode_number=10,prep_session_id=$2,
    prep_document_initialized=TRUE WHERE note_id=$3`, [date, jobId, noteId]);
  assert.equal(await ensureEpisodeForPrep(db, date, '00000000-0000-0000-0000-000000000003', 'Replacement'), noteId);
  assert.deepEqual((await local.query('SELECT note_id,episode_number,prep_session_id,content FROM podcast_episodes JOIN notes ON id=note_id')).rows,
    [{ note_id: noteId, episode_number: 10, prep_session_id: jobId, content }]);
});

test('podcast specialist requires a numeric revision and is registered for episodes', () => {
  assert.equal(specialist.subjectType, 'podcast-episode');
  for (const revision of [undefined, '1', -1, 1.5, NaN]) {
    assert.throws(() => specialist.parseInput!({ revision }), /revision/);
  }
  assert.deepEqual(specialist.parseInput!({ revision: 1 }), { revision: 1 });
});

test('show-notes specialist is available to Athena and requires the current episode revision', () => {
  const showNotes = getSpecialist('podcast-show-notes-writer')!;
  assert.equal(showNotes.subjectType, 'podcast-episode');
  for (const revision of [undefined, '1', -1, 1.5, NaN]) {
    assert.throws(() => showNotes.parseInput!({ revision }), /revision/);
  }
  assert.deepEqual(showNotes.parseInput!({ revision: 1 }), { revision: 1 });
});

test('Show Notes retry reuses original platform versions and research; conflicts and cancellation never attach a partial package', async t => {
  const pg = new PGlite();
  const db = new Pool({ connectionString: 'postgresql://isolated.invalid/show-notes' });
  t.after(async () => { await db.end(); await pg.close(); });
  await pg.exec(`CREATE TABLE ai_chat_sessions(id UUID PRIMARY KEY, title TEXT, persona TEXT, selected_skill_id TEXT, excluded_sources JSONB);
    CREATE TABLE podcast_episodes(note_id UUID PRIMARY KEY, revision INT, show_notes_note_id UUID, show_notes_session_id UUID, updated_at TIMESTAMPTZ);
    CREATE TABLE notes(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), content TEXT, project_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(), linked_items TEXT[] DEFAULT '{}', status TEXT DEFAULT 'active');
    CREATE TABLE agent_jobs(id UUID PRIMARY KEY, input JSONB);`);
  await pg.exec(await readFile(new URL('../src/db/migrations/064_note_list_metadata.sql', import.meta.url), 'utf8'));
  await pg.exec(await readFile(new URL('../src/db/migrations/043_chat_outputs_decisions.sql', import.meta.url), 'utf8'));
  const report = 'Reference limitations: no URLs were verified in the transcript.';
  await pg.query('INSERT INTO agent_jobs VALUES ($1,$2)', [jobId, { showNotesReferenceReport: report }]);
  await pg.query('INSERT INTO ai_chat_sessions(id) VALUES ($1)', [jobId]);
  await pg.query('INSERT INTO podcast_episodes VALUES ($1,1)', [noteId]);
  const savedTitles = ['TITLES AND METADATA', 'YouTube show notes', 'Spotify show notes', 'Social campaign', 'Bluesky daily posts'];
  for (const [index, title] of savedTitles.entries()) {
    const output = await pg.query<{ id: string }>('INSERT INTO chat_outputs(session_id,title) VALUES ($1,$2) RETURNING id', [jobId, title]);
    await pg.query(`INSERT INTO chat_output_versions(output_id,version,content,author) VALUES ($1,1,$2,'user')`,
      [output.rows[0]!.id, [report, 'Episode title\nDiscussion.', 'Episode title\n<p>Discussion.</p>'][index] ?? 'Saved campaign copy.']);
  }
  const changeDependency = () => pg.query(`INSERT INTO chat_output_versions(output_id,version,content,author)
    SELECT o.id,MAX(v.version)+1,'Edited by user','user' FROM chat_outputs o JOIN chat_output_versions v ON v.output_id=o.id
    WHERE o.title='Social campaign' GROUP BY o.id`);
  let mode: 'conflict' | 'cancel' | 'attachment' | 'cancel-attachment' = 'conflict';
  let controller = new AbortController();
  const authored: string[] = [];
  let attachments = 0;
  const query = async (sql: string, values?: unknown[]) => {
    if (sql.includes('FROM podcast_episodes e JOIN notes')) return { rows: [{ note_id: noteId, revision: 1, content: '{"title":"Episode"}',
      transcript: 'Original episode transcript.', prep_session_id: null, show_notes_note_id: null, script_cards: [] }], rowCount: 1 };
    if (sql.includes('FROM athena_memories')) return { rows: [], rowCount: 0 };
    if (sql.includes('FROM sparks')) return { rows: [], rowCount: 0 };
    if (sql.includes('INSERT INTO ai_authored_content')) { authored.push(String(values?.[1])); return { rows: [], rowCount: 1 }; }
    if (sql.includes('INSERT INTO notes ') || sql.includes('SET show_notes_note_id=')) attachments++;
    const r = await pg.query(sql, values);
    if (mode === 'cancel' && sql.includes('INSERT INTO chat_output_versions')) controller.abort();
    if (mode === 'cancel-attachment' && sql.includes('SET show_notes_note_id=')) controller.abort();
    return { ...r, rowCount: r.affectedRows || r.rows.length };
  };
  t.mock.method(db, 'query', query);
  let editBeforeAttach = false;
  t.mock.method(db, 'connect', async () => {
    if (editBeforeAttach) { editBeforeAttach = false; await changeDependency(); }
    return { query, release() {} };
  });
  t.mock.method(globalThis, 'fetch', async () => assert.fail('A retry must not repeat live research'));
  const writer = mockFoundry(t.mock, 'chatBulk', async messages => {
    assert.equal(editorialAgent.getStore(), 'echo');
    const evidence = JSON.parse(messages.at(-1)!.content);
    assert.equal(evidence.research, report);
    assert.equal(evidence.transcript, 'Original episode transcript.');
    assert.deepEqual(evidence.requested, ['Blog show notes', 'Companion blog post']);
    assert.ok(evidence.existing.some((item: { title: string }) => item.title === 'TITLES AND METADATA'));
    if (mode === 'conflict') await changeDependency();
    return JSON.stringify({ 'Blog show notes': 'Episode notes.', 'Companion blog post': 'Episode article.' });
  }, getFoundryClient('podcast-script'));
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => assert.fail('Show notes must not be blocked by an editorial review of the episode'));
  const run = () => createPodcastShowNotes(db, noteId, 1, { jobId, signal: controller.signal, progress: message => {
    if (mode === 'attachment' && message === 'Saving show notes to the episode') editBeforeAttach = true;
  } });
  await assert.rejects(run(), /outputs changed/);
  mode = 'cancel';
  await assert.rejects(run(), { name: 'AbortError' });
  assert.deepEqual(authored, []);
  assert.equal((await pg.query('SELECT id FROM chat_outputs')).rows.length, 5);
  mode = 'attachment';
  controller = new AbortController();
  await assert.rejects(run(), /outputs changed/);
  assert.equal((await pg.query('SELECT id FROM chat_outputs')).rows.length, 7);
  assert.deepEqual(authored, ['echo', 'echo']);
  assert.equal(writer.mock.callCount(), 3);
  assert.equal(attachments, 0);
  mode = 'cancel-attachment';
  await assert.rejects(run(), { name: 'AbortError' });
  assert.equal(attachments, 2, 'The note insert and episode update were attempted before cancellation');
  assert.equal((await pg.query('SELECT id FROM notes')).rows.length, 0);
  assert.deepEqual((await pg.query('SELECT revision,show_notes_note_id,show_notes_session_id FROM podcast_episodes')).rows,
    [{ revision: 1, show_notes_note_id: null, show_notes_session_id: null }]);
  assert.deepEqual(authored, ['echo', 'echo'], 'Only the two earlier committed Output versions have an authorship receipt');
  assert.equal(writer.mock.callCount(), 3, 'Completed batches are not rewritten on the attachment retry');
});

for (const mode of ['save', 'changed-before-run', 'changed-during-run', 'changed-prep-during-run', 'stale-attempt', 'abort'] as const) {
  test(`podcast worker: ${mode}`, async t => {
    const db = new Pool({ connectionString: 'postgresql://isolated.invalid/podcast-script' });
    t.after(() => db.end());
    const controller = new AbortController();
    const progress: string[] = [];
    let revision = mode === 'changed-before-run' ? 2 : 1;
    let saves = 0;
    let intro = 'Original intro';
    const savedCards: Array<{ title: string; synopsis: string; bullets: string[] }> = [];
    t.mock.method(db, 'connect', async () => ({ query: (sql: string, values?: unknown[]) => db.query(sql, values), release() {} }));
    t.mock.method(db, 'query', async (sql: string, values: unknown[] = []) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM athena_memories')) {
        const content = guidance.get(String(values[0]));
        return { rows: content ? [{ content }] : [], rowCount: content ? 1 : 0 };
      }
      if (sql.includes("AS has_receipt")) return { rows: [{ has_receipt: false, receipt: null }], rowCount: 1 };
      if (sql.includes("'{podcastScriptReceipt}'")) return { rows: [], rowCount: 1 };
      if (sql.includes('FROM podcast_episodes e JOIN notes')) return { rows: [{
        note_id: noteId, content: JSON.stringify({ title: 'Episode', contentType: 'podcast-episode',
          contentJson: JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text: 'Current edited Prep: focus on Azure deployment.', styles: {} }] }]) }), project_id: null,
        episode_number: 1, recording_date: null, prep_session_id: jobId, script_intro: intro, script_cards: savedCards,
        script_note_id: null, transcript: null, transcript_filename: null, transcript_uploaded_at: null,
        show_notes_session_id: null, show_notes_note_id: null, revision,
      }], rowCount: 1 };
      if (sql.includes('FROM ai_chat_messages')) return { rows: [{
        id: '1', role: 'user', content: 'Discuss Azure deployment.', created_at: '2026-10-30T00:00:00Z',
        persona: null, sources: null, context_used: null, next_steps: null,
      }], rowCount: 1 };
      if (sql.includes('SELECT excluded_sources FROM ai_chat_sessions')) return { rows: [{ excluded_sources: [] }], rowCount: 1 };
      if (sql.startsWith('UPDATE podcast_episodes')) {
        assert.match(sql, /revision=\$2/);
        assert.match(sql, /agent_jobs WHERE id=\$5 AND status='running' AND attempts=\$6/);
        assert.match(sql, /lease_until>clock_timestamp\(\)/);
        assert.deepEqual(values.slice(4), [jobId, 1]);
        if (mode === 'stale-attempt') return { rows: [], rowCount: 0 };
        saves++;
        intro = String(values[2]);
        revision++;
        return { rows: [], rowCount: 1 };
      }
      assert.fail(`Unexpected SQL: ${sql}`);
    });
    const model = t.mock.method(getFoundryClient('podcast-script'), 'chatBulk', async (
      _messages: unknown, _tokens: unknown, _timeout: unknown, _effort: unknown, _schema: unknown, signal: AbortSignal,
    ) => {
      assert.equal(signal, controller.signal);
      assert.match(JSON.stringify(_messages), /Current edited Prep: focus on Azure deployment/);
      if (mode === 'changed-during-run' || mode === 'changed-prep-during-run') revision++;
      if (mode === 'abort') controller.abort();
      return JSON.stringify(candidate);
    });
    const run = () => specialist.run({ db, jobId, attempt: 1, subjectId: noteId, input: { revision: 1 },
      signal: controller.signal, progress: message => { progress.push(message); } });
    if (mode === 'save') {
      const result = await run();
      assert.equal(result.data['noteId'], noteId);
      assert.equal(result.data['url'], `/think?episode=${noteId}&tab=script`);
      assert.equal(intro, candidate.intro);
      assert.equal(saves, 1);
      assert.ok(progress.includes('Script saved to the episode'));
    } else {
      await assert.rejects(run, mode === 'abort' ? { name: 'AbortError' } : /changed elsewhere/);
      assert.equal(saves, 0);
      assert.equal(intro, 'Original intro');
    }
    assert.equal(model.mock.callCount(), mode === 'changed-before-run' ? 0 : 1);
  });
}
