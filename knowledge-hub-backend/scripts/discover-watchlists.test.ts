import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import express from 'express';
import type { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { getDb } from '../src/db/db.js';
import { discoverMonitoringRouter } from '../src/routes/discoverWatchlists.js';
import { discoverRouter } from '../src/routes/discover.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import '../src/agents/index.js';
import { getToolDefinitions, executeToolCall } from '../src/ai/chatTools.js';
import { listWatchlists, saveWatchlist, runWatchlist, watchlistHistory, parseWatchlist, parseWatchAnalysis,
  evidenceGroups, runDueWatchlists, retrieveWatchlistRecords, matchesEntity, analyzeWatchEvidence, watchlistCompanyKnowledge,
  watchlistSearchTargets } from '../src/services/discoverWatchlists.js';
import { loadWatchlistProfiles, refreshWatchlistProfiles } from '../src/services/watchlistProfiles.js';
import { profileSources } from '../src/services/watchlistSearch.js';
import { FoundryClient } from '../src/ai/foundryClient.js';
import { mockFoundry } from './fixtures/mockFoundry.js';
import { saveInterestWeight, parseInterestWeight } from '../src/services/discoverInterests.js';
import { acquireNewWatchlistEdit, acquireWatchlistEdit, applyNewWatchlistDraftProposal, applySharedWatchlistDraftProposal, createWatchlistOnce, createWatchlistWithoutDraft, discardNewWatchlistDraft,
  discardWatchlistDraft, releaseNewWatchlistEdit, releaseWatchlistEdit, saveNewWatchlistDraft, saveWatchlistDraft, watchlistInputFromDraft,
  withWatchlistMutation } from '../src/services/watchlistDrafts.js';
import type { WatchlistInput, WatchFinding, WatchRun, Watchlist } from '../src/types/watchlists.js';
import { publishingAvailabilitySchema } from './discover-availability-fixture.js';

const sourceId = '11111111-1111-4111-8111-111111111111';
const articleId = '22222222-2222-4222-8222-222222222222';
const secondId = '33333333-3333-4333-8333-333333333333';
const thirdId = '44444444-4444-4444-8444-444444444444';
const config = (): WatchlistInput => ({
  name: 'User configured monitoring', description: 'An explicit test purpose',
  question: 'Does the new capability challenge our user-defined proposition?', searchContext: '',
  entities: [{ name: 'Example Product', relationship: 'competitor' }],
  criteria: ['Availability', 'Target buyer'], baseline: { text: 'CONFIDENTIAL baseline proposition', links: ['https://app.example/think?noteId=mine'] },
  sourceIds: [sourceId], projectIds: ['project-a'], cadence: 'weekly', paused: false,
});

test('watchlist draft conversion ignores blank editor rows and validates the remaining relationships', () => {
  const initial = config();
  const draft = { config: { ...initial, entities: [null, { name: ' ' }, ...initial.entities] },
    criteria: ' Availability \n\n Target buyer ', links: ` ${initial.baseline.links[0]}\n` };
  assert.deepEqual(watchlistInputFromDraft(draft), parseWatchlist(initial));
  assert.throws(() => watchlistInputFromDraft({ ...draft, config: { ...initial, entities: [{ name: 'Example', relationship: 'other' }] } }),
    /Invalid entity relationship/);
  assert.throws(() => watchlistInputFromDraft({ ...draft, config: [] }), /Invalid watchlist draft/);
});

test('Athena reads only the current browser watchlist draft in bounded pages', async () => {
  const db = {} as Pool;
  const content = 'x'.repeat(8_001);
  const turn = { watchlistDraft: { content, baseRevision: 3, savedRevision: 4 } };
  const first = await executeToolCall(db, 'read_open_watchlist_draft', '{}', undefined, turn) as {
    content: string; nextOffset: number | null; totalChars: number; source: string;
  };
  assert.equal(first.content.length, 8_000);
  assert.equal(first.totalChars, 8_001);
  assert.equal(first.nextOffset, 8_000);
  assert.match(first.source, /unsaved browser snapshot/);
  const second = await executeToolCall(db, 'read_open_watchlist_draft', '{"offset":8000}', undefined, turn) as typeof first;
  assert.equal(second.content, 'x');
  assert.equal(second.nextOffset, null);
  assert.deepEqual(await executeToolCall(db, 'read_open_watchlist_draft', '{}'), {
    error: 'No readable watchlist draft was supplied by the current browser tab.',
  });
  assert.deepEqual(await executeToolCall(db, 'read_open_watchlist_draft', '{}', undefined, {
    ...turn, strictProjectId: 'project-a',
  }), { error: 'The open watchlist draft is outside the enforced retrieval scope.', code: 'scope_mismatch' });
  assert.deepEqual(await executeToolCall(db, 'read_open_watchlist_draft', '{}', undefined, {
    ...turn, openWatchlistId: sourceId, excludedIds: new Set([sourceId]),
  }), { error: 'The open watchlist draft is unavailable under the current exclusion settings.' });
  await assert.rejects(executeToolCall(db, 'read_open_watchlist_draft', '{"offset":8002}', undefined, turn), /Invalid draft offset/);
});

test('scheduled Watchlists search only gaps in fresh selected-feed evidence; Run now still searches all entities', () => {
  const entities = ['AWS', 'Google Cloud', 'OpenAI'].map(name => ({ name }));
  const start = new Date('2026-11-13T00:00:00Z');
  const end = new Date('2026-11-20T00:00:00Z');
  const articles = [
    { title: 'AWS adds an option', body: 'Announcement', published_at: new Date('2026-11-18T00:00:00Z') },
    { title: 'OpenAI announces a feature', body: 'Old article', published_at: new Date('2026-11-08T00:00:00Z') },
  ];
  assert.deepEqual(watchlistSearchTargets(entities, articles, start, end, true), entities.slice(1));
  assert.deepEqual(watchlistSearchTargets(entities, articles, start, end, false), entities);
  assert.equal(parseWatchlist({ ...config(), cadence: 'daily' }).cadence, 'weekly');
});
const finding = (id = articleId): WatchFinding => ({
  entity: 'Example Product', criterion: 'Availability', kind: 'announced-capability', changed: 'Newly observed product announcement',
  matters: 'Challenges an assumption in the private baseline.', uncertainty: 'An announcement does not establish general availability.',
  response: 'Validate documentation before changing our proposition.', evidenceIds: [id],
});
const enrichedFinding = (): WatchFinding => ({
  ...finding(), headline: 'Managed claims agents announced',
  field: 'Claims processing', microsoftInvolvement: 'Not established in the collected sources',
  projectImpact: 'Specific claims capability intersection; availability unconfirmed.',
  evidenceHighlight: { text: 'The announcement describes managed claims agents.', evidenceIds: [articleId] },
  watchNext: { statement: 'Whether supporting documentation establishes availability.', evidenceIds: [articleId] },
  projectAssessments: [{ projectId: 'project-a', projectName: 'IMAGINE', relevance: 'medium',
    impact: 'Claims agents intersect with the saved claims-processing goal; delivery remains unconfirmed.' }],
});
async function fixture(): Promise<{ pg: PGlite; db: Pool }> {
  const pg = new PGlite();
  await pg.exec(`CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT, description TEXT DEFAULT '', goal TEXT DEFAULT '',
      role TEXT DEFAULT '', ownership TEXT DEFAULT '', lifecycle_state TEXT DEFAULT 'active', start_date DATE, target_end_date DATE,
      importance TEXT DEFAULT 'high', priority TEXT DEFAULT 'high', category TEXT DEFAULT '', project_type TEXT DEFAULT '',
      expected_outputs JSONB DEFAULT '[]', links JSONB DEFAULT '[]', gitlab_paths JSONB DEFAULT '[]',
      github_repos JSONB DEFAULT '[]', tags JSONB DEFAULT '[]', has_ica_document_collection BOOLEAN DEFAULT false,
      ica_document_collection_name TEXT DEFAULT '', ica_document_collection_id TEXT DEFAULT '');
    CREATE TABLE companies(id UUID PRIMARY KEY, name TEXT);
    CREATE TABLE company_projects(company_id UUID, project_id TEXT, role TEXT NOT NULL DEFAULT 'partner');
    CREATE TABLE project_offering_links(project_id TEXT, offering_id TEXT, relation TEXT);
    INSERT INTO projects(id,name,description) VALUES ('project-a','IMAGINE','Claims processing with grounded agents');
    CREATE TABLE discovery_sources(id UUID PRIMARY KEY,title TEXT,last_success_at TIMESTAMPTZ,is_active BOOLEAN,last_error TEXT);
    INSERT INTO discovery_sources VALUES ('${sourceId}','Test source',NOW(),true,NULL);
    CREATE TABLE content_items(id UUID PRIMARY KEY,source TEXT,source_id TEXT,title TEXT,body TEXT,url TEXT,
      published_at TIMESTAMPTZ,indexed_at TIMESTAMPTZ DEFAULT NOW(),metadata JSONB DEFAULT '{}',
      workflow_state TEXT DEFAULT 'to-review',relevance_score REAL,relevance_explanation TEXT,
      summary TEXT DEFAULT '',project_context TEXT,tags TEXT[] DEFAULT '{}');
    CREATE TABLE discover_item_tags(discover_item_id UUID,tag_id UUID);`);
  const migration = await readFile(new URL('../src/db/migrations/083_discover_watchlists.sql', import.meta.url), 'utf8');
  await pg.exec(migration);
  await pg.exec(migration);
  await pg.exec(await readFile(new URL('../src/db/migrations/087_discover_parking.sql', import.meta.url), 'utf8'));
  const profiles = await readFile(new URL('../src/db/migrations/112_watchlist_company_profiles.sql', import.meta.url), 'utf8');
  await pg.exec(profiles);
  await pg.exec(profiles);
  return { pg, db: pg as unknown as Pool };
}

test('shared watchlist drafts require takeover and protect revision-checked saves', async () => {
  const { pg, db: fixtureDb } = await fixture();
  try {
    await pg.exec(await readFile(new URL('../src/db/migrations/177_watchlist_drafts.sql', import.meta.url), 'utf8'));
    const query = async (sql: string, values?: unknown[]) => {
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 0 };
      const result = await pg.query(sql, values);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
    };
    const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
    const initial = await saveWatchlist(fixtureDb, config());
    const edit = await acquireWatchlistEdit(db, initial.id, false);
    const draft = { config: { ...initial.config, question: 'A new monitoring question' },
      criteria: initial.config.criteria.join('\n'), links: initial.config.baseline.links.join('\n') };
    await assert.rejects(saveWatchlistDraft(db, initial.id, edit.token, { config: {}, criteria: '', links: '' }, initial.revision, 1), /invalid watchlist draft/i);
    await saveWatchlistDraft(db, initial.id, edit.token, draft, initial.revision, 1);
    await assert.rejects(withWatchlistMutation(db, initial.id, {}, async () => true), /protected edit or shared draft/i);
    await releaseWatchlistEdit(db, initial.id, edit.token);
    await assert.rejects(acquireWatchlistEdit(db, initial.id, false), /confirm takeover/i);
    const taken = await acquireWatchlistEdit(db, initial.id, true);
    assert.deepEqual(taken.draft, draft);
    await assert.rejects(saveWatchlistDraft(db, initial.id, edit.token, draft, initial.revision, 2), /protection was lost/i);
    const input = { ...draft.config, criteria: draft.criteria.split('\n'), baseline: { ...draft.config.baseline, links: draft.links.split('\n') } };
    await assert.rejects(withWatchlistMutation(db, initial.id, { token: taken.token, sequence: 1, revision: initial.revision,
      input: { ...input, question: 'Not the shared draft' } }, async () => true), /shared draft differs/i);
    await assert.rejects(withWatchlistMutation(db, initial.id, { token: taken.token, sequence: 1, revision: initial.revision,
      input }, async client => saveWatchlist(client, input, initial.id, initial.revision + 1)), /changed elsewhere/i);
    const saved = await withWatchlistMutation(db, initial.id, { token: taken.token, sequence: 1, revision: initial.revision,
      input }, client => saveWatchlist(client, input, initial.id, initial.revision));
    assert.equal(saved.config.question, draft.config.question);
    assert.equal(saved.revision, initial.revision + 1);
    const fresh = await acquireWatchlistEdit(db, initial.id, false);
    assert.equal(fresh.draft, null);
    await saveWatchlistDraft(db, initial.id, fresh.token, draft, saved.revision, 1);
    await assert.rejects(discardWatchlistDraft(db, initial.id, fresh.token, 2), /shared draft changed/i);
    await discardWatchlistDraft(db, initial.id, fresh.token, 1);
    await assert.rejects(saveWatchlistDraft(db, initial.id, fresh.token, draft, saved.revision, 2), /protection was lost/i);
    assert.equal((await acquireWatchlistEdit(db, initial.id, false)).draft, null);
  } finally { await pg.close(); }
});

