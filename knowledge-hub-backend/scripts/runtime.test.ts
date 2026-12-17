import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { getDb } from '../src/db/db.js';
import { applyMigrations, runMigrations } from '../src/db/migrate.js';
import { assertSafeDatabase, createRuntime } from '../src/runtime.js';
import { ukClock } from '../src/sync/ukClock.js';
import { mutateState, readState, weekOf } from '../src/goals/goals.js';
import { inPeakWindow, nextPeakWindow } from '../src/goals/proposals.js';
import { createSyncRun, getSyncRun, recordSyncProgress, recoverInterruptedWork, runClaimedJob, syncOutcome } from '../src/sync/runStore.js';
import { claimInterruptedTurn, dismissInterruptedTurn, getPendingTurn, PENDING_MESSAGE_CHARS, setPendingTurn } from '../src/ai/chatSessionStore.js';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { startSyncScheduler, stopSyncScheduler } from '../src/sync/scheduler.js';
import { INITIAL_SYNC_DELAY_MS } from '../src/config/constants.js';
import jwt from 'jsonwebtoken';
import { verifyBearerToken } from '../src/middleware/auth.js';
import { decodeVoiceFrame } from '../src/services/voice/voiceLiveRelay.js';

test('voice relay decodes complete UTF-8 events across frame fragments and rejects invalid envelopes', () => {
  const event = { type: 'relay.speak', text: 'Caf\u00e9' };
  const text = JSON.stringify(event);
  const bytes = Buffer.from(text);
  const split = bytes.indexOf(0xc3) + 1;
  for (const data of [bytes, Uint8Array.from(bytes).buffer, [bytes.subarray(0, split), bytes.subarray(split)]]) {
    assert.deepEqual(decodeVoiceFrame(data), { text, event });
  }
  for (const raw of ['{', 'null', '[]', '{"type":42}', '{"type":" "}']) {
    assert.equal(decodeVoiceFrame(Buffer.from(raw)), null);
  }
});

