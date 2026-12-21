import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { appendTurn, getModelHistory, getNoteLinkedBriefHistory, getSessionHistory, getTurnForAlternate, readPastChat, rollUpExcludedUserSummaryIfNeeded, rollUpSummaryIfNeeded, searchPastChats, searchReferencedPastChats } from '../src/ai/chatSessionStore.js';
import { AI_ROLLING_SUMMARY_TRIGGER_MESSAGES } from '../src/config/constants.js';
import { optionalChatTurnId, parseNoteEditReceipt, noteEditReceiptText, setNoteEditReceipt, toConversationMessages } from '../src/ai/chatSessionStore.js';
import { listAlternates, saveAlternate, useAlternate } from '../src/ai/chatAlternates.js';
import { topicShiftInstruction } from '../src/ai/decisionRouting.js';
import { findReadRecordEntries } from '../src/ai/readRecord.js';
import { parseRollingSummary, serializeRollingSummary, verifyReadClaims } from '../src/ai/rollingSummary.js';
import { fitHistory, rollupSplit } from '../src/ai/historyBudget.js';
import { textTokens } from '../src/ai/knowledge/reviewContext.js';
import { ToolResultBudget } from '../src/ai/toolResultBudget.js';
import { ContextManifest } from '../src/ai/contextManifest.js';
import type { LlmMessage, LlmToolCall } from '../src/ai/foundryClient.js';
import type { ConversationMessage } from '../src/types/aiContext.js';

test('summary read claims are confirmed only by the read record, by identity or a unique title', () => {
  const entries = [
    { kind: 'note', id: 'n1', title: 'Launch  Plan', completeness: 'full' as const },
    { kind: 'note', id: 'n2', title: 'Budget', completeness: 'partial' as const },
    { kind: 'task', id: 't1', title: 'budget', completeness: 'preview' as const },
  ];
  assert.deepEqual(verifyReadClaims([
    { title: 'A wrong title', kind: 'note', id: 'n2' },
    { title: ' launch plan ', kind: null, id: null },
    { title: 'BUDGET', kind: null, id: null },
    { title: 'Roadmap', kind: 'note', id: 'missing' },
    { title: 'Roadmap', kind: null, id: null },
  ], entries), [
    { title: 'Budget', kind: 'note', id: 'n2', verified: true, completeness: 'partial' },
    { title: 'Launch  Plan', kind: 'note', id: 'n1', verified: true, completeness: 'full' },
    { title: 'Roadmap', kind: null, id: null, verified: false },
  ]);
  assert.deepEqual(verifyReadClaims([{ title: 'BUDGET', kind: null, id: null }], entries),
    [{ title: 'BUDGET', kind: null, id: null, verified: false }]);
  assert.deepEqual(verifyReadClaims([{ title: 'Launch plan', kind: 'note', id: 'n1' }], []),
    [{ title: 'Launch plan', kind: null, id: null, verified: false }]);
});

test('a stored summary keeps legacy prose, caps to the newest items and never trusts an unverified identity', () => {
  assert.deepEqual(parseRollingSummary('Earlier prose summary'),
    { goal: '', decisions: [], openQuestions: [], narrative: 'Earlier prose summary', reads: [] });
  assert.equal(parseRollingSummary('   '), null);
  assert.equal(parseRollingSummary(JSON.stringify({ v: 2, goal: '', decisions: [], openQuestions: [], narrative: '', reads: [] })), null);
  const summary = { goal: 'Ship the launch', decisions: ['Use JSON'], openQuestions: ['Which date?'], narrative: 'Discussed the format.',
    reads: [{ title: 'Spec', kind: 'note', id: 'n1', verified: true, completeness: 'full' as const }] };
  assert.deepEqual(parseRollingSummary(serializeRollingSummary(summary)), summary);
  const stored = parseRollingSummary(JSON.stringify({ v: 2, goal: '', openQuestions: [], narrative: 'n',
    decisions: Array.from({ length: 14 }, (_, index) => `Decision ${index}`),
    reads: [{ title: 'Claimed', kind: 'note', id: 'n9', verified: false }] }));
  assert.deepEqual(stored?.decisions, Array.from({ length: 12 }, (_, index) => `Decision ${index + 2}`));
  assert.deepEqual(stored?.reads, [{ title: 'Claimed', kind: null, id: null, verified: false }]);
});

