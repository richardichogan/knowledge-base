import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { createMemory, listMemories, parseMemoryPatch, updateMemory } from '../src/ai/athenaMemory.js';
import { effectiveOperationalGuidance, operationalGuidance } from '../src/ai/operationalGuidance.js';
import { acquireMemoryEdit, beginMemoryTurn, discardSharedMemoryDraft, listSharedMemoryDrafts, saveSharedMemoryDraft, withMemoryMutation } from '../src/ai/memoryLeases.js';

test('shared drafts survive an expired lease and require explicit, revision-safe takeover', async t => {
  const pg = new PGlite();
  t.after(() => pg.close());
  await pg.exec('CREATE TABLE athena_memories (id uuid PRIMARY KEY, content text NOT NULL, revision integer NOT NULL)');
  await pg.exec(readFileSync(new URL('../src/db/migrations/170_memory_edit_leases.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/172_memory_drafts.sql', import.meta.url), 'utf8'));
  const query = async (sql: string, values?: unknown[]) => {
    if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 0 };
    const result = await pg.query(sql, values);
    return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  const id = randomUUID();
  await query("INSERT INTO athena_memories VALUES ($1,'original',1)", [id]);
  assert.equal((await query('SELECT 1 AS present FROM athena_memories WHERE id::text=$1', [id])).rows.length, 1);
  const first = await acquireMemoryEdit(db, id);
  const draft = { content: 'unsaved', scopeType: 'global' as const, scopeValue: '', revision: 1, sequence: 1 };
  await saveSharedMemoryDraft(db, id, first.token, draft);
  await query("UPDATE athena_memory_edit_leases SET expires_at=NOW() - INTERVAL '1 second' WHERE token=$1", [first.token]);
  const turn = await beginMemoryTurn(db);
  await assert.rejects(withMemoryMutation(db, id, { type: 'athena', token: turn }, async () => true), /saved draft/i);
  await query("DELETE FROM athena_memory_edit_leases WHERE kind='turn'");
  await assert.rejects(acquireMemoryEdit(db, id), /confirm takeover/i);
  const restored = await acquireMemoryEdit(db, id, true);
  assert.deepEqual(restored.draft, draft);
  await assert.rejects(saveSharedMemoryDraft(db, id, first.token, { ...draft, content: 'stale', sequence: 2 }), /protection was lost/i);
  await assert.rejects(withMemoryMutation(db, id, { type: 'editor', token: restored.token, draftSequence: 1,
    draftContent: 'different', draftRevision: 1 }, async () => true), /saved draft/i);
  await assert.rejects(withMemoryMutation(db, id, { type: 'editor', token: restored.token, draftSequence: 1,
    draftContent: 'unsaved', draftRevision: 1 }, async () => true), /saved draft/i);
  const saved = await withMemoryMutation(db, id, { type: 'editor', token: restored.token, draftSequence: 1,
    draftContent: 'unsaved', draftRevision: 1, draftScopeType: 'global', draftScopeValue: null }, async client =>
    client.query("UPDATE athena_memories SET content='unsaved',revision=2 WHERE id=$1 RETURNING content", [id]));
  assert.equal(saved.rows[0]?.content, 'unsaved');
  assert.deepEqual(await listSharedMemoryDrafts(db), []);
  const second = await acquireMemoryEdit(db, id);
  const scopedDraft = { ...draft, scopeType: 'agent' as const, scopeValue: ' iris ', revision: 2 };
  await saveSharedMemoryDraft(db, id, second.token, scopedDraft);
  await assert.rejects(withMemoryMutation(db, id, { type: 'editor', token: second.token, draftSequence: 1,
    draftContent: 'unsaved', draftRevision: 2, draftScopeType: 'global', draftScopeValue: null }, async () => true), /saved draft/i);
  assert.equal(await withMemoryMutation(db, id, { type: 'editor', token: second.token, draftSequence: 1,
    draftContent: 'unsaved', draftRevision: 2, draftScopeType: 'agent', draftScopeValue: 'iris' }, async () => null), null);
  await discardSharedMemoryDraft(db, id, second.token, 1);
  await assert.rejects(saveSharedMemoryDraft(db, id, second.token, { ...draft, revision: 2, sequence: 2 }), /protection was lost/i);
  assert.deepEqual(await listSharedMemoryDrafts(db), []);
});

test('operational guidance updates retain scope and reject stale or invalid changes', async t => {
  const pg = new PGlite();
  t.after(() => pg.close());
  await pg.exec(`CREATE TABLE athena_memories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL, content text NOT NULL, scope_type text NOT NULL,
    scope_value text, status text NOT NULL, origin text NOT NULL, source_session_id uuid, source_excerpt text,
    last_applied_at timestamptz, created_at timestamptz NOT NULL DEFAULT NOW(),
    updated_at timestamptz NOT NULL DEFAULT NOW(), revision integer NOT NULL DEFAULT 1
  )`);
  const id = randomUUID();
  await pg.query(`INSERT INTO athena_memories (id,kind,content,scope_type,scope_value,status,origin)
    VALUES ($1,'instruction','original','feature','discover-picks','active','manual')`, [id]);
  const db = { query: (sql: string, values?: unknown[]) => pg.query(sql, values) } as unknown as Pool;
  assert.equal(await effectiveOperationalGuidance(db, 'morning-briefing'), operationalGuidance('morning-briefing')?.defaultGuidance);
  for (const scopeValue of ['publishing-picks', 'goals-brief', 'goals-scorecard', 'meeting-preparation', 'content-assessment', 'plan-review'] as const) {
    assert.equal(parseMemoryPatch({ scopeType: 'feature', scopeValue, kind: 'instruction' }).scopeValue, scopeValue);
    assert.equal(await effectiveOperationalGuidance(db, scopeValue), operationalGuidance(scopeValue)?.defaultGuidance);
  }
  const created = await createMemory(db, {
    kind: 'instruction',
    content: 'Be selective and explain the tradeoff.',
    scopeType: 'feature',
    scopeValue: 'plan-review',
  });
  assert.equal(created.scopeType, 'feature');
  assert.equal(created.scopeValue, 'plan-review');
  assert.equal((await listMemories(db)).some(memory => memory.scopeType === 'feature' && memory.scopeValue === 'plan-review'), true);
  const edited = await updateMemory(db, id, parseMemoryPatch({ content: 'updated' }), 1);
  assert.equal(edited?.content, 'updated');
  assert.equal(edited?.scopeValue, 'discover-picks');
  assert.equal(edited?.revision, 2);
  assert.equal(await effectiveOperationalGuidance(db, 'discover-picks'), 'updated');
  await pg.query("UPDATE athena_memories SET status='paused' WHERE id=$1", [id]);
  assert.equal(await effectiveOperationalGuidance(db, 'discover-picks'), operationalGuidance('discover-picks')?.defaultGuidance);
  assert.equal(await updateMemory(db, id, parseMemoryPatch({ content: 'stale' }), 1), null);
  assert.equal(await updateMemory(db, id, parseMemoryPatch({ kind: 'rule' }), 2), null);
  assert.equal(await updateMemory(db, id, parseMemoryPatch({ scopeValue: 'unknown' }), 2), null);
  assert.throws(() => parseMemoryPatch({ scopeType: 'feature', scopeValue: 'unknown' }), /unknown operational guidance/i);
  assert.throws(() => parseMemoryPatch({ scopeType: 'feature', scopeValue: 'discover-picks', kind: 'rule' }), /must be an instruction/i);
});