test('Athena proposes a revision-checked watchlist change without saving it', async () => {
  const { pg, db } = await fixture();
  try {
    await pg.exec(`CREATE TABLE managed_job_proposals(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      session_id UUID NOT NULL,payload JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    const watchlist = await saveWatchlist(db, config());
    const args = JSON.stringify({ watchlistId: watchlist.id, revision: watchlist.revision,
      patch: { question: 'A new monitoring question', baseline: { text: 'Updated position' } } });
    const sessionId = '55555555-5555-4555-8555-555555555555';
    const proposal = await executeToolCall(db, 'propose_watchlist_update', args, undefined, { sessionId }) as {
      confirmationRequired: boolean; proposal: { payload: { config: WatchlistInput } };
    };
    assert.equal(proposal.confirmationRequired, true);
    assert.equal(proposal.proposal.payload.config.question, 'A new monitoring question');
    assert.deepEqual(proposal.proposal.payload.config.baseline.links, watchlist.config.baseline.links);
    assert.equal((await listWatchlists(db))[0]?.config.question, watchlist.config.question);
    const excluded = await executeToolCall(db, 'propose_watchlist_update', args, undefined, {
      sessionId, excludedIds: new Set([watchlist.id]),
    }) as { code: string };
    assert.equal(excluded.code, 'excluded');
    const stale = await executeToolCall(db, 'propose_watchlist_update',
      JSON.stringify({ watchlistId: watchlist.id, revision: 99, patch: { name: 'Stale' } }), undefined, { sessionId }) as { code: string };
    assert.equal(stale.code, 'WATCHLIST_REVISION_CONFLICT');
  } finally { await pg.close(); }
});

test('Athena reads and proposes shared draft changes without overwriting active or changed edits', async () => {
  const { pg, db: fixtureDb } = await fixture();
  try {
    await pg.exec(await readFile(new URL('../src/db/migrations/177_watchlist_drafts.sql', import.meta.url), 'utf8'));
    await pg.exec(`CREATE TABLE managed_job_proposals(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      session_id UUID NOT NULL,payload JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    const query = async (sql: string, values?: unknown[]) => {
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 0 };
      const result = await pg.query(sql, values);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
    };
    const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
    const watchlist = await saveWatchlist(fixtureDb, config());
    const edit = await acquireWatchlistEdit(db, watchlist.id, false);
    const draft = { config: watchlist.config, criteria: `${'a'.repeat(8_100)}\nTarget buyer`, links: watchlist.config.baseline.links.join('\n') };
    await saveWatchlistDraft(db, watchlist.id, edit.token, draft, watchlist.revision, 1);
    const args = { watchlistId: watchlist.id };
    const first = await executeToolCall(db, 'read_shared_watchlist_draft', JSON.stringify(args)) as {
      content: string; nextOffset: number; version: string; sequence: number; revision: number;
    };
    assert.equal(first.content.length, 8_000);
    const second = await executeToolCall(db, 'read_shared_watchlist_draft',
      JSON.stringify({ ...args, offset: first.nextOffset, version: first.version })) as { content: string; nextOffset: null };
    assert.deepEqual(JSON.parse(first.content + second.content), draft);
    assert.equal(second.nextOffset, null);
    const proposalArgs = { ...args, revision: first.revision, sequence: first.sequence, version: first.version, patch: { question: 'Revised question' } };
    const turn = { sessionId: '55555555-5555-4555-8555-555555555555' };
    assert.equal((await executeToolCall(db, 'propose_shared_watchlist_draft_update', JSON.stringify(proposalArgs), undefined, turn) as { code: string }).code, 'WATCHLIST_EDIT_ACTIVE');
    assert.equal((await executeToolCall(db, 'read_shared_watchlist_draft', JSON.stringify(args), undefined, { excludedIds: new Set([watchlist.id]) }) as { code: string }).code, 'excluded');
    assert.equal((await executeToolCall(db, 'read_shared_watchlist_draft', JSON.stringify(args), undefined, { strictProjectId: 'project-a' }) as { code: string }).code, 'scope_mismatch');
    assert.match((await executeToolCall(db, 'propose_shared_watchlist_draft_update', JSON.stringify(proposalArgs), undefined, { ...turn, readOnly: true }) as { error: string }).error, /read-only/);
    await releaseWatchlistEdit(db, watchlist.id, edit.token);
    const proposal = await executeToolCall(db, 'propose_shared_watchlist_draft_update', JSON.stringify(proposalArgs), undefined, turn) as {
      confirmationRequired: boolean; proposal: { payload: { current: unknown; draft: unknown } };
    };
    assert.equal(proposal.confirmationRequired, true);
    const payload = proposal.proposal.payload;
    const updated = await applySharedWatchlistDraftProposal(db, watchlist.id, first.revision, first.sequence, first.version, payload.current, payload.draft);
    assert.equal((updated.draft as typeof draft).config.question, 'Revised question');
    assert.equal((updated.draft as typeof draft).criteria, draft.criteria);
    assert.equal((await listWatchlists(fixtureDb))[0]?.config.question, watchlist.config.question);
    await assert.rejects(applySharedWatchlistDraftProposal(db, watchlist.id, first.revision, first.sequence, first.version, payload.current, payload.draft), /changed/i);
    assert.equal((await executeToolCall(db, 'read_shared_watchlist_draft',
      JSON.stringify({ ...args, offset: first.nextOffset, version: first.version })) as { code: string }).code, 'WATCHLIST_DRAFT_CONFLICT');
    await assert.rejects(executeToolCall(db, 'propose_shared_watchlist_draft_update',
      JSON.stringify({ ...proposalArgs, sequence: updated.sequence, version: updated.version, patch: { paused: 'yes' } }), undefined, turn), /invalid watchlist draft/i);
    const taken = await acquireWatchlistEdit(db, watchlist.id, true);
    await releaseWatchlistEdit(db, watchlist.id, taken.token);
    await assert.rejects(applySharedWatchlistDraftProposal(db, watchlist.id, updated.revision, updated.sequence, updated.version, updated.draft, updated.draft), /taken over/i);
    const afterTakeover = await executeToolCall(db, 'read_shared_watchlist_draft', JSON.stringify(args)) as typeof first;
    await saveWatchlist(fixtureDb, { ...config(), question: 'Saved elsewhere' }, watchlist.id, watchlist.revision);
    assert.equal((await executeToolCall(db, 'propose_shared_watchlist_draft_update',
      JSON.stringify({ ...proposalArgs, sequence: afterTakeover.sequence, version: afterTakeover.version }), undefined, turn) as { code: string }).code, 'WATCHLIST_DRAFT_CONFLICT');
    await assert.rejects(applySharedWatchlistDraftProposal(db, watchlist.id, afterTakeover.revision, afterTakeover.sequence, afterTakeover.version, updated.draft, updated.draft), /changed/i);
  } finally { await pg.close(); }
});

test('active watchlist draft proposals require the matching editor and reject stale snapshots', async () => {
  const { pg, db: fixtureDb } = await fixture();
  try {
    await pg.exec(await readFile(new URL('../src/db/migrations/177_watchlist_drafts.sql', import.meta.url), 'utf8'));
    await pg.exec(await readFile(new URL('../src/db/migrations/178_new_watchlist_drafts.sql', import.meta.url), 'utf8'));
    await pg.exec(`CREATE TABLE managed_job_proposals(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      session_id UUID NOT NULL,payload JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    const query = async (sql: string, values?: unknown[]) => {
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 0 };
      const result = await pg.query(sql, values);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
    };
    const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
    const watchlist = await saveWatchlist(fixtureDb, config());
    const draft = { config: watchlist.config, criteria: 'Availability', links: '' };
    const edit = await acquireWatchlistEdit(db, watchlist.id, false);
    await saveWatchlistDraft(db, watchlist.id, edit.token, draft, watchlist.revision, 1);
    const turn = { sessionId: '55555555-5555-4555-8555-555555555555', openWatchlistId: watchlist.id,
      watchlistDraft: { content: JSON.stringify(draft), baseRevision: watchlist.revision, savedRevision: watchlist.revision } };
    const read = await executeToolCall(db, 'read_shared_watchlist_draft', JSON.stringify({ watchlistId: watchlist.id })) as {
      version: string; sequence: number;
    };
    const args = { watchlistId: watchlist.id, revision: watchlist.revision, ...read, patch: { question: 'Updated question' } };
    assert.equal((await executeToolCall(db, 'propose_shared_watchlist_draft_update', JSON.stringify(args), undefined, {
      ...turn, watchlistDraft: { ...turn.watchlistDraft, content: JSON.stringify({ ...draft, criteria: 'Unsynchronised' }) },
    }) as { code: string }).code, 'WATCHLIST_DRAFT_CONFLICT');
    const proposal = await executeToolCall(db, 'propose_shared_watchlist_draft_update', JSON.stringify(args), undefined, turn) as {
      proposal: { payload: { current: unknown; draft: unknown } };
    };
    const payload = proposal.proposal.payload;
    await assert.rejects(applySharedWatchlistDraftProposal(db, watchlist.id, watchlist.revision, read.sequence, read.version, payload.current, payload.draft), /active/i);
    await assert.rejects(applySharedWatchlistDraftProposal(db, watchlist.id, watchlist.revision, read.sequence, read.version, payload.current, payload.draft, secondId), /active/i);
    const changed = await applySharedWatchlistDraftProposal(db, watchlist.id, watchlist.revision, read.sequence, read.version, payload.current, payload.draft, edit.token);
    assert.equal((changed.draft as typeof draft).config.question, 'Updated question');
    assert.equal((changed.draft as typeof draft).criteria, draft.criteria);
    await assert.rejects(applySharedWatchlistDraftProposal(db, watchlist.id, watchlist.revision, read.sequence, read.version, payload.current, payload.draft, edit.token), /changed/i);

    const newEdit = await acquireNewWatchlistEdit(db, 'owner', thirdId, false);
    await saveNewWatchlistDraft(db, 'owner', newEdit.token, thirdId, draft, 1);
    const newTurn = { userId: 'owner', sessionId: turn.sessionId,
      watchlistDraft: { content: JSON.stringify(draft), baseRevision: 0, savedRevision: 0 } };
    const newRead = await executeToolCall(db, 'read_shared_watchlist_draft', '{}', undefined, newTurn) as { sequence: number; version: string };
    const newProposal = await executeToolCall(db, 'propose_shared_watchlist_draft_update',
      JSON.stringify({ sequence: newRead.sequence, version: newRead.version, patch: { description: 'Updated description' } }), undefined, newTurn) as {
        proposal: { payload: { current: unknown; draft: unknown } };
      };
    const newPayload = newProposal.proposal.payload;
    await assert.rejects(applyNewWatchlistDraftProposal(db, 'owner', newRead.sequence, newRead.version, newPayload.current, newPayload.draft, secondId), /active/i);
    const newChanged = await applyNewWatchlistDraftProposal(db, 'owner', newRead.sequence, newRead.version, newPayload.current, newPayload.draft, newEdit.token);
    assert.equal((newChanged.draft as typeof draft).config.description, 'Updated description');
    assert.equal((await listWatchlists(fixtureDb)).length, 1);
  } finally { await pg.close(); }
});

test('retrying a new watchlist save cannot create a duplicate or replace a different draft', async () => {
  const { pg } = await fixture();
  try {
    await pg.exec(await readFile(new URL('../src/db/migrations/177_watchlist_drafts.sql', import.meta.url), 'utf8'));
    const query = async (sql: string, values?: unknown[]) => {
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 0 };
      const result = await pg.query(sql, values);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
    };
    const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
    const first = await createWatchlistOnce(db, secondId, config());
    const retry = await createWatchlistOnce(db, secondId, config());
    assert.equal(first.id, retry.id);
    await assert.rejects(createWatchlistOnce(db, secondId, { ...config(), name: 'Different draft' }), /earlier request created watchlist/i);
    assert.equal((await listWatchlists(db)).length, 1);
    await saveWatchlist(db, { ...config(), question: 'Changed after creation' }, first.id, first.revision);
    await assert.rejects(createWatchlistOnce(db, secondId, config()), /has since changed/i);
  } finally { await pg.close(); }
});

test('new watchlist shared drafts survive takeover and guard idempotent creation', async () => {
  const { pg } = await fixture();
  try {
    await pg.exec(await readFile(new URL('../src/db/migrations/177_watchlist_drafts.sql', import.meta.url), 'utf8'));
    await pg.exec(await readFile(new URL('../src/db/migrations/178_new_watchlist_drafts.sql', import.meta.url), 'utf8'));
    const query = async (sql: string, values?: unknown[]) => {
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 0 };
      const result = await pg.query(sql, values);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
    };
    const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
    const draft = { config: config(), criteria: config().criteria.join('\n'), links: config().baseline.links.join('\n') };
    const first = await acquireNewWatchlistEdit(db, 'owner', secondId, false);
    await saveNewWatchlistDraft(db, 'owner', first.token, secondId, draft, 1);
    await assert.rejects(createWatchlistWithoutDraft(db, 'owner', config()), /protected new watchlist draft/i);
    await assert.rejects(createWatchlistOnce(db, thirdId, config(), undefined, 'owner'), /protected new watchlist draft/i);
    await assert.rejects(acquireNewWatchlistEdit(db, 'owner', thirdId, false), /takeover/i);
    const next = await acquireNewWatchlistEdit(db, 'owner', thirdId, true);
    assert.deepEqual(next.draft, draft);
    assert.equal(next.creationToken, secondId);
    await assert.rejects(saveNewWatchlistDraft(db, 'owner', first.token, secondId, draft, 2), /protection was lost/i);
    await assert.rejects(createWatchlistOnce(db, secondId, config(),
      { owner: 'owner', token: next.token, sequence: 2 }), /draft changed/i);
    await assert.rejects(createWatchlistOnce(db, secondId, { ...config(), question: 'Different' },
      { owner: 'owner', token: next.token, sequence: 1 }), /draft changed/i);
    await saveNewWatchlistDraft(db, 'owner', next.token, thirdId, draft, 2);
    await assert.rejects(discardNewWatchlistDraft(db, 'owner', next.token, 1), /draft changed/i);
    const created = await createWatchlistOnce(db, thirdId, config(), { owner: 'owner', token: next.token, sequence: 2 });
    const retry = await createWatchlistOnce(db, thirdId, config(), { owner: 'owner', token: next.token, sequence: 2 });
    assert.equal(created.id, retry.id);
    assert.equal((await listWatchlists(db)).length, 1);
    const retriedEdit = await acquireNewWatchlistEdit(db, 'owner', thirdId, false);
    await saveNewWatchlistDraft(db, 'owner', retriedEdit.token, thirdId, draft, 1);
    const takenOver = await acquireNewWatchlistEdit(db, 'owner', thirdId, true);
    await createWatchlistOnce(db, thirdId, config(), { owner: 'owner', token: retriedEdit.token, sequence: 1 });
    await assert.rejects(acquireNewWatchlistEdit(db, 'owner', secondId, false), /takeover/i);
    await saveNewWatchlistDraft(db, 'owner', takenOver.token, thirdId, { ...draft, criteria: 'Different criterion' }, 2);
    await createWatchlistOnce(db, thirdId, config(), { owner: 'owner', token: takenOver.token, sequence: 2 });
    await assert.rejects(acquireNewWatchlistEdit(db, 'owner', secondId, false), /takeover/i);
    await saveNewWatchlistDraft(db, 'owner', takenOver.token, thirdId, draft, 3);
    await createWatchlistOnce(db, thirdId, config(), { owner: 'owner', token: takenOver.token, sequence: 3 });
    const newEdit = await acquireNewWatchlistEdit(db, 'owner', secondId, false);
    assert.equal(newEdit.draft, null);
    await saveNewWatchlistDraft(db, 'owner', newEdit.token, secondId, draft, 1);
    await releaseNewWatchlistEdit(db, 'owner', newEdit.token);
    await assert.rejects(discardNewWatchlistDraft(db, 'owner', newEdit.token, 1), /draft changed/i);
    const restored = await acquireNewWatchlistEdit(db, 'owner', secondId, true);
    await discardNewWatchlistDraft(db, 'owner', restored.token, 1);
  } finally { await pg.close(); }
});

test('Athena can propose changes to an inactive new watchlist draft without creating it', async () => {
  const { pg } = await fixture();
  try {
    await pg.exec(await readFile(new URL('../src/db/migrations/178_new_watchlist_drafts.sql', import.meta.url), 'utf8'));
    await pg.exec(`CREATE TABLE managed_job_proposals(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      session_id UUID NOT NULL,payload JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    const query = async (sql: string, values?: unknown[]) => {
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 0 };
      const result = await pg.query(sql, values);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
    };
    const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
    const edit = await acquireNewWatchlistEdit(db, 'owner', secondId, false);
    const draft = { config: config(), criteria: config().criteria.join('\n'), links: config().baseline.links.join('\n') };
    await saveNewWatchlistDraft(db, 'owner', edit.token, secondId, draft, 1);
    const turn = { userId: 'owner', sessionId: '55555555-5555-4555-8555-555555555555' };
    const read = await executeToolCall(db, 'read_shared_watchlist_draft', '{}', undefined, turn) as {
      newWatchlist: boolean; sequence: number; version: string;
    };
    assert.equal(read.newWatchlist, true);
    const args = { sequence: read.sequence, version: read.version, patch: { question: 'A new question' } };
    assert.equal((await executeToolCall(db, 'propose_shared_watchlist_draft_update', JSON.stringify(args), undefined, turn) as { code: string }).code, 'WATCHLIST_EDIT_ACTIVE');
    await releaseNewWatchlistEdit(db, 'owner', edit.token);
    const proposed = await executeToolCall(db, 'propose_shared_watchlist_draft_update', JSON.stringify(args), undefined, turn) as {
      proposal: { payload: { operation: string; current: unknown; draft: unknown } };
    };
    assert.equal(proposed.proposal.payload.operation, 'new-watchlist-draft-update');
    const changed = await applyNewWatchlistDraftProposal(db, 'owner', read.sequence, read.version, proposed.proposal.payload.current, proposed.proposal.payload.draft);
    assert.equal((changed.draft as typeof draft).config.question, 'A new question');
    assert.equal((changed.draft as typeof draft).criteria, draft.criteria);
    assert.equal((await listWatchlists(db)).length, 0);
    await assert.rejects(applyNewWatchlistDraftProposal(db, 'owner', read.sequence, read.version, proposed.proposal.payload.current, proposed.proposal.payload.draft), /changed/i);
    assert.deepEqual(await executeToolCall(db, 'read_shared_watchlist_draft', '{}', undefined, { userId: 'another-owner' }),
      { found: false, message: 'No shared draft is available. Another browser may have unsynchronised local edits.' });
  } finally { await pg.close(); }
});
async function article(pg: PGlite, id = articleId, title = 'Example Product announces managed agents', body = 'Example Product announced a capability. Availability is not documented.'): Promise<void> {
  await pg.query(`INSERT INTO content_items(id,source,source_id,title,body,url,published_at,relevance_score,relevance_explanation,metadata)
    VALUES($1::uuid,'discovered-article',$1::text,$2,$3,$4,date_trunc('hour',NOW())-INTERVAL '1 hour',0.8,'Useful evidence',$5)`, [
    id, title, body, `https://news.example/${id}`, JSON.stringify({ sourceId, sourceTitle: 'Test source' }),
  ]);
}

test('weekly feed enrollment retains selections and baselines without rewriting past runs', async () => {
  const { pg, db } = await fixture();
  try {
    await pg.exec(`ALTER TABLE discovery_sources ALTER COLUMN id SET DEFAULT gen_random_uuid();
      ALTER TABLE discovery_sources ALTER COLUMN is_active SET DEFAULT true;
      ALTER TABLE discovery_sources ADD COLUMN feed_url TEXT UNIQUE;
      ALTER TABLE discovery_sources ADD COLUMN group_name TEXT DEFAULT 'Other';`);
    const w = await saveWatchlist(db, { ...config(), entities: [{ name: 'Google Cloud', relationship: 'competitor' }] });
    await pg.query(`UPDATE discover_watchlists SET config=jsonb_set(config,'{cadence}','"daily"'),next_run_at=NOW() WHERE id=$1`, [w.id]);
    await pg.query(`INSERT INTO discover_watchlist_runs(watchlist_id,baseline_version,config,window_start,started_at,status)
      SELECT id,baseline_version,config,NOW()-INTERVAL '8 days',NOW()-INTERVAL '1 day','no_meaningful_change'
      FROM discover_watchlists WHERE id=$1`, [w.id]);
    const weekly = await readFile(new URL('../src/db/migrations/164_watchlists_weekly.sql', import.meta.url), 'utf8');
    const feeds = await readFile(new URL('../src/db/migrations/165_watchlist_feed_coverage.sql', import.meta.url), 'utf8');
    await pg.exec(weekly);
    await pg.exec(feeds);
    const after = await pg.query<{ config: WatchlistInput; revision: number; baseline_version: number; delayed: boolean }>(
      `SELECT *,next_run_at>NOW()+INTERVAL '5 days' AS delayed FROM discover_watchlists WHERE id=$1`, [w.id]);
    const saved = after.rows[0]!;
    assert.equal(saved.config.cadence, 'weekly');
    assert.equal(saved.delayed, true);
    assert.ok(saved.config.sourceIds.includes(sourceId));
    assert.equal(saved.config.sourceIds.length, 6);
    assert.equal(saved.baseline_version, w.baselineVersion);
    assert.deepEqual(saved.config.baseline, w.config.baseline);
    const history = await pg.query<{ config: WatchlistInput }>('SELECT config FROM discover_watchlist_runs WHERE watchlist_id=$1', [w.id]);
    assert.equal(history.rows[0]!.config.cadence, 'daily');
    assert.deepEqual(history.rows[0]!.config.sourceIds, [sourceId]);
    await pg.exec(weekly);
    await pg.exec(feeds);
    const repeated = await pg.query<{ revision: number }>('SELECT revision FROM discover_watchlists WHERE id=$1', [w.id]);
    assert.equal(repeated.rows[0]!.revision, saved.revision);
  } finally { await pg.close(); }
});

test('watchlist inputs require explicit user choices and strict bounded typed analysis', () => {
  assert.deepEqual(parseWatchlist(config()), config());
  assert.equal(parseWatchlist({ ...config(), baseline: { text: '', links: [] }, sourceIds: [] }).baseline.text, '');
  for (const patch of [{ entities: [] }, { criteria: [] },
    { cadence: 'hourly' }, { paused: 'false' }, { entities: [{ name: 'a', relationship: 'invented' }] },
    { baseline: { text: 'Private', links: ['javascript:alert(1)'] } }]) {
    assert.throws(() => parseWatchlist({ ...config(), ...patch }));
  }
  assert.equal(matchesEntity('Example Product announces', 'Example Product'), true);
  assert.equal(matchesEntity('SuperExample Productive', 'Example Product'), false);
  const evidence = evidenceGroups([{ id: articleId, title: 'Example Product announces agents', body: 'Public statement', url: 'https://example.com/news',
    published_at: new Date(), metadata: {} }], config());
  assert.equal(parseWatchAnalysis(JSON.stringify({ summary: 'Evidence backed', findings: [finding()] }), config(), evidence).findings.length, 1);
  for (const kind of ['positioning', 'announced-capability', 'documented-availability', 'customer-outcome']) {
    assert.equal(parseWatchAnalysis(JSON.stringify({ summary: 'Evidence backed', findings: [{ ...finding(), kind }] }), config(), evidence).findings[0]?.kind, kind);
  }
  for (const patch of [{ evidenceIds: [secondId] }, { evidenceIds: [] }, { entity: 'Invented' },
    { criterion: 'Invented' }, { kind: 'generally-available' }, { uncertainty: '' }]) {
    assert.throws(() => parseWatchAnalysis(JSON.stringify({ summary: 'Unsupported', findings: [{ ...finding(), ...patch }] }), config(), evidence));
  }
  for (const value of [-1, 2.1, NaN, Infinity, '2']) assert.throws(() => parseInterestWeight({ kind: 'topic', term: 'AI', weight: value }));
});

test('company background accepts undated source excerpts without inventing publication dates', () => {
  const result = profileSources({ results: [
    { title: 'Company products', url: 'https://example.com/products', content: 'Product reference.' },
    { title: 'Unsafe link', url: 'javascript:alert(1)', content: 'Not a usable source.' },
    { title: 'Empty source', url: 'https://example.com/empty', content: '' },
  ] }, '2026-10-26T12:00:00Z');
  assert.equal(result.length, 1);
  assert.equal(result[0]?.publishedAt, null);
  assert.equal(result[0]?.retrievedAt, '2026-10-26T12:00:00Z');
});

test('background refresh retains previous sources through sparse results, failures and changed configuration', async () => {
  const { pg, db } = await fixture();
  try {
    const w = await saveWatchlist(db, config());
    const source = { id: 'first', title: 'Background', url: 'https://example.com/about', excerpt: 'Company capabilities.',
      publishedAt: null, retrievedAt: '2026-10-26T12:00:00Z' };
    await refreshWatchlistProfiles(db, w.id, w.config, false, async () => [source]);
    let repeatedResearch = 0;
    await refreshWatchlistProfiles(db, w.id, w.config, false, async () => { repeatedResearch++; return [source]; });
    assert.equal(repeatedResearch, 0, 'Scheduled checks reuse established background');
    await refreshWatchlistProfiles(db, w.id, w.config, true, async () => [{ ...source, id: 'second', url: 'https://example.com/products' }]);
    assert.equal((await loadWatchlistProfiles(db, w.id)).get('Example Product')?.sources.length, 2);
    await refreshWatchlistProfiles(db, w.id, w.config, true, async () => { throw new Error('PRIVATE transport details'); });
    const retained = (await loadWatchlistProfiles(db, w.id)).get('Example Product');
    assert.equal(retained?.sources.length, 2);
    assert.ok(retained?.researchedAt);
    assert.match(retained?.error ?? '', /Existing knowledge is retained/);
    assert.doesNotMatch(retained?.error ?? '', /PRIVATE/);
    await saveWatchlist(db, { ...config(), searchContext: 'Changed scope' }, w.id, w.revision);
    await refreshWatchlistProfiles(db, w.id, w.config, true, async () => [{ ...source, id: 'stale-result' }]);
    assert.equal((await loadWatchlistProfiles(db, w.id)).get('Example Product')?.sources.length, 2);
  } finally { await pg.close(); }
});

test('company knowledge retrieves earlier findings beyond the latest history page after quiet and failed checks', async () => {
  const { pg, db } = await fixture();
  try {
    const w = await saveWatchlist(db, config());
    await pg.query(`INSERT INTO discover_watchlist_runs(id,watchlist_id,baseline_version,config,window_start,started_at,status,evidence)
      VALUES($1,$2,1,$3,NOW()-INTERVAL '120 days',NOW()-INTERVAL '110 days','changes',$4)`,
    [secondId, w.id, JSON.stringify(w.config), JSON.stringify([{
      id: articleId, title: 'Original source', url: 'https://example.com/announcement', publishedAt: '2026-07-01T00:00:00Z',
      excerpt: 'Original evidence', eventKey: 'event', syndicatedIds: [], entities: ['Example Product'],
    }])]);
    await pg.query('INSERT INTO discover_watchlist_findings(run_id,finding) VALUES($1,$2)', [secondId, JSON.stringify(finding())]);
    await pg.query(`INSERT INTO discover_watchlist_runs(watchlist_id,baseline_version,config,window_start,started_at,status)
      SELECT $1,1,$2,NOW()-INTERVAL '120 days',NOW()-n*INTERVAL '1 day',
        CASE WHEN n=1 THEN 'failed' ELSE 'no_meaningful_change' END FROM generate_series(1,105) n`, [w.id, JSON.stringify(w.config)]);
    assert.equal((await watchlistHistory(db, w.id)).some(run => run.id === secondId), false);
    const knowledge = await watchlistCompanyKnowledge(db, w.id);
    assert.equal(knowledge[0]?.findingCount, 1);
    assert.equal(knowledge[0]?.latestFindingRun?.id, secondId);
    assert.equal(knowledge[0]?.latestFindingRun?.evidence[0]?.url, 'https://example.com/announcement');
  } finally { await pg.close(); }
});

test('focused findings require structured fields and validate grounded project identities and relationships', () => {
  const evidence = evidenceGroups([{ id: articleId, title: 'Example Product announces agents', body: 'Public statement',
    url: 'https://example.com/news', published_at: new Date(), metadata: {} }], config());
  const projects = [{ id: 'project-a', name: 'IMAGINE', information: 'Claims agents', sources: [] }];
  const focused = { ...finding(), field: 'Claims processing', microsoftInvolvement: 'Not established in the collected sources',
    projectImpact: 'Potential overlap with IMAGINE', projectAssessments: [{ projectId: 'project-a', projectName: 'Invented name',
      relationship: 'possible-relevance', impact: 'Potential overlap in claims processing; deployment details not established.' }] };
  const parse = (value: unknown) => parseWatchAnalysis(JSON.stringify({ summary: 'Supported assessment', findings: [value] }), config(), evidence, true, projects);
  assert.equal(parse(focused).findings[0]?.projectAssessments?.[0]?.projectName, 'IMAGINE', 'Canonical saved name wins');
  assert.throws(() => parse(finding()), /workstream assessments/);
  assert.throws(() => parse({ ...focused, field: '' }), /activity field/);
  assert.throws(() => parse({ ...focused, projectAssessments: [{ ...focused.projectAssessments[0], projectId: 'invented' }] }), /Unsupported/);
  assert.throws(() => parse({ ...focused, projectAssessments: [{ ...focused.projectAssessments[0], relationship: 'high-risk' }] }), /Unsupported/);
  assert.throws(() => parse({ ...focused, projectAssessments: [...focused.projectAssessments, ...focused.projectAssessments] }), /duplicate/);
  assert.equal(parse({ ...focused, projectAssessments: [] }).findings[0]?.projectAssessments?.length, 0);
  assert.equal(parseWatchAnalysis(JSON.stringify({ summary: 'Legacy', findings: [finding()] }), config(), evidence).findings[0]?.projectAssessments, undefined);
});

test('intelligence fields preserve five impact meanings and require bounded finding-specific citations', () => {
  const evidence = evidenceGroups([{ id: articleId, title: 'Example Product announces agents', body: 'Public statement',
    url: 'https://example.com/news', published_at: new Date(), metadata: {} }], config());
  evidence.push({ ...evidence[0]!, id: secondId });
  const projects = [{ id: 'project-a', name: 'IMAGINE', information: 'Claims agents', sources: [] }];
  const parse = (value: unknown, enriched = true) => parseWatchAnalysis(JSON.stringify({ summary: 'Claims capability announced; availability is unconfirmed.', findings: [value] }),
    config(), evidence, true, projects, enriched).findings[0]!;
  for (const relevance of ['high', 'medium', 'low', 'no-material-impact', 'insufficient-evidence']) {
    const f = enrichedFinding();
    const result = parse({ ...f, projectAssessments: [{ ...f.projectAssessments![0], projectName: 'Spoofed', relevance }] });
    assert.equal(result.projectAssessments?.[0]?.relevance, relevance);
    assert.equal(result.projectAssessments?.[0]?.projectName, 'IMAGINE');
    assert.equal(result.projectAssessments?.[0]?.relationship, undefined, 'Do not invent overlap certainty for a relevance assessment');
    assert.deepEqual(result.evidenceHighlight, f.evidenceHighlight);
    assert.deepEqual(result.watchNext, f.watchNext);
  }
  for (const patch of [
    { headline: '' }, { headline: 'x'.repeat(161) }, { evidenceHighlight: undefined },
    { evidenceHighlight: { text: 'Unsupported source', evidenceIds: [secondId] } },
    { evidenceHighlight: { text: 'x'.repeat(501), evidenceIds: [articleId] } },
    { watchNext: { statement: 'Unsupported watch', evidenceIds: [] } },
    { watchNext: { statement: 'Unsupported watch', evidenceIds: [secondId] } },
    { projectAssessments: [{ projectId: 'project-a', relevance: 'very-high', impact: 'Invalid enum' }] },
    { projectAssessments: [] },
  ]) assert.throws(() => parse({ ...enrichedFinding(), ...patch }));
  assert.equal(parse({ ...enrichedFinding(), watchNext: undefined }).watchNext, undefined);
  assert.throws(() => parse({ ...enrichedFinding(), projectAssessments: [{ projectId: 'project-a', impact: 'No state' }] }, false));
  assert.equal(parseWatchAnalysis(JSON.stringify({ summary: 'No meaningful change.', findings: [] }), config(), evidence, true, projects, true).findings.length, 0);
  const moreProjects = [...projects, { ...projects[0]!, id: 'project-b', name: 'Other project' }];
  assert.equal(parseWatchAnalysis(JSON.stringify({ summary: 'Grounded synthesis', findings: [enrichedFinding(), {
    ...enrichedFinding(), projectAssessments: [{ projectId: 'project-b', projectName: 'Other project', relevance: 'no-material-impact',
      impact: 'Different documented goals and workflow, with no material intersection identified.' }],
  }] }), config(), evidence, true, moreProjects, true).findings.length, 2, 'Assess projects once across the report, not on every finding');
});

test('the existing single analysis call generates concise grounded intelligence without a new pipeline or budget increase', async t => {
  // The analysis criteria are feature guidance seeded by migration 220, read at run time.
  const seed = await readFile(new URL('../src/db/migrations/220_publishing_creative_prompt_guidance.sql', import.meta.url), 'utf8');
  const guidance = new Map([...seed.matchAll(/\$prompt\$([\s\S]*?)\$prompt\$, 'feature', '([^']+)', 'active'/g)].map(m => [m[2]!, m[1]!]));
  t.mock.method(getDb(), 'query', async (sql: string, values?: string[]) => {
    const content = sql.includes('FROM athena_memories') ? guidance.get(values?.[0] ?? '') : undefined;
    return { rows: content ? [{ content }] : [] };
  });
  const evidence = evidenceGroups([{ id: articleId, title: 'Example Product announces agents', body: 'Public statement',
    url: 'https://example.com/news', published_at: new Date(), metadata: {} }], config());
  const projects = [{ id: 'project-a', name: 'IMAGINE', information: 'Private claims context', sources: [] }];
  const chat = mockFoundry(mock, 'chat', async (model, messages, budget) => {
    assert.equal(model, 'standard');
    assert.equal(budget, 7000);
    assert.match(messages[0]!.content, /Observation in this review is NOT proof of publication\/event recency/);
    assert.match(messages[0]!.content, /never predictions/);
    assert.match(messages[0]!.content, /Never use low or no-material-impact for missing information/);
    assert.match(messages[1]!.content, /Private claims context/);
    return JSON.stringify({ summary: 'Claims agents announced; availability remains unconfirmed.', findings: [enrichedFinding()] });
  });
  try {
    const result = await analyzeWatchEvidence(config(), evidence, [], projects);
    assert.equal(result.findings[0]?.headline, enrichedFinding().headline);
    assert.equal(chat.mock.callCount(), 1);
  } finally { chat.mock.restore(); }
});

test('an omitted project assessment gets one validated correction, never fabricated defaults or unlimited retries', async t => {
  t.mock.method(getDb(), 'query', async () => ({ rows: [] }));
  const evidence = evidenceGroups([{ id: articleId, title: 'Example Product announces agents', body: 'Public statement',
    url: 'https://example.com/news', published_at: new Date(), metadata: {} }], config());
  const projects = [
    { id: 'project-a', name: 'IMAGINE', information: 'Private claims context', sources: [] },
    { id: 'project-b', name: 'Other work', information: 'Limited context', sources: [] },
  ];
  const incomplete = JSON.stringify({ summary: 'Supported development.', findings: [enrichedFinding()] });
  const correctedFinding = { ...enrichedFinding(), projectAssessments: [...enrichedFinding().projectAssessments!, {
    projectId: 'project-b', projectName: 'Other work', relevance: 'insufficient-evidence',
    impact: 'The supplied context does not establish the goals needed for a material impact assessment.',
  }] };
  for (const correction of [
    JSON.stringify({ summary: 'Supported development.', findings: [correctedFinding] }),
    incomplete,
    JSON.stringify({ summary: 'Unsupported.', findings: [{ ...correctedFinding, evidenceIds: ['invented'] }] }),
    JSON.stringify({ summary: 'Unsupported.', findings: [] }),
  ]) {
    let calls = 0;
    const chat = mockFoundry(mock, 'chat', async (_model, messages) => {
      calls++;
      if (calls === 1) return incomplete;
      assert.match(messages[messages.length - 1]!.content, /project-b/);
      assert.match(messages[messages.length - 1]!.content, /Do not invent/);
      return correction;
    });
    try {
      if (correction.includes('Unsupported.') || correction === incomplete) {
        await assert.rejects(analyzeWatchEvidence(config(), evidence, [], projects));
      } else {
        const result = await analyzeWatchEvidence(config(), evidence, [], projects);
        assert.equal(result.findings[0]?.projectAssessments?.length, 2);
        assert.equal(result.findings[0]?.projectAssessments?.[1]?.relevance, 'insufficient-evidence');
      }
      assert.equal(calls, 2, 'Only one correction request is allowed');
    } finally { chat.mock.restore(); }
  }
  const chat = mock.method(FoundryClient.prototype, 'chat', async () => '{invalid JSON');
  try {
    await assert.rejects(analyzeWatchEvidence(config(), evidence, [], projects), SyntaxError);
    assert.equal(chat.mock.callCount(), 1, 'Unrelated failures are not retried by this correction');
  } finally { chat.mock.restore(); }
});

test('monitoring project context does not fan out database queries across active projects', async () => {
  const { pg, db } = await fixture();
  try {
    await article(pg);
    await pg.exec(`INSERT INTO projects(id,name) VALUES ('project-b','Second project'),('project-c','Third project')`);
    const w = await saveWatchlist(db, { ...config(), projectIds: [] });
    const original = pg.query.bind(pg);
    let active = 0;
    let peak = 0;
    const query = mock.method(pg, 'query', async (sql: string, params?: unknown[]) => {
      active++;
      peak = Math.max(peak, active);
      try { return await original(sql, params); }
      finally { active--; }
    });
    try {
      const run = await runWatchlist(db, w.id, false, async (_config, _evidence, _previous, projects) => {
        assert.equal(projects?.length, 3, 'All active projects still reach analysis');
        return { summary: 'Supported observation.', findings: [finding()] };
      });
      assert.equal(run.status, 'changes');
      assert.equal(peak, 1, 'One Watchlist must not open a burst of parallel database connections');
    } finally { query.mock.restore(); }
  } finally { await pg.close(); }
});

test('versioned baseline edits are atomic, optimistic and private; historical runs retain original question and baseline', async () => {
  const { pg, db } = await fixture();
  try {
    await article(pg);
    const initial = await saveWatchlist(db, config());
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    const pending = runWatchlist(db, initial.id, false, async (_config, _evidence, _previous, projects) => {
      assert.equal(projects?.[0]?.name, 'IMAGINE');
      assert.match(projects?.[0]?.information ?? '', /Claims processing/);
      entered(); await gate;
      return { summary: 'Supported new observation', findings: [{ ...enrichedFinding(), projectAssessments: [{
        projectId: 'project-a', projectName: 'IMAGINE', relationship: 'possible-relevance', impact: 'Potential claims overlap',
        relevance: 'medium', watchNext: 'Whether public delivery documentation establishes the deployment model.',
      }] }] };
    });
    await started;
    await assert.rejects(runWatchlist(db, initial.id, false, async () => { throw new Error('Must not reach analyzer'); }), /already running/);
    const updated = await saveWatchlist(db, { ...config(), question: 'A revised question', baseline: { text: 'CONFIDENTIAL revised baseline', links: [] } }, initial.id, initial.revision);
    assert.equal(updated.baselineVersion, 2);
    assert.equal(updated.revision, 2);
    await assert.rejects(saveWatchlist(db, config(), initial.id, initial.revision), /changed elsewhere/);
    release();
    const run = await pending;
    assert.equal(run.status, 'changes');
    assert.equal(run.baselineVersion, 1);
    assert.equal(run.baseline.text, config().baseline.text);
    assert.equal(run.config.question, config().question);
    assert.equal(run.findings[0]?.evidenceIds[0], articleId);
    const history = await watchlistHistory(db, initial.id);
    assert.equal(history[0]?.baselineVersion, 1);
    assert.equal(history[0]?.findings[0]?.projectAssessments?.[0]?.projectName, 'IMAGINE', 'Structured project implications survive persistence');
    assert.equal(history[0]?.findings[0]?.projectAssessments?.[0]?.relevance, 'medium');
    assert.deepEqual(history[0]?.findings[0]?.evidenceHighlight, enrichedFinding().evidenceHighlight);
    assert.deepEqual(history[0]?.findings[0]?.watchNext, enrichedFinding().watchNext);
    assert.equal((await pg.query('SELECT * FROM discover_watchlist_baselines')).rows.length, 2);
    assert.ok(Date.parse((await listWatchlists(db))[0]!.nextRunAt) <= Date.now(), 'finishing an old-config run must not defer the newly edited question for a week');
    const publicRows = (await pg.query<{ title: string; body: string; metadata: unknown }>('SELECT title,body,metadata FROM content_items')).rows;
    assert.ok(!JSON.stringify(publicRows).includes('CONFIDENTIAL'));
    const unchanged = await saveWatchlist(db, updated.config, initial.id, updated.revision);
    assert.equal(unchanged.baselineVersion, 2, 'non-baseline edit does not create a duplicate baseline');
    const saved = await retrieveWatchlistRecords(db, { watchlistId: initial.id, from: '2000-01-01', to: '2099-01-01' }) as { runs: WatchRun[] };
    assert.equal(saved.runs[0]?.evidence[0]?.url, `https://news.example/${articleId}`);
    assert.equal(saved.runs[0]?.findings[0]?.headline, enrichedFinding().headline, 'Existing knowledge retrieval keeps structured intelligence');
  } finally { await pg.close(); }
});

test('syndicated events count once; no meaningful change differs from missing coverage; errors never leak', async () => {
  const { pg, db } = await fixture();
  try {
    await article(pg);
    await article(pg, secondId);
    const w = await saveWatchlist(db, config());
    const quiet = await runWatchlist(db, w.id, false, async (_config, evidence) => {
      assert.equal(evidence.length, 1);
      assert.deepEqual(evidence[0]?.syndicatedIds, [secondId]);
      return { summary: 'Only repeated positioning; no material difference against the baseline.', findings: [] };
    });
    assert.equal(quiet.status, 'no_meaningful_change');
    assert.equal(quiet.coverage.uniqueEvents, 1);
    assert.equal(quiet.coverage.matched, 2);
    assert.match(quiet.summary, /No meaningful change/);
    await pg.query(`UPDATE discover_watchlist_runs SET started_at=NOW()-INTERVAL '2 days' WHERE id=$1`, [quiet.id]);
    await pg.query('UPDATE discovery_sources SET last_error=$1', ['Sensitive remote error']);
    const missing = await runWatchlist(db, w.id, false, async () => ({ summary: 'Partial evidence only.', findings: [] }));
    assert.equal(missing.status, 'insufficient_coverage');
    assert.equal(missing.coverage.sourcesHealthy, 0);
    assert.ok(!missing.summary.includes('Sensitive remote'));
    await pg.query('UPDATE discovery_sources SET last_error=NULL,last_success_at=NOW()');
    const failed = await runWatchlist(db, w.id, false, async () => { throw new Error('SECRET API credential detail'); });
    assert.equal(failed.status, 'failed');
    assert.ok(!JSON.stringify(failed).includes('SECRET'));
    assert.equal(failed.findings.length, 0);
    await pg.query('DELETE FROM content_items');
    const noCoverage = await runWatchlist(db, w.id, false, async () => { throw new Error('No model call when no evidence'); });
    assert.equal(noCoverage.status, 'no_meaningful_change', 'quiet week with checked sources and prior comparable coverage is valid');
    const newQuestion = await saveWatchlist(db, { ...config(), baseline: { text: 'New explicit baseline', links: [] } }, w.id, w.revision);
    const unobserved = await runWatchlist(db, w.id, false, async () => { throw new Error('No evidence'); });
    assert.equal(unobserved.status, 'insufficient_coverage', 'without a comparable covered baseline, missing evidence is not no change');
    assert.deepEqual(unobserved.coverage.missingEntities, ['Example Product']);
    const paused = await saveWatchlist(db, { ...newQuestion.config, paused: true }, w.id, newQuestion.revision);
    await assert.rejects(runWatchlist(db, paused.id), /paused/);
    await runDueWatchlists(db);
    assert.equal((await watchlistHistory(db, w.id)).length, 5);
  } finally { await pg.close(); }
});

test('claim recovery prevents stale workers saving findings and scheduled runs respect due/paused state', async () => {
  const { pg, db } = await fixture();
  try {
    const w = await saveWatchlist(db, config());
    await runDueWatchlists(db);
    assert.equal((await watchlistHistory(db, w.id))[0]?.status, 'insufficient_coverage');
    await runDueWatchlists(db);
    assert.equal((await watchlistHistory(db, w.id)).length, 1, 'not due twice');
    await pg.query(`INSERT INTO discover_watchlist_runs(watchlist_id,baseline_version,config,started_at,window_start,status)
      VALUES($1,1,$2,NOW()-INTERVAL '11 minutes',NOW()-INTERVAL '7 days','running')`, [w.id, JSON.stringify(config())]);
    await runWatchlist(db, w.id);
    const history = await watchlistHistory(db, w.id);
    assert.equal(history.filter(r => r.status === 'failed').length, 1);
    assert.equal(history.filter(r => r.status === 'running').length, 0);
  } finally { await pg.close(); }
});

test('authenticated API surface validates revisions and retrieves durable data, weights rerank server-side and explain filtered articles', async () => {
  const { pg, db } = await fixture();
  await pg.exec(publishingAvailabilitySchema);
  await pg.exec(await readFile(new URL('../src/db/migrations/177_watchlist_drafts.sql', import.meta.url), 'utf8'));
  await pg.exec(await readFile(new URL('../src/db/migrations/178_new_watchlist_drafts.sql', import.meta.url), 'utf8'));
  const query = mock.method(getDb(), 'query', (sql: string, values?: unknown[]) => pg.query(sql, values));
  const connect = mock.method(getDb(), 'connect', async () => ({
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 0 };
      const result = await pg.query(sql, values);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
    },
    release() {},
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as typeof req & { userId: string }).userId = 'owner'; next(); });
  app.use('/api/discover', discoverMonitoringRouter, discoverRouter);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/discover`;
  const request = async (path: string, method = 'GET', body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { response, body: await response.json() as { success: boolean; data: unknown } };
  };
  try {
    await article(pg);
    await article(pg, thirdId, 'Unrelated market story', 'Unrelated announcement.');
    const created = await request('/watchlists', 'POST', config());
    assert.equal(created.response.status, 201);
    const w = created.body.data as Watchlist;
    assert.equal((await request('/watchlists')).response.status, 200);
    assert.equal((await request('/watchlists/not-a-uuid/run', 'POST')).response.status, 422);
    assert.equal((await request(`/watchlists/${w.id}`, 'PUT', { ...config(), revision: 500 })).response.status, 409);
    assert.equal((await request('/watchlists', 'POST', { ...config(), projectIds: ['missing'] })).response.status, 422);
    const ranking = async () => (await request('/')).body.data as { items: Array<{ id: string; rankScore: number; pickReasons: string[]; filteredReason: string }>; total: number };
    assert.equal((await ranking()).items[0]?.id, articleId);
    await saveInterestWeight(db, { kind: 'topic', term: 'unrelated', weight: 2 });
    const boosted = await ranking();
    assert.equal(boosted.items[0]?.id, thirdId, 'server-side weight changes rank before pagination');
    assert.ok(boosted.items[0]?.pickReasons.some(r => r.includes('unrelated')));
    await request('/interests', 'PUT', { kind: 'topic', term: 'unrelated', weight: 0 });
    assert.equal((await ranking()).items.length, 1);
    const filtered = (await request('/?filtered=true')).body.data as Awaited<ReturnType<typeof ranking>>;
    assert.equal(filtered.items[0]?.id, thirdId);
    assert.match(filtered.items[0]!.filteredReason, /topic/);
    const secondBrowser = (await request('/interests')).body.data as unknown[];
    assert.equal(secondBrowser.length, 1, 'weights live on the server, not localStorage');
    await request('/interests', 'PUT', { kind: 'source', term: 'Test source', weight: 0 });
    assert.equal((await ranking()).total, 0);
    assert.equal((await request('/interests', 'PUT', { kind: 'topic', term: 'x', weight: 3 })).response.status, 422);
    await pg.query(`UPDATE content_items SET workflow_state='saved' WHERE id=$1`, [thirdId]);
    await request('/interests', 'PUT', { kind: 'source', term: 'Test source', weight: 1 });
    assert.ok((await ranking()).items[0]!.pickReasons.some(r => r.includes('previously saved')));
    const tools = await getToolDefinitions();
    assert.ok(tools.some(t => t.function.name === 'get_discover_watchlist_records'));
    const result = await executeToolCall(db, 'get_discover_watchlist_records', JSON.stringify({ watchlistId: w.id }));
    assert.ok(JSON.stringify(result).includes(w.id));
    assert.equal((await listWatchlists(db)).length, 1);
    await assert.rejects(retrieveWatchlistRecords(db, { watchlistId: w.id, from: '2026-02-31' }), /valid YYYY-MM-DD/);
    await assert.rejects(retrieveWatchlistRecords(db, { watchlistId: w.id, from: '2026-12-31', to: '2026-01-01' }), /precede/);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    query.mock.restore();
    connect.mock.restore();
    await pg.close();
  }
});