test('the history summary is framed by its settings wording, and the user-only path never shows read claims', async t => {
  const db = await fixture();
  t.after(() => db.close());
  const pool = db as unknown as Pool;
  const sessionId = '00000000-0000-0000-0000-000000000003';
  const summary = serializeRollingSummary({ goal: 'Plan the launch', decisions: [], openQuestions: ['Which date?'], narrative: 'Talked about the launch.',
    reads: [{ title: 'Launch plan', kind: 'note', id: 'n1', verified: true, completeness: 'full' }, { title: 'Budget', kind: null, id: null, verified: false }] });
  await db.query('UPDATE ai_chat_sessions SET summary=$2, excluded_user_summary=$2 WHERE id=$1', [sessionId, summary]);
  const wording = new Map([['', 'PREAMBLE'], ['reads', 'READS'], ['conversation', 'CONVERSATION'], ['user-only', 'USER-ONLY']]);
  const [ordinary] = await getModelHistory(pool, sessionId, false, wording);
  assert.equal(ordinary?.role, 'system');
  assert.equal(ordinary?.summaryKind, undefined);
  const lines = ordinary!.content.split('\n');
  assert.deepEqual(lines.slice(0, 3), ['PREAMBLE', 'READS', 'CONVERSATION']);
  assert.deepEqual(JSON.parse(lines.slice(3).join('\n')), { goal: 'Plan the launch', openQuestions: ['Which date?'], narrative: 'Talked about the launch.',
    reads: [{ title: 'Launch plan', kind: 'note', id: 'n1', verified: true, completeness: 'full' }, { title: 'Budget', verified: false }] });
  const [userOnly] = await getModelHistory(pool, sessionId, true, wording);
  assert.equal(userOnly?.summaryKind, 'user-only');
  const userLines = userOnly!.content.split('\n');
  assert.deepEqual(userLines.slice(0, 2), ['PREAMBLE', 'USER-ONLY']);
  assert.equal('reads' in JSON.parse(userLines.slice(2).join('\n')), false);
});

test('read claims are looked up by key or normalised title, and excluded items are never confirmed', async t => {
  const db = await fixture();
  t.after(() => db.close());
  await db.exec(await readFile(new URL('../src/db/migrations/261_chat_read_record.sql', import.meta.url), 'utf8'));
  const pool = db as unknown as Pool;
  const sessionId = '00000000-0000-0000-0000-000000000003';
  await db.query(`INSERT INTO ai_chat_read_record (session_id, item_kind, item_id, title, completeness, unit, tool) VALUES
    ($1,'note','n1','Launch   Plan','full','chars','read_note'),
    ($1,'note','n2','Private','full','chars','read_note'),
    ($1,'task','t1','Other','preview','items','list_tasks')`, [sessionId]);
  await db.query('UPDATE ai_chat_sessions SET excluded_sources=$2::jsonb WHERE id=$1', [sessionId, JSON.stringify([{ id: 'note:n2', title: 'Private' }])]);
  const found = await findReadRecordEntries(pool, sessionId, { keys: ['note:n2', 'task:t1'], titles: [' launch plan ', 'private'] });
  assert.deepEqual(found.map(entry => `${entry.kind}:${entry.id}`).sort(), ['note:n1', 'task:t1']);
  assert.deepEqual(await findReadRecordEntries(pool, sessionId, { keys: [], titles: [] }), []);
});

test('note receipts require coherent counts and cannot replace a confirmed verdict', async () => {
  const receipt = { state: 'saved' as const, applied: 1, failed: [] };
  const background = { ...receipt, noteId: '123e4567-e89b-42d3-a456-426614174000', background: true, versionId: 'version' };
  assert.deepEqual(parseNoteEditReceipt(background), background);
  assert.equal(parseNoteEditReceipt({ ...background, background: false }), null);
  assert.equal(parseNoteEditReceipt({ ...background, noteId: 'not-a-note' }), null);
  for (const invalid of [{ applied: -1 }, { applied: 0 }, { applied: 0.5 }, { failed: [null] },
    { failed: ['Skipped'] }, { state: 'partial' }, { error: 'Save failed' }]) {
    assert.equal(parseNoteEditReceipt({ ...receipt, ...invalid }), null);
  }
  const blocked = { ...receipt, state: 'blocked' as const, error: 'Conflict' };
  assert.match(noteEditReceiptText(blocked), /saving was not confirmed/);
  const db = await fixture();
  try {
    const pool = db as unknown as Pool;
    assert.equal(await setNoteEditReceipt(pool, '2', receipt), true);
    assert.equal(await setNoteEditReceipt(pool, '2', receipt), true);
    assert.equal(await setNoteEditReceipt(pool, '2', blocked), false);
    assert.equal(await setNoteEditReceipt(pool, '1', receipt), false);
    const history = await getSessionHistory(pool, '00000000-0000-0000-0000-000000000001');
    assert.equal(history[0]?.noteEditResult, undefined);
    assert.deepEqual(history[1]?.noteEditResult, receipt);
    assert.ok(!('noteEdits' in history[1]!));
    assert.equal(await setNoteEditReceipt(pool, '4', blocked), true);
    const interrupted = await getSessionHistory(pool, '00000000-0000-0000-0000-000000000002');
    assert.deepEqual(interrupted[1]?.noteEditResult, blocked);
    assert.deepEqual((await db.query('SELECT note_edit_receipt FROM ai_chat_messages WHERE id=2')).rows,
      [{ note_edit_receipt: receipt }]);
  } finally { await db.close(); }
});

