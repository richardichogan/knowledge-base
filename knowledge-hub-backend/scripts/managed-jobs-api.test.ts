import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { addPublishingSchema } from './publishing-fixture.js';

process.env.DATABASE_URL = 'postgresql://isolated.invalid/jobs-api';
const { createJobsRouter } = await import('../src/routes/jobs.js');
const { env } = await import('../src/config/env.js');
const { executeJobTool } = await import('../src/ai/jobTools.js');
const { readAgents } = await import('../src/agents/agentProfiles.js');
const { acquireMemoryEdit, saveSharedMemoryDraft } = await import('../src/ai/memoryLeases.js');
const { proposeJob } = await import('../src/jobs/store.js');
const { errorHandler } = await import('../src/middleware/errorHandler.js');
const { runClaimedJob } = await import('../src/sync/runStore.js');
const { authorizeBuiltinRoutineStart } = await import('../src/jobs/builtinRoutines.js');

test('chat and UI share versioned jobs; confirmation is a user endpoint, not a model boolean', async () => {
  const pg = new PGlite();
  await pg.exec(readFileSync(new URL('../src/db/migrations/099_managed_jobs.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/065_runtime_runs.sql', import.meta.url), 'utf8'));
  await pg.exec("ALTER TABLE scheduled_job_claims ADD COLUMN environment text");
  await pg.exec(readFileSync(new URL('../src/db/migrations/171_builtin_routines.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/091_knowledge_indexing_switch.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/039_athena_memory.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/169_memory_categories.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/170_memory_edit_leases.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/172_memory_drafts.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/173_feature_guidance.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/174_morning_briefing_guidance.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/175_podcast_preparation_guidance.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/176_short_social_guidance.sql', import.meta.url), 'utf8'));
  await addPublishingSchema(pg);
  const query = async (sql: string, values?: unknown[]) => {
    if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 0 };
    const r = await pg.query(sql, values); return { ...r, rowCount: r.rows.length || r.affectedRows || 0 };
  };
  const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.assign(req, { userId: 'fixture-user' }); next(); });
  app.use('/api/jobs', createJobsRouter(() => db));
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/jobs`;
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() as { success: boolean; data: Record<string, unknown> & Array<Record<string, unknown>> } };
  };
  const oldMode = env.NODE_ENV;
  Object.assign(env, { NODE_ENV: 'production' });
  try {
    const config = { name: 'Chat-designed job', kind: 'prompt', prompt: 'Review Microsoft announcements.', schedule: { timezone: 'Europe/London', days: [1, 2, 3, 4, 5], times: ['06:00'] },
      approval: 'required', deviceId: '', inputFolder: '', outputFolder: '', outputs: ['think'] };
    await executeJobTool(db, { action: 'save', definition: config, enabled: true, confirmed: true }, 'fixture-chat');
    assert.equal((await call('')).body.data.length, 3, 'model-supplied confirmation cannot enable a job');
    const proposals = (await call('/proposals?sessionId=fixture-chat')).body.data;
    assert.equal(proposals.length, 1);
    const confirmed = await call(`/proposals/${proposals[0]!.id}/confirm`, 'POST', {});
    assert.equal(confirmed.status, 200);
    const jobId = confirmed.body.data.id;
    assert.equal(confirmed.body.data.enabled, true);
    const athena = (await readAgents(db, 'athena')).agents[0]!;
    assert.equal(athena.scheduledPrompts.find(job => job.id === jobId)?.prompt, config.prompt);
    assert.equal((await readAgents(db, 'iris')).agents[0]!.scheduledPrompts.some(job => job.id === jobId), false);
    const argus = (await readAgents(db, 'argus')).agents[0]!;
    assert.ok((await readAgents(db, 'echo')).agents[0]!.operationalPrompts.find(prompt => prompt.id === 'podcast-preparation')?.instructions.length);
    assert.ok((await readAgents(db, 'calliope')).agents[0]!.operationalPrompts.find(prompt => prompt.id === 'short-social-drafting')?.instructions.length);
    const briefing = argus.operationalPrompts.find(prompt => prompt.id === 'morning-briefing');
    const guidance = briefing?.instructions[0];
    assert.ok(guidance);
    await proposeJob(db, 'guidance-chat', { operation: 'feature-guidance', id: guidance.id, name: briefing.name,
      revision: guidance.revision, current: guidance.content, patch: { content: 'Keep the briefing concise.' } });
    const guidanceProposal = (await call('/proposals?sessionId=guidance-chat')).body.data[0]!;
    assert.equal((await readAgents(db, 'argus')).agents[0]!.operationalPrompts.find(prompt => prompt.id === 'morning-briefing')?.instructions[0]?.content, guidance.content);
    assert.equal((await call(`/proposals/${guidanceProposal.id}/confirm`, 'POST', {})).status, 200);
    assert.equal((await readAgents(db, 'argus')).agents[0]!.operationalPrompts.find(prompt => prompt.id === 'morning-briefing')?.instructions[0]?.content, 'Keep the briefing concise.');
    await proposeJob(db, 'stale-guidance-chat', { operation: 'feature-guidance', id: guidance.id, name: briefing.name,
      revision: guidance.revision, current: guidance.content, patch: { content: 'Stale content' } });
    const staleGuidance = (await call('/proposals?sessionId=stale-guidance-chat')).body.data[0]!;
    assert.equal((await call(`/proposals/${staleGuidance.id}/confirm`, 'POST', {})).status, 409);
    const updatedGuidance = (await readAgents(db, 'argus')).agents[0]!.operationalPrompts
      .find(prompt => prompt.id === 'morning-briefing')!.instructions[0]!;
    const lease = await acquireMemoryEdit(db, updatedGuidance.id);
    await saveSharedMemoryDraft(db, updatedGuidance.id, lease.token, {
      content: 'Unsaved editorial changes', scopeType: 'feature', scopeValue: 'morning-briefing',
      revision: updatedGuidance.revision, sequence: 1,
    });
    await proposeJob(db, 'protected-guidance-chat', { operation: 'feature-guidance', id: updatedGuidance.id, name: briefing.name,
      revision: updatedGuidance.revision, current: updatedGuidance.content, patch: { content: 'Do not overwrite the draft' } });
    const protectedGuidance = (await call('/proposals?sessionId=protected-guidance-chat')).body.data[0]!;
    assert.equal((await call(`/proposals/${protectedGuidance.id}/confirm`, 'POST', {})).status, 409);
    assert.equal((await readAgents(db, 'argus')).agents[0]!.operationalPrompts
      .find(prompt => prompt.id === 'morning-briefing')!.instructions[0]!.content, updatedGuidance.content);
    assert.equal((await call(`/proposals/${proposals[0]!.id}/confirm`, 'POST', {})).status, 409);
    assert.equal((await call(`/${jobId}`, 'PUT', { definition: config, revision: 0, enabled: true })).status, 422);
    assert.equal((await call(`/${jobId}/pause`, 'POST', {})).status, 200);
    assert.equal((await call(`/${jobId}/run`, 'POST', { preview: false })).status, 422, 'paused jobs do not publish through run-now');
    assert.equal((await call(`/${jobId}/run`, 'POST', { preview: true })).status, 200);
    assert.equal((await call('/runs?jobId=not-a-uuid')).status, 422);
    assert.ok((await call(`/audit?jobId=${jobId}`)).body.data.length >= 3);
    await call('/desktop/claim', 'POST', { deviceId: 'fixture-device', deviceName: 'Fixture PC', folders: [{ id: 'f', name: 'Reports', path: 'C:\\Reports' }] });
    const importConfig = { ...config, name: 'Report import', kind: 'm365-import', outputs: [], deviceId: 'fixture-device', inputFolder: 'C:\\Reports' };
    assert.equal((await call('', 'POST', { definition: { ...importConfig, inputFolder: 'C:\\Not authorised' }, enabled: true })).status, 422);
    const imported = await call('', 'POST', { definition: importConfig, enabled: true });
    assert.equal(imported.status, 200);
    const importId = imported.body.data.id;
    const queued = await call(`/${importId}/run`, 'POST', { preview: false });
    await query("UPDATE managed_job_runs SET status='waiting-file' WHERE id=$1", [queued.body.data.id]);
    const device = await call('/desktop/claim', 'POST', { deviceId: 'fixture-device', deviceName: 'Fixture PC', folders: [{ id: 'f', name: 'Reports', path: 'C:\\Reports' }] });
    assert.equal(device.body.data.managedImport, true);
    const work = device.body.data.work as { lease: string; run: { id: string } };
    const wrongDate = await call(`/desktop/${work.run.id}/result`, 'POST', { deviceId: 'fixture-device', lease: work.lease, filename: 'Daily-Briefing-2000-01-01.md', text: 'must not ingest' });
    assert.equal(wrongDate.status, 422);
    assert.equal((await call(`/runs/${work.run.id}`)).body.data.status, 'failed', 'failed capture is not stranded as a running run without a lease');
    assert.equal((await call(`/desktop/${work.run.id}/result`, 'POST', { deviceId: 'fixture-device', lease: work.lease, waiting: true })).status, 409);
    Object.assign(env, { NODE_ENV: 'development' });
    assert.equal((await call(`/${jobId}/run`, 'POST', { preview: true })).status, 422, 'local servers cannot run live production jobs');
    assert.deepEqual(await executeJobTool(db, { action: 'pause', id: jobId }, 'fixture-chat'), { paused: true },
      'local servers can pause production job configuration without executing the job');
    const routines = (await call('/builtin')).body.data;
    const internal = (await call('/internal')).body.data;
    for (const id of ['managed-job-dispatch', 'watchlist-monitoring', 'publishing-delivery', 'podcast-campaign-delivery', 'desktop-folder-sync',
      'interrupted-work-recovery', 'deal-note-conformance', 'spark-clustering',
      'task-timeline-sync', 'indexing-on-write', 'onedrive-initial-sync', 'source-sync']) {
      assert.ok(internal.some(item => item.id === id), `Missing internal routine ${id}`);
    }
    const description = internal.find(item => item.id === 'desktop-folder-sync')?.description;
    const availability = internal.find(item => item.id === 'bulk-indexing')?.availability;
    assert.ok(typeof description === 'string' && typeof availability === 'string');
    assert.match(description, /scheduled desktop file jobs/i);
    assert.match(availability, /off/i);
    await query("UPDATE knowledge_indexing_settings SET enabled=true WHERE key='bulk_indexing'");
    const jobListing = await executeJobTool(db, { action: 'list' }) as { internalRoutines: Array<{ id: string; availability: string }> };
    assert.match(jobListing.internalRoutines.find(item => item.id === 'bulk-indexing')?.availability ?? '', /enabled/i);
    const connection = routines.find(item => item.id === 'connections');
    assert.ok(connection);
    assert.deepEqual(connection.schedule, { kind: 'interval', minutes: 15 });
    await executeJobTool(db, { action: 'save_builtin', id: 'connections', revision: 0, enabled: false,
      schedule: { kind: 'interval', minutes: 30 }, confirmed: true }, 'builtin-chat');
    assert.equal((await call('/builtin')).body.data.find(item => item.id === 'connections')?.enabled, true,
      'Athena cannot change a routine without confirmation');
    const routineProposals = (await call('/proposals?sessionId=builtin-chat')).body.data;
    assert.equal((await call(`/proposals/${routineProposals[0]!.id}/confirm`, 'POST', {})).status, 200);
    const savedRoutine = (await call('/builtin')).body.data.find(item => item.id === 'connections');
    assert.equal(savedRoutine?.enabled, false);
    assert.deepEqual(savedRoutine?.schedule, { kind: 'interval', minutes: 30 });
    assert.equal(savedRoutine?.revision, 1);
    assert.equal(await authorizeBuiltinRoutineStart(db, 'connections', 0), false);
    assert.equal(await authorizeBuiltinRoutineStart(db, 'connections', 1), false);
    assert.equal(await authorizeBuiltinRoutineStart(db, 'podcast-preparation', 0), true);
    let ran = false;
    assert.equal(await runClaimedJob(db, 'connections', 'old-tick', async () => { ran = true; }, 0), false,
      'a stale scheduler snapshot cannot claim a routine after its settings change');
    assert.equal(await runClaimedJob(db, 'connections', 'paused-tick', async () => { ran = true; }, 1), false,
      'a paused routine cannot be claimed even at its current revision');
    assert.equal(ran, false);
    assert.equal((await call('/builtin/connections', 'PUT', { revision: 0, enabled: true,
      schedule: { kind: 'interval', minutes: 15 } })).status, 409, 'stale editors cannot overwrite newer settings');
    assert.equal((await call('/builtin/connections', 'PUT', { revision: 1, enabled: true,
      schedule: { kind: 'interval', minutes: 1 } })).status, 422, 'unsupported intervals are rejected');
    assert.equal((await call('/builtin/connections', 'PUT', { revision: 1, enabled: true,
      schedule: { kind: 'interval', minutes: 16 } })).status, 422, 'intervals align with the scheduler check');
  } finally {
    Object.assign(env, { NODE_ENV: oldMode });
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await pg.close();
  }
});
