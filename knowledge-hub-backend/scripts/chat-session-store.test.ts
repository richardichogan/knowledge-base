import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { appendTurn, getModelHistory, getSessionHistory, getTurnForAlternate, readPastChat, rollUpExcludedUserSummaryIfNeeded, rollUpSummaryIfNeeded, searchPastChats, searchReferencedPastChats } from '../src/ai/chatSessionStore.js';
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
      excluded_user_summary text,
      excluded_user_summary_through_id bigint NOT NULL DEFAULT 0,
      excluded_notice_through_id bigint NOT NULL DEFAULT 0,
      excluded_sources jsonb NOT NULL DEFAULT '[]',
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
      sources text[],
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

test('alternative replies retain the original decorated message for exclusion checks', async () => {
  const db = await fixture();
  const sessionId = '00000000-0000-0000-0000-000000000003';
  const pool = db as unknown as Pool;
  const original = '[Viewing document: "Source"]\nDocument\n\n---\n\nQuestion';
  try {
    const { assistantMessageId } = await appendTurn(pool, sessionId, original, 'Answer');
    const turn = await getTurnForAlternate(pool, sessionId, assistantMessageId);
    assert.equal(turn?.originalUserMessage, original);
    assert.equal(turn?.userMessage, 'Document\n\n---\n\nQuestion');
  } finally { await db.close(); }
});

test('author-context chat reads withhold excluded messages and embedded documents', async () => {
  const db = await fixture();
  const sessionId = '00000000-0000-0000-0000-000000000003';
  const pool = db as unknown as Pool;
  try {
    const secret = await db.query<{ id: number }>(`INSERT INTO ai_chat_messages (session_id,role,content)
      VALUES ($1,'user','A directly excluded message') RETURNING id`, [sessionId]);
    await db.query(`INSERT INTO ai_chat_messages (session_id,role,content) VALUES ($1,'user',$2)`,
      [sessionId, '[Viewing document: "Source"]\nprivate document\n\n---\n\nQuestion']);
    const read = await readPastChat(pool, sessionId, 20, undefined, new Set([String(secret.rows[0]!.id)]));
    assert.ok(read);
    assert.ok(!JSON.stringify(read).includes('directly excluded'));
    assert.ok(!JSON.stringify(read).includes('private document'));
    assert.equal(await readPastChat(pool, sessionId, 20, undefined, new Set([sessionId])), null);
  } finally { await db.close(); }
});

test('withheld-message notice is saved once per affected history and only while exclusions are active', async () => {
  const db = await fixture();
  const sessionId = '00000000-0000-0000-0000-000000000003';
  const pool = db as unknown as Pool;
  try {
    const saved = await db.query<{ id: number }>(`INSERT INTO ai_chat_messages (session_id,role,content)
      VALUES ($1,'user',$2) RETURNING id`, [sessionId, '[Viewing document: "Source"]\nAmbiguous']);
    const notice = { throughId: String(saved.rows[0]!.id), text: 'Messages were withheld.' };
    assert.equal((await appendTurn(pool, sessionId, 'Question', 'Answer', { withheldNotice: notice })).noticeAdded, false);
    await db.query(`UPDATE ai_chat_sessions SET excluded_sources='[{"id":"excluded"}]'::jsonb WHERE id=$1`, [sessionId]);
    assert.equal((await appendTurn(pool, sessionId, 'Question', 'Answer', { withheldNotice: notice })).noticeAdded, true);
    assert.equal((await appendTurn(pool, sessionId, 'Question', 'Answer', { withheldNotice: notice })).noticeAdded, false);
    const history = await getSessionHistory(pool, sessionId);
    assert.equal(history.filter(item => item.content.includes(notice.text)).length, 1);
  } finally { await db.close(); }
});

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