test('a reply interrupted before editor delivery stays unconfirmed until its own receipt arrives', async t => {
  const db = await fixture();
  t.after(() => db.close());
  const pool = db as unknown as Pool;
  const session = '00000000-0000-0000-0000-000000000003';
  const turnId = '123e4567-e89b-12d3-a456-426614174000';
  const { assistantMessageId } = await appendTurn(pool, session, 'Append text', 'I added it.', { awaitingNoteEdit: true, contextUsed: { turnId } });
  const history = await getSessionHistory(pool, session);
  const interrupted = history.find(message => message.id === assistantMessageId);
  assert.equal(interrupted?.noteEditResult?.state, 'blocked');
  assert.equal(interrupted?.noteEditResult?.applied, 0);
  assert.deepEqual(await getSessionHistory(pool, session, turnId), [interrupted]);
  assert.deepEqual(await getSessionHistory(pool, '00000000-0000-0000-0000-000000000001', turnId), []);
  assert.ok(history.every(message => message.role === 'assistant' || !message.noteEditResult));
  assert.match((await getModelHistory(pool, session)).at(-1)!.content, /No saved edit was confirmed/);
  assert.equal(parseNoteEditReceipt({ state: 'pending' }), null);
  const receipt = { state: 'saved' as const, applied: 1, failed: [] };
  assert.equal(await setNoteEditReceipt(pool, assistantMessageId, receipt), true);
  assert.deepEqual((await getSessionHistory(pool, session, turnId))[0]?.noteEditResult, receipt);
  assert.deepEqual((await getSessionHistory(pool, session)).find(message => message.id === assistantMessageId)?.noteEditResult, receipt);
  assert.match((await getModelHistory(pool, session)).at(-1)!.content, /applied and saved/);
});

test('a late receipt survives a rollup without summarising the unconfirmed claim or reviving a prior topic', async t => {
  const db = await fixture();
  t.after(() => db.close());
  const pool = db as unknown as Pool;
  const session = '00000000-0000-0000-0000-000000000003';
  const { assistantMessageId } = await appendTurn(pool, session, 'Change title', 'Title changed.', { awaitingNoteEdit: true });
  const overflow = () => db.query(`INSERT INTO ai_chat_messages (session_id, role, content)
    SELECT $1, 'user', 'Next' FROM generate_series(1,$2::integer)`, [session, AI_ROLLING_SUMMARY_TRIGGER_MESSAGES]);
  await overflow();
  await rollUpSummaryIfNeeded(pool, session, async (_, batch) => {
    assert.ok(!batch.some(item => item.content === 'Title changed.'));
    return 'Requested a title change.';
  });
  const pending = await getModelHistory(pool, session);
  assert.match(pending[1]!.content, /No saved edit was confirmed/);
  assert.ok(!pending[0]!.content.includes('pending-editor-replies'));
  assert.ok(await setNoteEditReceipt(pool, assistantMessageId, { state: 'saved', applied: 1, failed: [] }));
  assert.match((await getModelHistory(pool, session))[1]!.content, /applied and saved/);
  assert.ok((await getModelHistory(pool, session, true)).every(item => item.role === 'user'));
  await overflow();
  await rollUpSummaryIfNeeded(pool, session, async (previous, batch) => {
    assert.equal(previous, 'Requested a title change.');
    assert.deepEqual(batch.filter(item => item.noteEditResult).map(item => item.noteEditResult?.state), ['saved']);
    return 'Title saved.';
  });
  assert.ok(!(await getModelHistory(pool, session)).some(item => item.content.includes('Title changed.')));
  await appendTurn(pool, session, 'New topic', 'OK', { topicChanged: true });
  assert.deepEqual((await getModelHistory(pool, session)).map(item => item.content), ['New topic', 'OK']);
});