test('development against production data requires the real identity even with SKIP_AUTH', async t => {
  const nodeEnv = Object.getOwnPropertyDescriptor(env, 'NODE_ENV')!;
  const databaseMode = Object.getOwnPropertyDescriptor(env, 'DATABASE_MODE')!;
  const skipAuth = process.env.SKIP_AUTH;
  let server: ReturnType<ReturnType<typeof createApp>['listen']> | undefined;
  try {
    Object.defineProperty(env, 'NODE_ENV', { value: 'development', configurable: true });
    Object.defineProperty(env, 'DATABASE_MODE', { value: 'production', configurable: true });
    process.env.SKIP_AUTH = 'true';
    await assert.rejects(verifyBearerToken(undefined), /Missing access token/);
    const token = jwt.sign({ sub: 'authenticated-owner' }, env.JWT_SECRET, { expiresIn: '1m' });
    assert.equal(await verifyBearerToken(token), 'authenticated-owner');
    let phase: 'starting' | 'failed' | 'ready' | 'stopping' = 'ready';
    server = createApp(() => phase).listen(0, '127.0.0.1');
    await new Promise<void>(resolve => { server!.once('listening', resolve); });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const query = t.mock.method(getDb(), 'query', async () => assert.fail('Unauthenticated database query'));
    const connect = t.mock.method(getDb(), 'connect', async () => assert.fail('Unauthenticated transaction'));
    const origin = `http://127.0.0.1:${address.port}/api`;
    for (const [method, path] of [
      ['GET', 'tasks'], ['GET', 'people'], ['GET', 'companies'], ['GET', 'people/example/relationships'],
      ['POST', 'people/example/agenda'], ['PUT', 'companies/example'], ['POST', 'people/import'],
    ] as const) {
      const rejected = await fetch(`${origin}/${path}`, { method });
      assert.equal(rejected.status, 401);
      assert.deepEqual(await rejected.json(), { success: false, error: {
        code: 'UNAUTHORISED', message: 'Missing or malformed Authorization header',
      } });
    }
    for (const state of ['starting', 'failed', 'stopping'] as const) {
      phase = state;
      for (const [method, path] of [['GET', 'people'], ['POST', 'people/example/agenda'], ['PUT', 'companies/example']] as const) {
        const unavailable = await fetch(`${origin}/${path}`, { method, headers: { Authorization: `Bearer ${token}` } });
        assert.equal(unavailable.status, 503);
        assert.deepEqual(await unavailable.json(), { success: false, error: {
          code: 'NOT_READY', message: 'The service is not ready. Please retry shortly.',
        } });
      }
    }
    assert.equal(query.mock.callCount(), 0);
    assert.equal(connect.mock.callCount(), 0);
    phase = 'ready';
    query.mock.mockImplementationOnce(async () => ({ command: 'SELECT', oid: 0, fields: [], rows: [], rowCount: 0 }));
    const recovered = await fetch(`${origin}/people`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(recovered.status, 200);
    assert.deepEqual(await recovered.json(), { success: true, data: [] });
    assert.equal(query.mock.callCount(), 1);
    assert.equal(connect.mock.callCount(), 0, 'becoming ready does not replay writes');
    Object.defineProperty(env, 'DATABASE_MODE', { value: 'disposable', configurable: true });
    assert.equal(await verifyBearerToken(undefined), 'dev-user');
  } finally {
    if (server) await new Promise<void>(resolve => { server!.close(() => { resolve(); }); });
    Object.defineProperty(env, 'NODE_ENV', nodeEnv);
    Object.defineProperty(env, 'DATABASE_MODE', databaseMode);
    if (skipAuth === undefined) delete process.env.SKIP_AUTH;
    else process.env.SKIP_AUTH = skipAuth;
  }
});

test('liveness stays available while readiness reports startup/failure and becomes ready only explicitly', async () => {
  let phase: 'starting' | 'failed' | 'ready' | 'stopping' = 'starting';
  const app = createApp(() => phase);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => { server.once('listening', resolve); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const read = (path: string) => fetch(`http://127.0.0.1:${address.port}${path}`);
  try {
    assert.equal((await read('/health')).status, 200);
    assert.equal((await read('/ready')).status, 503);
    phase = 'failed';
    assert.equal((await read('/ready')).status, 503);
    phase = 'ready';
    assert.equal((await read('/ready')).status, 200);
    phase = 'stopping';
    assert.equal((await read('/ready')).status, 503);
  } finally { await new Promise<void>(resolve => { server.close(() => { resolve(); }); }); }
});

test('scheduler stop clears the initial timeout as well as interval timers', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(env, 'NODE_ENV')!;
  const pool = getDb();
  let queries = 0;
  const query = mock.method(pool, 'query', async () => { queries++; return { rows: [] }; });
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    assert.throws(() => startSyncScheduler(), /production mode/);
    Object.defineProperty(env, 'NODE_ENV', { value: 'production', configurable: true });
    startSyncScheduler();
    startSyncScheduler();
    stopSyncScheduler();
    await Promise.resolve();
    const before = queries;
    mock.timers.tick(INITIAL_SYNC_DELAY_MS + 600_000);
    await Promise.resolve();
    assert.equal(queries, before, 'Stopped timers cannot start integration work');
  } finally {
    stopSyncScheduler();
    mock.timers.reset();
    Object.defineProperty(env, 'NODE_ENV', descriptor);
    query.mock.restore();
  }
});

