import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { env } from '../src/config/env.js';
import { captureDiagramRequest, prepareDiagramInput } from '../src/services/diagramCandidates.js';
import { readPrepHistory } from '../src/podcasts/podcastEpisodeStore.js';
import { getSpecialist, registerSpecialist } from '../src/agents/registry.js';
import { handOff, restartSavedJob } from '../src/agents/engine.js';
import { contentSignature } from '../src/agents/workforce/contracts.js';
import '../src/agents/specialists/podcast.js';
import '../src/agents/specialists/diagram.js';
import '../src/agents/specialists/blog.js';

const mutableEnv: { -readonly [K in keyof typeof env]: (typeof env)[K] } = env;

test('a legacy blog checkpoint with unknown exclusion provenance rejects reuse and requires a new draft', async () => {
  const db = { query: async (sql: string) => {
    if (sql.includes('LEFT JOIN ai_chat_sessions')) return { rows: [{ requested_by: 'chat', conversation_id: 'chat', session_exists: true }] };
    if (sql.includes('excluded_sources')) return { rows: [{ excluded_sources: [{ id: 'excluded' }] }] };
    throw new Error(`Unexpected query: ${sql}`);
  } } as unknown as Pool;
  const original = { draft: { title: 'Saved draft' }, evidence: 'old evidence' };
  const specialist = getSpecialist('blog-writer');
  assert.ok(specialist);
  await assert.rejects(specialist.run({ db, jobId: 'job', attempt: 1,
    subjectId: 'discover:00000000-0000-0000-0000-000000000001',
    input: { length: 'short', blogCheckpoint: original }, progress: () => {}, signal: new AbortController().signal }),
  { code: 'VALIDATION_ERROR', message: /source exclusions changed.*saved draft is retained.*Start a new workforce draft/ });
  assert.deepEqual(original, { draft: { title: 'Saved draft' }, evidence: 'old evidence' });
});