test('same-time turns retain numeric order and one editor verdict in alternate answers, excerpts and summaries', async t => {
  const db = await fixture();
  t.after(() => db.close());
  const pool = db as unknown as Pool;
  const session = '00000000-0000-0000-0000-000000000003';
  await db.exec(`ALTER SEQUENCE ai_chat_messages_id_seq RESTART WITH 9`);
  const answer = `Reformatted ${'paragraph '.repeat(600)}`;
  const pair = await appendTurn(pool, session, 'Change the note', answer, { awaitingNoteEdit: true, topicChanged: true });
  assert.deepEqual((await getSessionHistory(pool, session)).slice(-2).map(m => m.id), ['9', '10']);
  assert.equal((await getTurnForAlternate(pool, session, pair.assistantMessageId))?.userMessage, 'Change the note');
  const next = await appendTurn(pool, session, 'What changed?', 'Checking');
  const prior = (await getTurnForAlternate(pool, session, next.assistantMessageId))?.history.at(-1);
  assert.match(prior!.content, /No saved edit was confirmed/);
  const [match] = await searchPastChats(pool, 'Reformatted', undefined);
  assert.match(match!.excerpt, /No saved edit was confirmed/);
  assert.ok(match!.excerpt.length <= 400);
  for (const query of [undefined, 'Reformatted']) {
    const chat = await readPastChat(pool, session, 10, query);
    const text = chat!.messages.find(m => m.content.startsWith('Reformatted'))!.content;
    assert.ok(text.length <= (query ? 5000 : 2000));
    assert.match(text, /…\n\n\[Editor receipt: No saved edit was confirmed\.\]$/);
    const restricted = await readPastChat(pool, session, 10, query, new Set(['excluded']));
    assert.ok(restricted!.messages.every(m => m.role === 'user'));
  }
  assert.ok(await setNoteEditReceipt(pool, pair.assistantMessageId, { state: 'partial', applied: 1, failed: ['Unmatched'] }));
  await db.query(`INSERT INTO ai_chat_messages (session_id, role, content)
    SELECT $1, 'user', 'Follow-up' FROM generate_series(1,$2::integer)`, [session, AI_ROLLING_SUMMARY_TRIGGER_MESSAGES]);
  let rolled = false;
  await rollUpSummaryIfNeeded(pool, session, async (_, batch) => {
    const text = toConversationMessages(batch).find(m => m.role === 'assistant')!.content;
    assert.match(text, /1 edit\(s\) applied, 1 FAILED/);
    assert.equal(text.match(/Editor receipt/g)?.length, 1);
    rolled = true;
    return 'One change saved; the other failed.';
  });
  assert.ok(rolled);
  assert.equal((await getSessionHistory(pool, session)).find(m => m.id === '10')?.content, answer);
});

