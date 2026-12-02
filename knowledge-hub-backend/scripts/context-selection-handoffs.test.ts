import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { env } from '../src/config/env.js';
import { captureDiagramRequest, prepareDiagramInput } from '../src/services/diagramCandidates.js';
import { readPrepHistory } from '../src/podcasts/podcastEpisodeStore.js';

const mutableEnv: { -readonly [K in keyof typeof env]: (typeof env)[K] } = env;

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
  const snapshot = { sessionId: 'prep-session', messages: [{ role: 'user', content: 'Cyrus presents the first topic.' }] };
  assert.deepEqual(await readPrepHistory(db, 'prep-session', snapshot), snapshot.messages);
  await assert.rejects(readPrepHistory(db, 'other-session', snapshot));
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
    pageUnrelated: false, workstreamUnrelated: false };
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