test('a clean restart atomically retains the saved draft and creates a separate job', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE agent_jobs (
      id uuid PRIMARY KEY, specialist text, subject_type text, subject_id text, subject_title text, subject_url text,
      input jsonb, status text DEFAULT 'queued', progress jsonb DEFAULT '[]', result jsonb, error text,
      depends_on uuid, is_step boolean, conversation_id text, requested_by text, worker_pool text,
      protocol_version integer, origin_trace_id uuid, origin_message_id bigint, attempts integer DEFAULT 0,
      lease_owner uuid, lease_until timestamptz, finished_at timestamptz, updated_at timestamptz DEFAULT now(),
      chat_notice_status text, loop_retry_pause jsonb
    );
    INSERT INTO agent_jobs (id,specialist,subject_type,subject_id,subject_title,subject_url,input,status,result,is_step,conversation_id,requested_by,attempts,lease_owner,lease_until,origin_message_id,loop_retry_pause)
    VALUES ('00000000-0000-0000-0000-000000000001','blog-writer','blog-source','discover:source','Title','/discover',
      '{"length":"short","blogCheckpoint":{"draft":"saved"}}','running','{"data":{"draft":"saved"}}',false,'chat','chat',1,
      '00000000-0000-0000-0000-000000000002',now()+interval '1 hour',42,'{"key":"agent:blog-writer:blog-source:discover:source"}');`);
    const row = (await db.query('SELECT * FROM agent_jobs')).rows[0]!;
    const pool = { connect: async () => ({ query: db.query.bind(db), release: () => {} }) } as unknown as Pool;
    const owner = '00000000-0000-0000-0000-000000000002';
    await assert.rejects(restartSavedJob(pool, row as never, owner, { length: 'short' }, async () => { throw new Error('Exclusions changed'); }));
    assert.equal((await db.query('SELECT * FROM agent_jobs')).rows.length, 1);
    const result = await restartSavedJob(pool, row as never, owner, { length: 'short' });
    assert.notEqual(result.original.id, result.restarted.id);
    assert.deepEqual(result.original.result, { data: { draft: 'saved' } });
    assert.equal((await db.query<{ chat_notice_status: string }>('SELECT chat_notice_status FROM agent_jobs WHERE id=$1', [result.original.id])).rows[0]?.chat_notice_status, 'pending');
    assert.deepEqual(result.restarted.input, { length: 'short' });
    assert.equal(String(result.restarted.origin_message_id), '42');
    assert.deepEqual(result.restarted.loop_retry_pause, { key: 'agent:blog-writer:blog-source:discover:source' });
    assert.equal(result.restarted.status, 'queued');
  } finally { await db.close(); }
});

test('diagram handoff captures the conversation and leaves later messages out', async () => {
  const sessionId = '00000000-0000-0000-0000-000000000001';
  let messages = [{ role: 'user', content: 'Draw the agreed flow.' }];
  const db = {
    query: async (sql: string) => {
      if (sql.includes('FROM chat_screens')) return { rows: [] };
      if (sql.includes('FROM ai_chat_messages')) return { rows: [...messages].reverse() };
      throw new Error(`Unexpected query: ${sql}`);
    },
  } as unknown as Pool;
  const enabled = env.ATHENA_CONTEXT_SELECTION;
  mutableEnv.ATHENA_CONTEXT_SELECTION = true;
  try {
    const captured = await captureDiagramRequest(db, `new:${sessionId}`, { instruction: 'Draw the flow' },
      { sessionId, userId: 'owner', excludedIds: new Set(), exclusionsFailed: false, strictProjectId: null, readOnly: false },
      'Draw the flow');
    messages = [{ role: 'user', content: 'A later, unrelated conversation.' }];
    assert.deepEqual(prepareDiagramInput(captured)['conversationSnapshot'], [{ role: 'user', content: 'Draw the agreed flow.' }]);
  } finally {
    mutableEnv.ATHENA_CONTEXT_SELECTION = enabled;
  }
});

test('podcast Prep uses the captured history and rejects a different source session', async () => {
  const db = { query: async (sql: string) => {
    if (sql.includes('excluded_sources')) return { rows: [{ excluded_sources: [] }] };
    throw new Error('The saved snapshot should not query live history.');
  } } as unknown as Pool;
  const snapshot = { sessionId: 'prep-session', messages: [{ role: 'user', content: 'Jo presents the first topic.' }] };
  assert.deepEqual(await readPrepHistory(db, 'prep-session', snapshot), snapshot.messages);
  await assert.rejects(readPrepHistory(db, 'other-session', snapshot));
});

test('snapshot changes do not change handoff identity, but request changes do', () => {
  for (const id of ['podcast-script-writer', 'podcast-show-notes-writer']) {
    const identity = getSpecialist(id)?.requestIdentity;
    assert.ok(identity);
    const original = { revision: 1, prepHistorySnapshot: { sessionId: 'prep', messages: ['original'] } };
    const later = { revision: 1, prepHistorySnapshot: { sessionId: 'prep', messages: ['later'] } };
    assert.equal(contentSignature(identity(original)), contentSignature(identity(later)));
    assert.notEqual(contentSignature(identity(original)), contentSignature(identity({ ...later, revision: 2 })));
  }
  const identity = getSpecialist('daedalus')?.requestIdentity;
  assert.ok(identity);
  const original = { instruction: 'Draw it', sourceRevision: 1, conversationSnapshot: ['original'] };
  const later = { ...original, conversationSnapshot: ['later'] };
  assert.equal(contentSignature(identity(original)), contentSignature(identity(later)));
  assert.notEqual(contentSignature(identity(original)), contentSignature(identity({ ...later, sourceRevision: 2 })));
});

test('a repeated handoff returns the existing job without replacing its captured snapshot', async () => {
  const specialistId = 'snapshot-identity-test';
  registerSpecialist({
    id: specialistId, name: 'Snapshot identity test', description: 'Test request identity', subjectType: 'test',
    resolveSubject: async (_db, id) => ({ id, title: 'Subject', url: '/test' }),
    parseInput: input => input,
    captureInput: async (_db, _id, input) => ({ ...input, snapshot: 'later history' }),
    requestIdentity: ({ snapshot: _snapshot, ...input }) => input,
    run: async () => ({ data: {}, summary: 'unused' }),
  });
  const original = { revision: 1, snapshot: 'original history' };
  const active = { id: 'existing-job', specialist: specialistId, subject_type: 'test', subject_id: 'subject',
    subject_title: 'Subject', subject_url: '/test', input: original, status: 'running', progress: [],
    result: null, error: null, depends_on: null, is_step: false, conversation_id: null, requested_by: 'app',
    acknowledged_at: null, created_at: new Date(), started_at: null, finished_at: null };
  const client = {
    query: async (sql: string) => ({ rows: sql.includes('SELECT * FROM agent_jobs') ? [active] : [] }),
    release: () => {},
  };
  const db = { query: async () => ({ rows: [] }), connect: async () => client } as unknown as Pool;
  const repeated = await handOff(db, { specialist: specialistId, subjectId: 'subject', input: { revision: 1 }, requestedBy: 'app' });
  assert.equal(repeated.status, 'already_running');
  if (repeated.status === 'already_running') assert.equal(repeated.job.id, 'existing-job');
  assert.deepEqual(active.input, original);
  await assert.rejects(handOff(db, { specialist: specialistId, subjectId: 'subject', input: { revision: 2 }, requestedBy: 'app' }),
    /different request/);
});

test('older podcast jobs also withhold prior assistant replies when sources are excluded', async () => {
  const db = { query: async (sql: string) => {
    if (sql.includes('excluded_sources')) return { rows: [{ excluded_sources: [{ id: 'excluded' }] }] };
    if (sql.includes('FROM ai_chat_messages')) return { rows: [
      { id: '1', role: 'user', content: 'Keep my request', created_at: '2026-01-01', persona: null, sources: null, context_used: null, next_steps: null },
      { id: '2', role: 'assistant', content: 'A paraphrased excluded source', created_at: '2026-01-01', persona: null, sources: null, context_used: null, next_steps: null },
    ] };
    throw new Error(`Unexpected query: ${sql}`);
  } } as unknown as Pool;
  const history = await readPrepHistory(db, 'prep-session', undefined);
  assert.deepEqual(history.map(({ role, content }) => ({ role, content })), [{ role: 'user', content: 'Keep my request' }]);
});

test('diagram handoff only narrows when the topic decision is confident and no earlier material is referenced', async () => {
  const sessionId = '00000000-0000-0000-0000-000000000001';
  const db = {
    query: async (sql: string) => {
      if (sql.includes('FROM chat_screens')) return { rows: [] };
      if (sql.includes('FROM ai_chat_messages')) return { rows: [{ role: 'user', content: 'Earlier discussion.' }] };
      throw new Error(`Unexpected query: ${sql}`);
    },
  } as unknown as Pool;
  const access = { sessionId, userId: 'owner', excludedIds: new Set<string>(), exclusionsFailed: false, strictProjectId: null, readOnly: false };
  const routing = { topicShift: 'New topic', confidentTopicShift: true, confidentTopicContinuity: false,
    pageUnrelated: false, workstreamUnrelated: false, decided: false, authorisesEdit: false, noteEdit: false, replacesWholeNote: false };
  const enabled = env.ATHENA_CONTEXT_SELECTION;
  mutableEnv.ATHENA_CONTEXT_SELECTION = true;
  try {
    const narrow = await captureDiagramRequest(db, `new:${sessionId}`, { instruction: 'Draw a network' }, access, 'Create a network', routing);
    assert.deepEqual(narrow['conversationSnapshot'], []);
    const referenced = await captureDiagramRequest(db, `new:${sessionId}`, { instruction: 'Use the earlier discussion' }, access, 'Draw this', routing);
    assert.deepEqual(referenced['conversationSnapshot'], [{ role: 'user', content: 'Earlier discussion.' }]);
  } finally {
    mutableEnv.ATHENA_CONTEXT_SELECTION = enabled;
  }
});