test('script brief history resolves stable note IDs and only falls back to unique legacy titles', async t => {
  const db = await fixture();
  t.after(() => db.close());
  const pool = db as unknown as Pool;
  const noteId = '123e4567-e89b-12d3-a456-426614174000';
  const currentSession = '00000000-0000-0000-0000-000000000003';
  await db.exec(`
    CREATE TABLE notes (id uuid PRIMARY KEY, status text NOT NULL, content text NOT NULL);
    CREATE FUNCTION note_list_metadata(saved text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
      SELECT jsonb_build_object('title', COALESCE(NULLIF((saved::jsonb)->>'title', ''), 'Untitled'))
    $$;
    CREATE INDEX idx_ai_chat_messages_fts ON ai_chat_messages USING GIN (to_tsvector('english', content));
  `);
  await db.query(`INSERT INTO notes (id,status,content) VALUES ($1,'active',$2)`,
    [noteId, JSON.stringify({ title: 'Launch script' })]);
  await db.query(`INSERT INTO ai_chat_messages (session_id,role,content) VALUES
    ('00000000-0000-0000-0000-000000000001','user',$1),
    ('00000000-0000-0000-0000-000000000002','user',$2),
    ($3,'user',$1)`,
  [`[Viewing note: "Launch script" (id:${noteId})]\nWrite a 30 minute script`,
    '[Viewing note: "Launch script"]\nKeep the examples practical', currentSession]);

  assert.deepEqual(await getNoteLinkedBriefHistory(pool, noteId, currentSession), [
    { role: 'user', content: `[Viewing note: "Launch script" (id:${noteId})]\nWrite a 30 minute script` },
    { role: 'user', content: '[Viewing note: "Launch script"]\nKeep the examples practical' },
  ]);
  await db.query(`INSERT INTO notes (id,status,content) VALUES ($1,'active',$2)`,
    ['123e4567-e89b-12d3-a456-426614174001', JSON.stringify({ title: 'Launch script' })]);
  assert.deepEqual(await getNoteLinkedBriefHistory(pool, noteId, currentSession), [
    { role: 'user', content: `[Viewing note: "Launch script" (id:${noteId})]\nWrite a 30 minute script` },
  ]);
  await db.query(`UPDATE notes SET content=$2 WHERE id=$1`, [noteId, JSON.stringify({ title: 'Renamed' })]);
  await db.query(`UPDATE ai_chat_sessions SET note_id=$1 WHERE id=$2`, [noteId, '00000000-0000-0000-0000-000000000002']);
  await db.query(`INSERT INTO ai_chat_messages (session_id,role,content) VALUES ($1,'user',$2)`,
    ['00000000-0000-0000-0000-000000000002', '[Viewing note: "Renamed" (id:123e4567-e89b-12d3-a456-426614174001)]\nUnrelated brief']);
  const recovered = await getNoteLinkedBriefHistory(pool, noteId, currentSession);
  assert.ok(recovered.some(turn => turn.content.endsWith('Write a 30 minute script')));
  assert.ok(!recovered.some(turn => turn.content.endsWith('Unrelated brief')));
  const correction = { role: 'user' as const, content: `[Viewing note: "Old title" (id:${noteId})]\nMake it 20 minutes` };
  assert.deepEqual(await getNoteLinkedBriefHistory(pool, noteId, currentSession, [
    correction,
    { role: 'assistant', content: 'Try 40 minutes' },
    { role: 'user', content: '[Viewing note: "Renamed" (id:123e4567-e89b-12d3-a456-426614174001)]\nUse 60 minutes' },
    { role: 'user', content: '[Viewing document: "Renamed"]\nUse 10 minutes' },
  ]), [...recovered, correction]);
});