test('failed initialization never becomes ready or starts jobs; shutdown is idempotent and bounded', async () => {
  let jobs = 0;
  let closes = 0;
  const exits: number[] = [];
  const runtime = createRuntime({
    initialize: async () => { throw new Error('Migration failure'); },
    startJobs: () => { jobs++; }, stopJobs: () => {},
    closeServer: async () => { closes++; }, closeDatabase: async () => {},
    exit: code => { exits.push(code); }, logError: () => {},
  });
  await assert.rejects(runtime.start(), /Migration failure/);
  assert.equal(runtime.phase, 'failed');
  assert.equal(jobs, 0);
  await Promise.all([runtime.stop(1), runtime.stop(1)]);
  assert.equal(closes, 1);
  assert.deepEqual(exits, [1]);
  let release!: () => void;
  const slow = createRuntime({
    initialize: async () => {}, startJobs: () => {}, stopJobs: () => {},
    closeServer: () => new Promise(resolve => { release = resolve; }), closeDatabase: async () => {},
    exit: code => { exits.push(code); }, logError: () => {},
  }, 10);
  const stopping = slow.stop();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(exits.at(-1), 1);
  release();
  await stopping;
  assert.deepEqual(exits, [1, 1], 'A late shutdown cannot exit twice or replace a forced failure with success');
});
test('shutdown still closes the database after job or server cleanup fails', async () => {
  let databaseClosed = false;
  const errors: unknown[] = [];
  const exits: number[] = [];
  const runtime = createRuntime({
    initialize: async () => {}, startJobs: () => {},
    stopJobs: () => { throw new Error('Job cleanup failed'); },
    closeServer: async () => { throw new Error('Server cleanup failed'); },
    closeDatabase: async () => { databaseClosed = true; },
    exit: code => { exits.push(code); }, logError: (_message, error) => { errors.push(error); },
  });
  await runtime.stop();
  assert.equal(databaseClosed, true);
  assert.equal(errors.length, 2);
  assert.deepEqual(exits, [1]);
});
test('shutdown during startup cannot start schedulers; non-production requires an explicit safe DB', async () => {
  let finish!: () => void;
  let jobs = 0;
  const runtime = createRuntime({
    initialize: () => new Promise(resolve => { finish = resolve; }), startJobs: () => { jobs++; },
    stopJobs: () => {}, closeServer: async () => {}, closeDatabase: async () => {}, exit: () => {}, logError: () => {},
  });
  const starting = runtime.start();
  await runtime.stop();
  finish();
  await starting;
  assert.equal(jobs, 0);
  assert.throws(() => assertSafeDatabase('', 'postgresql://localhost/test', 'development'), /DATABASE_MODE/);
  assert.throws(() => assertSafeDatabase('local', 'postgresql://remote.invalid/prod', 'test'), /DATABASE_MODE/);
  assert.doesNotThrow(() => assertSafeDatabase('local', 'postgresql://127.0.0.1/test', 'development'));
  assert.doesNotThrow(() => assertSafeDatabase('disposable', 'postgresql://fixture.invalid/test', 'test'));
  assert.doesNotThrow(() => assertSafeDatabase('production', 'postgresql://remote.invalid/prod', 'development'));
  assert.throws(() => assertSafeDatabase('production', 'postgresql://remote.invalid/prod', 'test'), /DATABASE_MODE/);
  assert.throws(() => assertSafeDatabase('', 'postgresql://remote.invalid/prod', 'development'), /DATABASE_MODE/);
});
test('UK clock handles midnight, DST and weekly keys regardless of host timezone', () => {
  assert.equal(ukClock(new Date('2026-07-05T23:30:00Z')).day, '2026-07-06');
  assert.equal(ukClock(new Date('2026-07-06T07:00:00Z')).hour, 8);
  assert.equal(ukClock(new Date('2026-01-05T08:00:00Z')).hour, 8);
  assert.equal(ukClock(new Date('2026-03-29T01:00:00Z')).hour, 2);
  assert.equal(ukClock(new Date('2026-10-25T01:00:00Z')).hour, 1);
  assert.equal(ukClock(new Date('2026-07-05T23:30:00Z')).week, '2026-07-06');
  assert.equal(weekOf(new Date('2026-07-05T23:30:00Z')), '2026-07-06');
  assert.equal(weekOf(new Date('2027-01-01T00:00:00Z')), '2026-12-28');
});
test('proposal windows use London opening hours, including weekends when the clocks change', () => {
  assert.equal(inPeakWindow(new Date('2026-07-06T07:59:59.999Z')), false);
  assert.equal(inPeakWindow(new Date('2026-07-06T08:00:00Z')), true);
  assert.equal(inPeakWindow(new Date('2026-07-06T10:00:00Z')), false);
  assert.equal(nextPeakWindow(new Date('2026-07-06T08:00:00Z')), '2026-07-06T08:00:00.000Z');
  assert.equal(nextPeakWindow(new Date('2026-07-06T08:00:00.001Z')), '2026-07-06T15:00:00.000Z');
  assert.equal(nextPeakWindow(new Date('2026-03-27T18:00:00Z')), '2026-03-30T08:00:00.000Z');
  assert.equal(nextPeakWindow(new Date('2026-10-23T17:00:00Z')), '2026-10-26T09:00:00.000Z');
});
test('failed goal mutations cannot leak into shared defaults or overwrite unreadable saved state', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const pool = getDb();
  const query = (sql: string, params?: unknown[]) => db.query(sql, params);
  const release = t.mock.fn();
  t.mock.method(pool, 'query', query);
  t.mock.method(pool, 'connect', async () => ({ query, release }));
  await db.exec(`CREATE TABLE sync_state(source text PRIMARY KEY, last_cursor text, item_count int,
    updated_at timestamptz, last_sync_at timestamptz, last_error text)`);
  const initial = { entries: [] as string[] };
  await assert.rejects(mutateState(pool, 'goals', initial, state => {
    state.entries.push('discard');
    throw new Error('Interrupted');
  }), /Interrupted/);
  assert.equal(await readState(pool, 'goals'), null);
  await mutateState(pool, 'goals', initial, state => state.entries.push('saved'));
  assert.deepEqual(initial.entries, []);
  assert.deepEqual(await readState(pool, 'goals'), { entries: ['saved'] });
  await db.query('UPDATE sync_state SET last_cursor=$1', ['{unfinished']);
  await assert.rejects(readState(pool, 'goals'), /unreadable/);
  await assert.rejects(mutateState(pool, 'goals', initial, () => assert.fail('unexpected write')), /unreadable/);
  assert.deepEqual((await db.query('SELECT last_cursor FROM sync_state')).rows, [{ last_cursor: '{unfinished' }]);
  assert.equal(release.mock.callCount(), 3);
});
test('verify-only startup reads the existing ledger and never applies SQL or falls back to migration', async t => {
  const pool = getDb();
  const files = (await readdir(new URL('../src/db/migrations/', import.meta.url))).filter(name => name.endsWith('.sql'));
  const applied = [...files, 'later-compatible.sql'];
  let unavailable = false;
  const connect = t.mock.method(pool, 'connect', async () => assert.fail('attempted migration'));
  const query = t.mock.method(pool, 'query', async (sql: string) => {
    assert.equal(sql, 'SELECT filename FROM applied_migrations');
    if (unavailable) throw new Error('Migration ledger unavailable');
    return { rows: applied.map(filename => ({ filename })) };
  });
  await runMigrations(pool, 'verify');
  applied.shift();
  await assert.rejects(runMigrations(pool, 'verify'), /Unapplied migrations/);
  unavailable = true;
  await assert.rejects(runMigrations(pool, 'verify'), /ledger unavailable/);
  await assert.rejects(runMigrations(pool, 'invalid'), /DATABASE_MIGRATION_MODE/);
  assert.equal(query.mock.callCount(), 3);
  assert.equal(connect.mock.callCount(), 0);
});