test('excluded-source history uses a separate user-only summary and leaves the ordinary summary intact', async () => {
  const db = await fixture();
  const sessionId = '00000000-0000-0000-0000-000000000003';
  const pool = db as unknown as Pool;
  try {
    await db.query('UPDATE ai_chat_sessions SET summary=$2 WHERE id=$1', [sessionId, 'Prior assistant summary']);
    await db.query(`INSERT INTO ai_chat_messages (session_id,role,content)
      SELECT $1,'user', CASE WHEN n=1 THEN '[Viewing document: "Private"]' || E'\\nsecret document\\n\\n---\\n\\nMy request'
        WHEN n=2 THEN '[Viewing document: "Private"]' || E'\\nsecret\\n\\n---\\n\\nambiguous\\n\\n---\\n\\nMy request'
        ELSE 'User request ' || n::text END FROM generate_series(1,$2::integer) n`,
    [sessionId, AI_ROLLING_SUMMARY_TRIGGER_MESSAGES + 1]);
    await db.query(`INSERT INTO ai_chat_messages (session_id,role,content) VALUES ($1,'assistant','Excluded paraphrase')`, [sessionId]);
    await rollUpExcludedUserSummaryIfNeeded(pool, sessionId, async (previous, batch) => {
      assert.equal(previous, null);
      assert.ok(batch.every(message => message.role === 'user'));
      assert.ok(!batch.some(message => message.content === 'My request'));
      assert.ok(!JSON.stringify(batch).includes('secret'));
      return 'Summary of earlier user requests';
    });
    const active = await getModelHistory(pool, sessionId, true);
    assert.equal(active[0]?.summaryKind, 'user-only');
    assert.match(active[0]!.content, /Summary of earlier user requests/);
    assert.ok(active.slice(1).every(message => message.role === 'user'));
    assert.ok(!JSON.stringify(active).includes('Excluded paraphrase'));
    assert.match((await getModelHistory(pool, sessionId))[0]!.content, /Prior assistant summary/);
    assert.ok((await getSessionHistory(pool, sessionId)).some(message => message.content === 'Excluded paraphrase'));
  } finally { await db.close(); }
});

test('an in-flight user-only summary cannot restore an older topic', async () => {
  const db = await fixture();
  const sessionId = '00000000-0000-0000-0000-000000000003';
  const pool = db as unknown as Pool;
  try {
    await db.query(`INSERT INTO ai_chat_messages (session_id,role,content)
      SELECT $1,'user','Older topic' FROM generate_series(1,$2::integer)`,
    [sessionId, AI_ROLLING_SUMMARY_TRIGGER_MESSAGES + 1]);
    await rollUpExcludedUserSummaryIfNeeded(pool, sessionId, async () => {
      await appendTurn(pool, sessionId, 'New topic', 'Fresh response', { topicChanged: true });
      return 'Obsolete user summary';
    });
    assert.deepEqual((await getModelHistory(pool, sessionId, true)).map(message => message.content), ['New topic']);
  } finally { await db.close(); }
});

test('concurrent user-only rollups do not overwrite a newer summary', async () => {
  const db = await fixture();
  const sessionId = '00000000-0000-0000-0000-000000000003';
  const pool = db as unknown as Pool;
  try {
    await db.query(`INSERT INTO ai_chat_messages (session_id,role,content)
      SELECT $1,'user','Request ' || n::text FROM generate_series(1,$2::integer) n`,
    [sessionId, AI_ROLLING_SUMMARY_TRIGGER_MESSAGES]);
    let arrivals = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const summarise = async (): Promise<string> => {
      arrivals++;
      const version = arrivals;
      if (arrivals === 2) release();
      await gate;
      return `Summary ${version}`;
    };
    await Promise.all([rollUpExcludedUserSummaryIfNeeded(pool, sessionId, summarise),
      rollUpExcludedUserSummaryIfNeeded(pool, sessionId, summarise)]);
    const history = await getModelHistory(pool, sessionId, true);
    assert.match(history[0]!.content, /Summary [12]/);
    assert.equal(arrivals, 2);
    assert.equal(history.filter(message => message.summaryKind === 'user-only').length, 1);
  } finally { await db.close(); }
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