async function fixture(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE ai_chat_sessions (
      id uuid PRIMARY KEY,
      note_id uuid,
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

test('an alternative is recoverable only by its own session and turn; a failed switch preserves both answers', async t => {
  const db = await fixture();
  t.after(() => db.close());
  await db.exec(await readFile(new URL('../src/db/migrations/045_chat_alternates.sql', import.meta.url), 'utf8'));
  const query = db.query.bind(db);
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  const session = '00000000-0000-0000-0000-000000000001';
  const other = '00000000-0000-0000-0000-000000000002';
  const turn = '123e4567-e89b-42d3-a456-426614174000';
  const adjacent = '123e4567-e89b-42d3-a456-426614174001';
  for (const invalid of ['', [turn, adjacent], 'not-a-turn']) assert.throws(() => optionalChatTurnId(invalid), /single chat turn/);
  const initial = await getSessionHistory(pool, session);
  await assert.rejects(saveAlternate(pool, other, '2', turn, 'other', 'Wrong chat'), /not found/);
  await assert.rejects(saveAlternate(pool, session, '1', turn, 'other', 'User message'), /not found/);
  const first = await saveAlternate(pool, session, '2', turn, 'other', 'Answer A');
  const second = await saveAlternate(pool, session, '2', adjacent, 'other', 'Answer B');
  assert.deepEqual(await listAlternates(pool, other, turn), []);
  assert.deepEqual(await listAlternates(pool, session, optionalChatTurnId(turn)), [first]);
  await db.exec(`CREATE FUNCTION reject_removal() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'removal failed'; END; $$;
    CREATE TRIGGER fail_removal BEFORE DELETE ON chat_alternates FOR EACH ROW EXECUTE FUNCTION reject_removal();`);
  await assert.rejects(useAlternate(pool, turn), /removal failed/);
  assert.deepEqual(await getSessionHistory(pool, session), initial);
  assert.deepEqual(await listAlternates(pool, session), [first, second]);
  await db.exec('DROP TRIGGER fail_removal ON chat_alternates');
  await useAlternate(pool, turn);
  await assert.rejects(useAlternate(pool, turn), /not found/);
  assert.deepEqual(await listAlternates(pool, session, turn), []);
  assert.deepEqual(await getSessionHistory(pool, session), [initial[0], { ...initial[1], content: first.content }]);
  const remaining = await listAlternates(pool, session);
  assert.equal(remaining.length, 2);
  assert.deepEqual(remaining.find(item => item.id === adjacent), second);
  const original = remaining.find(item => item.model === 'original')!;
  assert.equal(original.content, initial[1]!.content);
  await useAlternate(pool, original.id);
  assert.deepEqual(await getSessionHistory(pool, session), initial);
});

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

test('draft failure context survives a status check but never crosses exclusions or a new topic', async t => {
  const db = await fixture();
  t.after(() => db.close());
  const pool = db as unknown as Pool;
  const session = '00000000-0000-0000-0000-000000000003';
  const idea = 'Maintenance time matters more than licence fees.';
  await appendTurn(pool, session, idea, 'Noted.', { topicChanged: true });
  const status = 'Is Iris finished yet?';
  await appendTurn(pool, session, status, 'Still working.', { topicChanged: !!topicShiftInstruction(0.566822, status, 'fixture boundary') });
  const request = 'Draft the newsletter from our discussion.';
  const sources = ['draft_public_content'];
  await appendTurn(pool, session, request, 'Could not verify the quotations.', {
    sources, topicChanged: !!topicShiftInstruction(0.694340, request, 'fixture boundary'), contextUsed: { turnIncomplete: true, draftFailure: 'quote' },
  });
  const active = await getModelHistory(pool, session);
  assert.equal(active[0]?.content, idea);
  assert.equal(active.at(-1)?.incompleteDraft, 'quote');
  assert.ok((await getModelHistory(pool, session, true)).every(message => !message.incompleteDraft));
  await appendTurn(pool, session, 'Try again.', 'Earlier failure.', { sources, contextUsed: { turnIncomplete: true } });
  assert.equal((await getModelHistory(pool, session)).at(-1)?.incompleteDraft, 'other');
  const material = 'Original account. '.repeat(140);
  await appendTurn(pool, session, material, 'Rejected.', { sources, contextUsed: { turnIncomplete: true, draftFailure: 'not-queued' } });
  assert.equal((await getModelHistory(pool, session)).at(-1)?.incompleteDraft, 'not-queued');
  assert.equal((await readPastChat(pool, session))?.messages.at(-2)?.content, material);
  await appendTurn(pool, session, material.repeat(3), 'Reviewed copy.', { sources });
  assert.equal((await readPastChat(pool, session))?.messages.at(-2)?.truncated, true);
  assert.equal((await getModelHistory(pool, session)).at(-1)?.incompleteDraft, undefined);
  await appendTurn(pool, session, 'New topic: list my tasks.', 'Unavailable.', { topicChanged: true, contextUsed: { turnIncomplete: true } });
  assert.ok((await getModelHistory(pool, session)).every(message => !message.incompleteDraft && message.content !== idea));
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

test('history over its budget keeps the summary and latest exchange, then the newest messages, behind a read_past_chat notice', () => {
  const wording = new Map([['shortened', 'SHORT {{count}} {{chatId}}'], ['withheld', 'WITHHELD {{count}} {{chatId}}']]);
  const summary: ConversationMessage = { role: 'system', content: 'Earlier summary.' };
  const oldest: ConversationMessage = { role: 'user', content: 'one '.repeat(900) };
  const older: ConversationMessage = { role: 'assistant', content: 'two '.repeat(900) };
  const recent: ConversationMessage[] = [{ role: 'user', content: 'three '.repeat(100) }, { role: 'assistant', content: 'four '.repeat(100) }];
  const latest: ConversationMessage = { role: 'user', content: 'latest question' };
  const history = [summary, oldest, older, ...recent, latest];
  const kept = [summary, ...recent, latest].reduce((sum, message) => sum + textTokens(message.content), 0);

  const fitted = fitHistory(history, { wording, chatId: 'chat-1', budget: kept + 60 });
  const notice = { role: 'system', content: 'WITHHELD 2 chat-1' };
  assert.deepEqual(fitted.sent, [summary, notice, ...recent, latest]);
  assert.deepEqual(fitted.origins, fitted.sent);
  assert.equal(fitted.notice, fitted.sent[1]);
  assert.deepEqual([fitted.withheld, fitted.shortened], [2, 0]);

  // A long message that does not fit whole goes as its opening when that fits; nothing is skipped from the middle.
  const long: ConversationMessage = { role: 'assistant', content: 'two '.repeat(2000) };
  const opening = `${long.content.slice(0, 2000)}\n\nSHORT 6,000 chat-1`;
  const shortened = fitHistory([summary, oldest, long, ...recent, latest],
    { wording, chatId: 'chat-1', budget: kept + 60 + textTokens(opening) });
  assert.deepEqual(shortened.sent, [summary, { role: 'system', content: 'WITHHELD 1 chat-1' }, { ...long, content: opening }, ...recent, latest]);
  assert.deepEqual(shortened.origins.slice(2), [long, ...recent, latest]);
  assert.deepEqual([shortened.withheld, shortened.shortened], [1, 1]);

  // Pinned messages are sent whatever the budget; without the wording or the chat's id nothing is left out.
  const pinned = fitHistory(history, { wording, chatId: 'chat-1', budget: kept + textTokens(oldest.content) + 60, pinned: new Set([oldest]) });
  assert.deepEqual(pinned.sent, [summary, oldest, { role: 'system', content: 'WITHHELD 1 chat-1' }, ...recent, latest]);
  assert.deepEqual(fitHistory(history, { wording: new Map(), chatId: 'chat-1', budget: kept + 60 }).sent, history);
  assert.deepEqual(fitHistory(history, { wording, budget: kept + 60 }).sent, history);
  assert.deepEqual(fitHistory(history, { wording, chatId: 'chat-1', budget: 100_000 }).sent, history);
});

test('without a budget only older long replies are shortened, and only when the notice can name the chat', () => {
  const wording = new Map([['shortened', 'SHORT {{count}} {{chatId}}']]);
  const long: ConversationMessage = { role: 'assistant', content: 'draft '.repeat(1200) };
  const history: ConversationMessage[] = [long, ...Array.from({ length: 6 }, (_, index): ConversationMessage =>
    ({ role: index % 2 === 0 ? 'user' : 'assistant', content: `message ${index}` })), long];
  const fitted = fitHistory(history, { wording, chatId: 'chat-1' });
  assert.equal(fitted.sent[0]!.content, `${long.content.slice(0, 2000)}\n\nSHORT 5,200 chat-1`);
  assert.deepEqual(fitted.sent.slice(1), history.slice(1));
  assert.deepEqual([fitted.withheld, fitted.shortened], [0, 1]);
  assert.deepEqual(fitHistory(history, { wording }).sent, history);
});

test('the rolling summary folds by size under context selection, keeping the latest exchange and never only deferred replies', () => {
  const short = (count: number): { role: string; content: string }[] => Array.from({ length: count }, (_, index) =>
    ({ role: index % 2 === 0 ? 'user' : 'assistant', content: `m${index}` }));
  assert.equal(rollupSplit(short(24), false), undefined);
  assert.equal(rollupSplit(short(25), false), 17);
  assert.equal(rollupSplit(short(25), true), 17);

  const large = [
    { role: 'user', content: 'x '.repeat(3000) }, { role: 'assistant', content: 'y '.repeat(3000) },
    { role: 'user', content: 'small' }, { role: 'assistant', content: 'small reply' },
    { role: 'user', content: 'latest' }, { role: 'assistant', content: 'z '.repeat(1500) },
  ];
  assert.equal(rollupSplit(large, false), undefined);
  assert.equal(rollupSplit(large, true), 2);
  // Folding only deferred pending-receipt replies would move the summary's position back.
  assert.equal(rollupSplit([{ role: 'assistant', content: 'pending '.repeat(3000), deferred: true },
    { role: 'user', content: 'x '.repeat(3500) }, { role: 'assistant', content: 'y '.repeat(3500) }], true), undefined);
});

const toolCall = (id: string, name: string, args: Record<string, unknown>): LlmToolCall =>
  ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const toolCalls = (...calls: LlmToolCall[]): LlmMessage => ({ role: 'assistant', content: null, tool_calls: calls });
const toolResult = (id: string): LlmMessage => ({ role: 'tool', tool_call_id: id, content: 'x '.repeat(1000) });

test('earlier tool results over the budget are sent as placeholders: repeated results, then searches, then reads', () => {
  const size = textTokens('x '.repeat(1000));
  const messages: LlmMessage[] = [
    { role: 'system', content: 'system' }, { role: 'user', content: 'question' },
    toolCalls(toolCall('r1', 'read_knowledge_record', { id: 'a', query: 'q' }), toolCall('s1', 'search_knowledge_base', { query: 'q' })),
    toolResult('r1'), toolResult('s1'),
    toolCalls(toolCall('r2', 'read_knowledge_record', { query: 'q', id: 'a' }), toolCall('w1', 'propose_note_edit', { content: 'c' }),
      toolCall('k1', 'read_knowledge_record', { id: 'b' })),
    toolResult('r2'), toolResult('w1'), toolResult('k1'),
    toolCalls(toolCall('n1', 'read_knowledge_record', { id: 'c' })), toolResult('n1'),
  ];
  const options = { wording: '{{tool}} {{tokens}}', restorable: new Set(['read_knowledge_record', 'search_knowledge_base']),
    searches: new Set(['search_knowledge_base']), kept: new Set(['k1']) };
  const budget = new ToolResultBudget(options);
  const placeholder = (tool: string, args: Record<string, unknown>): string =>
    JSON.stringify({ replaced: true, tool, arguments: args, note: `${tool} ${size.toLocaleString('en-GB')}` });

  // r2 repeats r1 with its arguments in another order, so r1 goes first, then the search; the reads then fit.
  const first = budget.fit(messages, 4 * size + 200);
  assert.deepEqual(first.replaced, [
    { callId: 'r1', name: 'read_knowledge_record', tokens: size, reason: 'repeated' },
    { callId: 's1', name: 'search_knowledge_base', tokens: size, reason: 'search' },
  ]);
  assert.deepEqual(first.sent[3], { role: 'tool', tool_call_id: 'r1', content: placeholder('read_knowledge_record', { id: 'a', query: 'q' }) });
  assert.deepEqual(first.sent[4], { role: 'tool', tool_call_id: 's1', content: placeholder('search_knowledge_base', { query: 'q' }) });
  assert.equal(first.sent.filter((message, index) => message !== messages[index]).length, 2);
  assert.equal(messages[3]!.content, 'x '.repeat(1000), 'the turn keeps every result for its own checks');
  assert.equal(first.before, 6 * size);
  assert.ok(first.after <= 4 * size + 200);

  // Write receipts, kept calls and results the model has not seen yet stay whatever the budget; placeholders persist.
  const second = budget.fit(messages, 0);
  assert.deepEqual(second.replaced.map(item => [item.callId, item.reason]), [['r2', 'read']]);
  assert.deepEqual(second.sent.slice(3, 5), first.sent.slice(3, 5));
  assert.deepEqual(second.sent.slice(7), messages.slice(7));

  // A result read again after it was replaced is kept for the rest of the turn, so reads never displace each other.
  messages.push(toolCalls(toolCall('r3', 'read_knowledge_record', { id: 'a', query: 'q' })), toolResult('r3'),
    toolCalls(toolCall('t1', 'read_note_tags', {})), { role: 'tool', tool_call_id: 't1', content: '[]' });
  const third = budget.fit(messages, 0);
  assert.deepEqual(third.replaced.map(item => item.callId), ['n1']);
  assert.equal(third.sent[12], messages[12]);

  // Without the placeholder wording nothing is replaced.
  for (const wording of [undefined, ' ']) assert.equal(new ToolResultBudget({ ...options, wording }).fit(messages, 0).sent, messages);
});

test('the context manifest counts a replaced tool result as its placeholder from the call that sends it', async () => {
  const manifest = new ContextManifest();
  const read = toolCall('r1', 'read_knowledge_record', { id: 'a' });
  const messages: LlmMessage[] = [{ role: 'user', content: 'question' }, toolCalls(read), toolResult('r1')];
  manifest.setBaseMessages(1);
  manifest.snapshotRound(messages, []);
  manifest.snapshotRound([...messages.slice(0, 2), { role: 'tool', tool_call_id: 'r1', content: 'placeholder' }], []);
  await manifest.settled();
  const summary = manifest.summary();
  const calls = textTokens(JSON.stringify([read]));
  const [full, small] = [textTokens('x '.repeat(1000)), textTokens('placeholder')];
  assert.deepEqual(summary.rounds.map(round => round.estimatedTokens), [calls + full, calls + small]);
  assert.equal(summary.layers.page.tokens, calls + small);
  assert.deepEqual(summary.items.filter(item => item.detail === 'read_knowledge_record').map(item => [item.source, item.round, item.tokens]),
    [['replaced-tool-results', 1, full], ['tool-result-placeholders', 2, small]]);
});