test('migration runners serialize on one connection and failure rolls back SQL plus tracking', async () => {
  const db = new PGlite();
  const pool = getDb();
  let lock: Promise<void> = Promise.resolve();
  const firstInsert = 'INSERT INTO once_only VALUES (1)';
  let applied = 0;
  const releases: boolean[] = [];
  const connect = mock.method(pool, 'connect', async () => {
    let unlock = (): void => {};
    return {
      query: async (sql: string, values?: unknown[]) => {
        if (sql.includes('pg_advisory_lock(')) {
          const previous = lock;
          lock = new Promise(resolve => { unlock = resolve; });
          await previous;
          return { rows: [] };
        }
        if (sql.includes('pg_advisory_unlock(')) { unlock(); return { rows: [{ unlocked: true }] }; }
        if (sql === firstInsert) applied++;
        // Use the simple query protocol for multi-statement migration files.
        if (values === undefined) return db.exec(sql);
        return db.query(sql, values);
      },
      release: (discard: boolean) => { releases.push(discard); },
    };
  });
  try {
    const schema = 'CREATE TABLE IF NOT EXISTS once_only (id INTEGER PRIMARY KEY)';
    const migrations = [{ filename: '001.sql', sql: firstInsert }];
    await Promise.all([applyMigrations(pool, schema, migrations), applyMigrations(pool, schema, migrations)]);
    assert.equal(applied, 1);
    assert.deepEqual(releases, [false, false]);
    await assert.rejects(applyMigrations(pool, schema, [{ filename: '002.sql',
      sql: 'INSERT INTO once_only VALUES (2); SELECT * FROM nonexistent_table;' }]), /nonexistent_table/);
    assert.deepEqual(releases, [false, false, true], 'discard the failed connection before another attempt');
    assert.deepEqual((await db.query('SELECT id FROM once_only')).rows, [{ id: 1 }]);
    assert.deepEqual((await db.query('SELECT filename FROM applied_migrations')).rows, [{ filename: '001.sql' }]);

    const previousReader = async () => (await db.query('SELECT id FROM once_only ORDER BY id')).rows;
    const expansion = { filename: '003.sql', sql: 'ALTER TABLE once_only ADD COLUMN detail TEXT' };
    await applyMigrations(pool, schema, [...migrations, expansion]);
    await db.query("INSERT INTO once_only (id, detail) VALUES (3, 'saved after expansion')");
    // An older application starts with its own shorter migration list.
    await applyMigrations(pool, schema, migrations);
    assert.deepEqual(await previousReader(), [{ id: 1 }, { id: 3 }]);
    await db.query('INSERT INTO once_only (id) VALUES (4)');
    assert.deepEqual((await db.query('SELECT filename FROM applied_migrations ORDER BY filename')).rows,
      [{ filename: '001.sql' }, { filename: '003.sql' }]);
    await applyMigrations(pool, schema, [...migrations, expansion]);
    assert.deepEqual((await db.query('SELECT id, detail FROM once_only ORDER BY id')).rows,
      [{ id: 1, detail: null }, { id: 3, detail: 'saved after expansion' }, { id: 4, detail: null }]);
    assert.equal(applied, 1, 'returning to the expanded reader must not reapply earlier work');
  } finally { connect.mock.restore(); await db.close(); }
});
test('durable runs and claims track partial outcomes, interruptions and never replay claimed work', async () => {
  const db = new PGlite();
  await db.exec('CREATE TABLE ai_chat_sessions (id TEXT PRIMARY KEY, pending_turn JSONB)');
  await db.exec('CREATE TABLE ai_chat_messages (session_id TEXT, role TEXT, context_used JSONB, content TEXT)');
  await db.exec(await readFile(new URL('../src/db/migrations/065_runtime_runs.sql', import.meta.url), 'utf8'));
  await db.exec('ALTER TABLE sync_runs ADD COLUMN environment TEXT; ALTER TABLE scheduled_job_claims ADD COLUMN environment TEXT');
  await db.exec('CREATE TABLE agent_jobs(id UUID PRIMARY KEY)');
  for (const file of ['054_ai_usage_log.sql', '067_ai_usage_measured.sql', '117_ai_workflow_attribution.sql']) {
    await db.exec(await readFile(new URL(`../src/db/migrations/${file}`, import.meta.url), 'utf8'));
  }
  const pool = getDb();
  const query = mock.method(pool, 'query', (sql: string, values?: unknown[]) => db.query(sql, values));
  try {
    const first = await createSyncRun(pool, 'sync:2026-10-12:8');
    assert.ok(first);
    assert.equal(await createSyncRun(pool), null);
    const results = [{ source: 'good', indexed: 2, errors: 0, durationMs: 1 },
      { source: 'bad', indexed: 0, errors: 1, durationMs: 2 }];
    assert.equal(syncOutcome(results), 'partial');
    assert.equal(syncOutcome([results[1]!]), 'failed');
    await recordSyncProgress(pool, first.id, results, 'partial');
    assert.equal((await getSyncRun(pool, first.id))?.status, 'partial');
    assert.equal(await createSyncRun(pool, 'sync:2026-10-12:8'), null);
    const second = await createSyncRun(pool);
    assert.ok(second);
    let executions = 0;
    await runClaimedJob(pool, 'weekly', '2026-10-12', async () => { executions++; });
    assert.equal(await runClaimedJob(pool, 'weekly', '2026-10-12', async () => { executions++; }), false);
    await assert.rejects(runClaimedJob(pool, 'failing', 'day', async () => { throw new Error('integration unavailable'); }));
    assert.equal(await runClaimedJob(pool, 'failing', 'day', async () => { executions++; }), false);
    assert.equal(executions, 1);
    await setPendingTurn(pool, 'session', { turnId: 'old', message: 'Do an action', startedAt: '2026-10-12' });
    await assert.rejects(setPendingTurn(pool, 'session', { turnId: 'duplicate', message: 'Repeat', startedAt: '' }), /already running/);
    await recoverInterruptedWork(pool);
    assert.equal((await getSyncRun(pool, second.id))?.status, 'interrupted');
    await db.exec(`INSERT INTO ai_chat_messages VALUES ('session', 'assistant', '{"turnId":"other"}', 'A background reply')`);
    assert.equal((await getPendingTurn(pool, 'session'))?.status, 'interrupted');
    const retry = { turnId: 'retry', message: 'Do an action', startedAt: '2026-10-13' };
    await assert.rejects(claimInterruptedTurn(pool, 'session', 'different', retry), /has changed/);
    await assert.rejects(claimInterruptedTurn(pool, 'session', 'old', { ...retry, message: 'Different request' }), /has changed/);
    await assert.rejects(claimInterruptedTurn(pool, 'session', 'old', { ...retry, message: 'a'.repeat(PENDING_MESSAGE_CHARS) + '…' }), /shortened/);
    assert.equal(await dismissInterruptedTurn(pool, 'session', 'different'), false);
    assert.equal((await getPendingTurn(pool, 'session'))?.turnId, 'old');
    await db.exec(`INSERT INTO ai_chat_messages VALUES ('session', 'assistant', '{"turnId":"old"}', 'Already saved')`);
    assert.equal(await getPendingTurn(pool, 'session'), null);
    await assert.rejects(claimInterruptedTurn(pool, 'session', 'old', retry), /has changed/);
    await setPendingTurn(pool, 'session', { turnId: 'new', message: 'Explicit user request', startedAt: '' });
    await setPendingTurn(pool, 'session', null, 'old');
    assert.equal((await getPendingTurn(pool, 'session'))?.turnId, 'new');
    await setPendingTurn(pool, 'session', null, 'new');
    assert.equal(await getPendingTurn(pool, 'session'), null);
    await setPendingTurn(pool, 'session', { ...retry, turnId: 'restart' });
    await recoverInterruptedWork(pool);
    await claimInterruptedTurn(pool, 'session', 'restart', retry);
    await assert.rejects(claimInterruptedTurn(pool, 'session', 'restart', retry), /has changed/);
    assert.equal(await dismissInterruptedTurn(pool, 'session', 'retry'), false);
    assert.equal((await getPendingTurn(pool, 'session'))?.turnId, 'retry');
    await recoverInterruptedWork(pool);
    assert.equal(await dismissInterruptedTurn(pool, 'session', 'restart'), false);
    assert.equal(await dismissInterruptedTurn(pool, 'session', 'retry'), true);
  } finally { query.mock.restore(); await db.close(); }
});
