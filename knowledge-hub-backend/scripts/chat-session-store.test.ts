import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { appendTurn, getModelHistory, getSessionHistory, readPastChat, rollUpSummaryIfNeeded, searchPastChats, searchReferencedPastChats } from '../src/ai/chatSessionStore.js';
import { AI_ROLLING_SUMMARY_TRIGGER_MESSAGES } from '../src/config/constants.js';

async function fixture(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE ai_chat_sessions (
      id uuid PRIMARY KEY,
      title text,
      updated_at timestamptz NOT NULL,
      summary text,
      summarized_through_id bigint NOT NULL DEFAULT 0,
      topic_start_message_id bigint,
      from_think boolean NOT NULL DEFAULT false
    );
    CREATE TABLE ai_chat_messages (
      id serial PRIMARY KEY,
      session_id uuid NOT NULL REFERENCES ai_chat_sessions(id),
      role text NOT NULL,
      content text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      persona text,
      sources jsonb,
      context_used jsonb,
      next_steps jsonb,
      note_edit_receipt jsonb
    );
    INSERT INTO ai_chat_sessions (id, title, updated_at, from_think) VALUES
      ('00000000-0000-0000-0000-000000000001', 'Topical but wrong chat', '2026-10-19T10:00:00Z', false),
      ('00000000-0000-0000-0000-000000000002', 'Earlier gate discussion', '2026-10-18T10:00:00Z', true),
      ('00000000-0000-0000-0000-000000000003', 'Current chat', '2026-10-19T11:00:00Z', false);
    INSERT INTO ai_chat_messages (session_id, role, content, created_at) VALUES
      ('00000000-0000-0000-0000-000000000001', 'user', 'Can you review this process?', '2026-10-19T09:59:00Z'),
      ('00000000-0000-0000-0000-000000000001', 'assistant', 'The decision gate controls delegation and acceptance.', '2026-10-19T10:00:00Z'),
      ('00000000-0000-0000-0000-000000000002', 'user', 'Would a decision gate with delegation and acceptance properties work?', '2026-10-18T09:59:00Z'),
      ('00000000-0000-0000-0000-000000000002', 'assistant', 'Use one gate with separate inbound acceptance and outbound delegation properties.', '2026-10-18T10:00:00Z'),
      ('00000000-0000-0000-0000-000000000003', 'user', 'Based on the conversation around decision gates in Think, are we describing the flow accurately?', '2026-10-19T11:00:00Z');
  `);
  return db;
}

test('a saved topic boundary excludes old messages and summary from follow-ups but preserves the transcript', async () => {
  const db = await fixture();
  const sessionId = '00000000-0000-0000-0000-000000000003';
  const pool = db as unknown as Pool;
  try {
    await db.query('UPDATE ai_chat_sessions SET summary=$2 WHERE id=$1', [sessionId, 'Earlier newsletter work']);
    await appendTurn(pool, sessionId, 'What have we learned this week?', 'The findings from this week.', { topicChanged: true, confidentTopicChanged: true });
    await appendTurn(pool, sessionId, 'Try again', 'The revised findings.', { confidentTopicContinuity: true });
    assert.deepEqual((await getModelHistory(pool, sessionId)).map(message => message.content), [
      'What have we learned this week?', 'The findings from this week.', 'Try again', 'The revised findings.',
    ]);
    const saved = await getSessionHistory(pool, sessionId);
    assert.equal(saved.length, 5);
    assert.match(saved[0]!.content, /decision gates/);
    const marker = await db.query<{ topic_start_message_id: number }>(
      'SELECT topic_start_message_id FROM ai_chat_sessions WHERE id=$1', [sessionId]);
    assert.equal(String(marker.rows[0]!.topic_start_message_id),
      saved.find(message => message.content === 'What have we learned this week?')?.id);
    await appendTurn(pool, sessionId, 'Perhaps another topic', 'A response.', { topicChanged: true });
    const uncertain = await db.query<{ topic_start_message_id: number | null }>(
      'SELECT topic_start_message_id FROM ai_chat_sessions WHERE id=$1', [sessionId]);
    assert.equal(uncertain.rows[0]!.topic_start_message_id, null);
  } finally {
    await db.close();
  }
});

test('an in-flight summary cannot restore the old topic after a new-topic turn is saved', async () => {
  const db = await fixture();
  const sessionId = '00000000-0000-0000-0000-000000000003';
  const pool = db as unknown as Pool;
  try {
    await db.query(`INSERT INTO ai_chat_messages (session_id,role,content)
      SELECT $1,'user','Old newsletter discussion' FROM generate_series(1,$2::integer)`,
    [sessionId, AI_ROLLING_SUMMARY_TRIGGER_MESSAGES + 1]);
    let summarised = false;
    await rollUpSummaryIfNeeded(pool, sessionId, async () => {
      summarised = true;
      await appendTurn(pool, sessionId, 'A different topic', 'A fresh answer', { topicChanged: true });
      return 'An obsolete newsletter summary';
    });
    assert.equal(summarised, true);
    assert.deepEqual((await getModelHistory(pool, sessionId)).map(message => message.content), [
      'A different topic', 'A fresh answer',
    ]);
  } finally {
    await db.close();
  }
});

test('past-chat search ranks the user-authored source above topical assistant repetition', async () => {
  const db = await fixture();
  try {
    const matches = await searchPastChats(
      db as unknown as Pool,
      'decision gates delegation acceptance',
      '00000000-0000-0000-0000-000000000003',
      5,
    );
    assert.equal(matches[0]?.sessionId, '00000000-0000-0000-0000-000000000002');
    assert.equal(matches[0]?.excerptRole, 'user');
  } finally {
    await db.close();
  }
});

test('decision-gate reference search expands to the delegation and acceptance exchange', async () => {
  const db = await fixture();
  try {
    const matches = await searchReferencedPastChats(
      db as unknown as Pool,
      'decision gates',
      '00000000-0000-0000-0000-000000000003',
    );
    assert.equal(matches[0]?.sessionId, '00000000-0000-0000-0000-000000000002');
  } finally {
    await db.close();
  }
});

test('query-focused chat read returns full relevant messages rather than a clipped recent preview', async () => {
  const db = await fixture();
  try {
    const chat = await readPastChat(
      db as unknown as Pool,
      '00000000-0000-0000-0000-000000000002',
      3,
      'decision gate delegation acceptance',
    );
    assert.ok(chat);
    assert.equal(chat.fromThink, true);
    assert.ok(chat.messages.some((message) => message.role === 'assistant'
      && message.content.includes('separate inbound acceptance and outbound delegation properties')));
  } finally {
    await db.close();
  }
});
