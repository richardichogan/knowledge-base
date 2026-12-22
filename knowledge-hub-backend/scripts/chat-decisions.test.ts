import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { FoundryClient } from '../src/ai/foundryClient.js';
import { mockFoundry } from './fixtures/mockFoundry.js';
import { addDecision, deleteDecision, listDecisions, listDecisionsState, updateDecision, updateDecisionsFromExchange } from '../src/ai/chatDecisions.js';
import { decideAction, openChatDecisionsSql } from '../src/goals/decide.js';

const first = '00000000-0000-4000-8000-000000000001';
const second = '00000000-0000-4000-8000-000000000002';

async function fixture(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE ai_chat_sessions (id UUID PRIMARY KEY, title TEXT);
    CREATE TABLE chat_decisions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), session_id UUID NOT NULL REFERENCES ai_chat_sessions(id),
      status TEXT NOT NULL, text TEXT NOT NULL, source TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    INSERT INTO ai_chat_sessions (id) VALUES ('${first}'), ('${second}');
  `);
  return db;
}

function asPool(db: PGlite): Pool {
  return {
    query: async (sql: string, values?: unknown[]) => {
      const result = await db.query(sql, values);
      return { ...result, rowCount: result.affectedRows ?? result.rows.length };
    },
  } as unknown as Pool;
}

test('dropping a decision suppresses automatic duplicates only in its chat', async t => {
  const db = await fixture();
  const pool = asPool(db);
  try {
    const dropped = await addDecision(pool, first, 'open', 'Which vendor?', 'auto');
    await addDecision(pool, first, 'open', 'Which vendor?', 'auto');
    await addDecision(pool, second, 'open', 'Which vendor?', 'auto');
    await decideAction(pool, 'decision-drop', { id: dropped.id }, 'richard');
    let prompt = '';
    mockFoundry(t.mock, 'chat', async (_model, messages) => {
      prompt = messages.map(message => message.content).join('\n');
      return JSON.stringify({ ops: [{ op: 'add', status: 'open', text: 'WHICH vendor!' }] });
    });

    assert.equal(await updateDecisionsFromExchange(pool, first, 'Continue', 'What about the vendor?'), false);
    assert.match(prompt, /Dropped questions:\n\["Which vendor\?"\]/);
    assert.match(prompt, /including paraphrases/);
    assert.deepEqual(await listDecisions(pool, first), []);
    assert.equal((await listDecisions(pool, second)).length, 1);
    await db.query(`UPDATE chat_decisions SET updated_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [dropped.id]);
    await addDecision(pool, first, 'open', 'Which vendor?', 'user');
    assert.equal((await listDecisions(pool, first)).length, 1, 'an explicit new decision remains visible');
  } finally { await db.close(); }
});

test('panel removal retains dismissal history in both the panel and Today, including stale edits', async t => {
  const db = await fixture();
  const pool = asPool(db);
  try {
    const decision = await addDecision(pool, first, 'open', 'Which vendor?', 'user');
    await addDecision(pool, first, 'open', 'WHICH vendor!', 'auto');
    await deleteDecision(pool, decision.id);
    await deleteDecision(pool, decision.id);
    assert.deepEqual(await listDecisions(pool, first), []);
    assert.deepEqual((await db.query(openChatDecisionsSql)).rows, []);
    assert.deepEqual((await listDecisionsState(pool, first)).dismissed, ['Which vendor?']);
    await assert.rejects(updateDecision(pool, decision.id, { status: 'open', text: 'Which supplier?' }), /removed/);
    t.mock.method(FoundryClient.prototype, 'chat', async () =>
      JSON.stringify({ ops: [{ op: 'add', status: 'open', text: 'Which vendor?' }] }));
    assert.equal(await updateDecisionsFromExchange(pool, first, 'Continue', 'Continuing'), false);
    const retained = await db.query<{ status: string; text: string }>('SELECT status, text FROM chat_decisions WHERE id=$1', [decision.id]);
    assert.deepEqual(retained.rows, [{ status: 'dropped', text: 'Which vendor?' }]);
  } finally { await db.close(); }
});

test('a dismissal during extraction rejects newly worded questions from the stale model response', async t => {
  const db = await fixture();
  const pool = asPool(db);
  try {
    const decision = await addDecision(pool, first, 'open', 'Which vendor?', 'auto');
    t.mock.method(FoundryClient.prototype, 'chat', async () => {
      await deleteDecision(pool, decision.id);
      return JSON.stringify({ ops: [{ op: 'add', status: 'open', text: 'Which supplier should we choose?' }] });
    });
    assert.equal(await updateDecisionsFromExchange(pool, first, 'Continue', 'Continuing'), false);
    assert.deepEqual(await listDecisions(pool, first), []);
    assert.deepEqual((await db.query(openChatDecisionsSql)).rows, []);
  } finally { await db.close(); }
});

test('an explicitly dropped automatic log entry retains its dismissal instead of being deleted', async t => {
  const db = await fixture();
  const pool = asPool(db);
  try {
    const decision = await addDecision(pool, first, 'open', 'Which vendor?', 'auto');
    t.mock.method(FoundryClient.prototype, 'chat', async () =>
      JSON.stringify({ ops: [{ op: 'remove', id: 'd1' }] }));
    assert.equal(await updateDecisionsFromExchange(pool, first, 'Drop that question', 'Dropped'), true);
    const retained = await db.query<{ status: string }>('SELECT status FROM chat_decisions WHERE id=$1', [decision.id]);
    assert.equal(retained.rows[0]?.status, 'dropped');
    assert.ok((await listDecisionsState(pool, first)).dismissed.includes('Which vendor?'));
  } finally { await db.close(); }
});

test('a concurrent drop wins over an in-flight automatic update', async t => {
  const db = await fixture();
  const pool = asPool(db);
  try {
    const decision = await addDecision(pool, first, 'open', 'Which vendor?', 'auto');
    t.mock.method(FoundryClient.prototype, 'chat', async () => {
      await decideAction(pool, 'decision-drop', { id: decision.id }, 'richard');
      return JSON.stringify({ ops: [
        { op: 'resolve', id: 'd1', text: 'Use vendor A' },
        { op: 'add', status: 'open', text: 'Which vendor?' },
      ] });
    });
    assert.equal(await updateDecisionsFromExchange(pool, first, 'Continue', 'Discussing vendors'), false);
    assert.deepEqual(await listDecisions(pool, first), []);
    const rows = await db.query<{ status: string }>('SELECT status FROM chat_decisions WHERE id = $1', [decision.id]);
    assert.equal(rows.rows[0]?.status, 'dropped');
  } finally { await db.close(); }
});

test('an automatic update cannot replace another open question with a dropped one', async t => {
  const db = await fixture();
  const pool = asPool(db);
  try {
    const dropped = await addDecision(pool, first, 'open', 'Which vendor?', 'auto');
    await decideAction(pool, 'decision-drop', { id: dropped.id }, 'richard');
    await addDecision(pool, first, 'open', 'Which region?', 'auto');
    t.mock.method(FoundryClient.prototype, 'chat', async () =>
      JSON.stringify({ ops: [{ op: 'update', id: 'd1', text: 'Which vendor?' }] }));
    assert.equal(await updateDecisionsFromExchange(pool, first, 'Continue', 'Discussing options'), false);
    assert.deepEqual((await listDecisions(pool, first)).map(d => d.text), ['Which region?']);
  } finally { await db.close(); }
});
