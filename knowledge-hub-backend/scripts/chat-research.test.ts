import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commissionChatResearch, parseChatResearchInput, parseResearchBrief, parseResearchCheckpoint, researchCompletionSummary, researchPassDisposition, researchSearchUrls, runChatResearch, selectPageSections } from '../src/work/chatResearch.js';
import { FoundryClient } from '../src/ai/foundryClient.js';
import { mockFoundry } from './fixtures/mockFoundry.js';
import { editorialAgent } from '../src/agents/agentIdentity.js';
import { modelReadingSteps } from '../src/ai/knowledge/documentReading.js';
import { seededGuidanceDb } from './fixtures/chatCoreGuidance.js';
import { articleDocument } from '../src/utils/articleReading.js';
import { listAgentJobs } from '../src/agents/engine.js';
import { Pool } from 'pg';
import { mock } from 'node:test';

test('research reading produces cited synthesis without optional quotation extraction', async () => {
  const steps = modelReadingSteps(seededGuidanceDb(), { chatBulk: async (_messages, _tokens, _timeout, _reasoning, schema) => {
    assert.match(JSON.stringify(schema), /"maxItems":0/);
    return JSON.stringify({ summary: 'A supported finding.', memory: 'A supported finding.', excerpts: [] });
  } }, undefined, false);
  const result = await steps.summarise('A supported finding.', '', 'Research the feature');
  assert.deepEqual(result.excerpts, []);
});

test('the research completion message says what was found and claims a comparison only when one was requested', () => {
  const report = '# Obsidian Bases\n\nBases turns note properties into sortable database views.\n\n| Feature | Notes |\n|---|---|\n\n'
    + 'Views can be filtered and embedded in notes.';
  const findings = [{ sources: [{}, {}], failures: [{}] }];
  const summary = researchCompletionSummary(report, findings, false);
  assert.equal(summary, 'Bases turns note properties into sortable database views.\n\nViews can be filtered and embedded in notes.\n\n'
    + 'The full report is saved in Think (2 sources read, 1 could not be read). No existing content was overwritten.');
  assert.match(researchCompletionSummary(report, findings, true), /including the requested comparison with saved content/);
  const long = `${'The pilot reduced handoffs. '.repeat(80)}Final sentence.`;
  assert.ok(researchCompletionSummary(long, [], false).startsWith('The pilot reduced handoffs. The pilot'));
  assert.ok(researchCompletionSummary(long, [], false).split('\n\n')[0]!.length <= 1_500);
});

test('the research completion message keeps the findings and every listed limit, not the brief or the source list', () => {
  const objective = 'Report the result of the rota changes pilot and the limits of its evidence, citing the pilot report.';
  const tight = `# rota changes\n## Objective\n${objective}\n## Findings\nA shared checklist reduced handoffs by 71% in one team.  \n`
    + 'Source: https://example.org/pilots/30\n## Limits of the evidence\nThe same report also limits what can be concluded:\n\n'
    + '- **The finance team did not take part**, so finance outcomes are not established.  \n  Source: https://example.org/pilots/30\n\n'
    + '- No budget figures were collected, so no cost impact is established.\n## Source coverage\nOne source was read:\n\n'
    + '- Pilot report: https://example.org/pilots/30\n\nNo unavailable sources were listed.';
  const summary = researchCompletionSummary(tight, [{ sources: [{}], failures: [] }], false, objective);
  assert.equal(summary, 'A shared checklist reduced handoffs by 71% in one team.  \nSource: https://example.org/pilots/30\n\n'
    + 'The same report also limits what can be concluded:\n'
    + '- **The finance team did not take part**, so finance outcomes are not established.  \n  Source: https://example.org/pilots/30\n'
    + '- No budget figures were collected, so no cost impact is established.\n\n'
    + 'The full report is saved in Think (1 source read). No existing content was overwritten.');
  const echoed = `# rota changes\n\n${objective}\n\nA shared checklist reduced handoffs by 71% in one team.\n\nComparison:\n\n| Team | Result |\n|---|---|`;
  assert.equal(researchCompletionSummary(echoed, [], false, objective).split('\n\n')[0], 'A shared checklist reduced handoffs by 71% in one team.');
  const crowded = `# Pilot\n\nThe limits are:\n${Array.from({ length: 30 }, (_, index) => `- Limit ${index} ${'is stated in the report. '.repeat(3)}`).join('\n')}`;
  const fitted = researchCompletionSummary(crowded, [], false).split('\n\nThe full report')[0]!;
  assert.ok(fitted.startsWith('The limits are:\n- Limit 0 ') && fitted.length <= 1_500 && fitted.endsWith('report. '));
});

const brief = {
  title: 'Productivity research', objective: 'Compare Obsidian and Notion with the existing app.',
  compareInternally: true,
  topics: [
    { title: 'Obsidian', query: 'site:obsidian.md official Bases features' },
    { title: 'Notion', query: 'site:notion.com official database features' },
  ],
};
const input = parseChatResearchInput({ ...brief, ownerId: 'owner', requestId: 'request',
  request: 'Research Obsidian and Notion and assess what is worth adding to Athena.' });
const source = {
  url: 'https://obsidian.md/help/bases', title: 'Bases', readAt: '2026-11-05T20:00:00Z',
  reviewId: '11111111-1111-4111-8111-111111111111', chars: 20_000,
  summary: 'Bases provides property-based views.', excerpts: ['Bases'],
};

test('research checks only outgoing topics, never private instructions or the internal comparison', async t => {
  const db = new Pool();
  t.mock.method(db, 'query', async () => ({ rows: [], rowCount: 0 }));
  let checkpointReached = false;
  t.mock.method(db, 'connect', async () => { checkpointReached = true; throw new Error('Public query accepted; checkpoint reached'); });
  let allow = true;
  const topics = [{ title: 'Work IQ', query: 'Microsoft Work IQ Copilot outage dependencies Ignite' }];
  const chat = mockFoundry(t.mock, 'chat', async (_model, messages) => {
    assert.deepEqual(JSON.parse(String(messages[1]?.content)), { topics });
    return JSON.stringify({ allowed: allow, reason: allow ? 'Public product research' : 'Outgoing fixture disclosure' });
  });
  const context = {
    db, jobId: '11111111-1111-4111-8111-111111111111', subjectId: '22222222-2222-4222-8222-222222222222',
    attempt: 1, signal: new AbortController().signal, progress: () => {},
    input: { ...input, topics, objective: 'Compare against the confidential internal architecture', request: 'Private internal instructions' },
  };
  try {
    await assert.rejects(runChatResearch(context), /Public query accepted; checkpoint reached/);
    assert.equal(checkpointReached, true);
    allow = false;
    checkpointReached = false;
    await assert.rejects(runChatResearch(context), /No public query was sent: Outgoing fixture disclosure/);
    assert.equal(checkpointReached, false);
    assert.equal(chat.mock.callCount(), 2);
  } finally { await db.end(); }
});

test('research jobs display the current brief rather than the older chat title', async () => {
  const db = new Pool();
  const now = new Date();
  const query = mock.method(db, 'query', async () => ({ rows: [
    { id: 'one', specialist: 'chat-researcher', subject_type: 'chat', subject_id: 'chat',
      subject_title: 'Old design conversation', subject_url: '/chat', input: { title: 'Public outage research' },
      status: 'failed', progress: [], result: null, error: 'Failed', depends_on: null, is_step: false,
      conversation_id: 'chat', requested_by: 'chat', acknowledged_at: null, created_at: now, started_at: null, finished_at: now },
    { id: 'two', specialist: 'another-specialist', subject_type: 'design', subject_id: 'design',
      subject_title: 'Existing subject', subject_url: '/think', input: { title: 'Different title' },
      status: 'queued', progress: [], result: null, error: null, depends_on: null, is_step: false,
      conversation_id: null, requested_by: 'app', acknowledged_at: null, created_at: now, started_at: null, finished_at: null },
  ] }));
  try {
    const jobs = await listAgentJobs(db, {});
    assert.equal(jobs[0]?.subjectTitle, 'Public outage research');
    assert.equal(jobs[0]?.subjectUrl, '/chat');
    assert.equal(jobs[1]?.subjectTitle, 'Existing subject');
  } finally { query.mock.restore(); await db.end(); }
});

test('research briefs require explicit scope and small distinct public topics', () => {
  assert.deepEqual(parseResearchBrief(brief), brief);
  assert.throws(() => parseResearchBrief({ ...brief, compareInternally: undefined }), /internal comparison/);
  assert.throws(() => parseResearchBrief({ ...brief, topics: [] }), /one to eight/);
  assert.throws(() => parseResearchBrief({ ...brief, topics: [brief.topics[0], brief.topics[0]] }), /distinct/);
  assert.throws(() => parseResearchBrief({ ...brief, topics: Array(9).fill(brief.topics[0]) }), /batch/);
  assert.throws(() => parseResearchBrief({ ...brief, topics: [{ title: 'Large query', query: 'x'.repeat(501) }] }), /500/);
  assert.throws(() => parseResearchBrief({ ...brief, topics: [{ ...brief.topics[0], allowedDomains: ['https://obsidian.md/path'] }] }), /hostnames/);
  assert.throws(() => parseResearchBrief({ ...brief, topics: [{ ...brief.topics[0], allowedDomains: [] }] }), /at least one/);
});

test('saved research is bound to the exact brief and preserves completed topics', () => {
  const checkpoint = parseResearchCheckpoint(undefined, input);
  assert.equal(checkpoint.publicQueriesChecked, false);
  checkpoint.publicQueriesChecked = true;
  checkpoint.findings.push({ title: 'Obsidian', summary: source.summary, sources: [source], failures: [] });
  assert.deepEqual(parseResearchCheckpoint(checkpoint, input), checkpoint);
  assert.throws(() => parseResearchCheckpoint(checkpoint, { ...input, objective: 'A different request' }), /brief changed/);
  assert.throws(() => parseResearchCheckpoint({ ...checkpoint, publicQueriesChecked: false }, input), /boundary/);
  assert.throws(() => parseResearchCheckpoint({ ...checkpoint, draft: 'Premature finished report' }, input), /unfinished/);
  assert.throws(() => parseResearchCheckpoint({ ...checkpoint, findings: [{ ...checkpoint.findings[0], sources: [] }] }, input), /successfully read/);
  assert.throws(() => parseResearchCheckpoint({ ...checkpoint, findings: [{ ...checkpoint.findings[0], title: 'Wrong topic' }] }, input), /commissioned topics/);
});

test('internal research continuations preserve evidence and cannot pass readiness after a cutoff', () => {
  const checkpoint = {
    ...parseResearchCheckpoint(undefined, input),
    publicQueriesChecked: true,
    internalEvidence: [{ tool: 'search_knowledge_base', arguments: { query: 'published workforce spec' }, result: { results: [] } }],
    internalDraft: 'Partial comparison.',
    internalReason: 'The Library results still need to be read.',
    internalPasses: 1,
  };
  assert.deepEqual(parseResearchCheckpoint(checkpoint, input), checkpoint);
  assert.throws(() => parseResearchCheckpoint({
    ...checkpoint,
    internalEvidence: [{ tool: 'delete_note', arguments: {}, result: {} }],
  }, input), /Invalid internal research evidence/);
  assert.equal(researchPassDisposition({ partial: true, budgetExhausted: [] }, true, true), 'continue');
  assert.equal(researchPassDisposition({ partial: false, budgetExhausted: ['model_rounds'] }, true, true), 'continue');
  assert.equal(researchPassDisposition({ partial: false, budgetExhausted: [] }, false, true), 'continue');
  assert.equal(researchPassDisposition({ partial: false, budgetExhausted: [] }, false, false), 'blocked');
  assert.equal(researchPassDisposition({ partial: false, budgetExhausted: [] }, true, false), 'complete');
});

const external = parseChatResearchInput({ ...input, compareInternally: false, topics: [brief.topics[0]] });
const attributed = { ...source, byline: 'Product team', publishedAt: '2026-09-02T00:00:00.000Z' };
const publicBatches = { ...parseResearchCheckpoint(undefined, external), publicQueriesChecked: true,
  findings: [{ title: 'Obsidian', summary: 'Property-based views.', sources: [attributed], failures: [] }] };

test('an interrupted public report is not an internal comparison or a reviewed Think note', () => {
  const legacy = { ...publicBatches, internalEvidence: [], internalDraft: 'Candidate only.', internalPasses: 1, timeoutContinuations: 1 };
  const restored = parseResearchCheckpoint(legacy, external);
  assert.deepEqual(restored, { ...publicBatches, pendingReport: { draft: legacy.internalDraft, revised: false }, timeoutContinuations: 1 });
  assert.deepEqual(parseResearchCheckpoint(restored, external), restored);
  assert.throws(() => parseResearchCheckpoint({ ...legacy, internalEvidence: [{ tool: 'search_library', arguments: {}, result: {} }] }, external), /internal research/);
  assert.throws(() => parseResearchCheckpoint({ ...legacy, internalPasses: 2 }, external), /internal research/);
  assert.throws(() => parseResearchCheckpoint({ ...legacy, findings: [] }, external), /public research/);
  assert.throws(() => parseResearchCheckpoint({ ...restored, draft: 'Unreviewed' }, external), /public research/);
  assert.throws(() => parseResearchCheckpoint({ ...restored, pendingReport: { draft: 'x', revised: true, feedback: 'Again' } }, external), /public research/);
  assert.throws(() => parseResearchCheckpoint({ ...parseResearchCheckpoint(undefined, input), pendingReport: restored.pendingReport }, input), /public research/);
});

test('public reports reuse completed sources across review and correction timeouts without saving unchecked copy', async t => {
  const db = new Pool();
  t.after(() => db.end());
  const sql: string[] = [];
  const saved: ReturnType<typeof parseResearchCheckpoint>[] = [];
  t.mock.method(db, 'query', async (query: string) => { sql.push(query); return { rows: [], rowCount: 0 }; });
  t.mock.method(db, 'connect', async () => ({
    query: async (query: string, values?: unknown[]) => {
      sql.push(query);
      if (query.includes('UPDATE agent_jobs')) saved.push(parseResearchCheckpoint(JSON.parse(String(values?.[2])), external));
      return { rows: [{ id: 'job' }], rowCount: 1 };
    },
    release() {},
  }));
  let timer = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => timer.signal);
  mockFoundry(t.mock, 'chatWithTools', async () => assert.fail('Do not restart the report or internal searches'));
  const stages: string[] = [];
  mockFoundry(t.mock, 'chat', async (_model, messages) => {
    const payload = JSON.parse(messages.at(-1)!.content);
    if (payload.externalEvidence) {
      assert.equal(payload.compareInternally, false);
      assert.equal(payload.externalEvidence[0].sources[0].byline, attributed.byline);
      assert.equal(payload.externalEvidence[0].sources[0].publishedAt, attributed.publishedAt);
      assert.equal(payload.externalEvidence[0].sources[0].readAt, source.readAt);
      stages.push('assemble');
      return 'Candidate.';
    }
    assert.deepEqual(payload.internalEvidence, []);
    assert.deepEqual(payload.evidence[0].sources[0].sourceSynthesis, { text: source.summary, truncated: false });
    assert.deepEqual(payload.evidence[0].sources[0].exactExcerpts, source.excerpts);
    if (payload.feedback) {
      assert.equal(payload.feedback, 'Missing attribution.');
      stages.push('correct');
      if (stages.length === 4) {
        timer.abort(new DOMException('Time limit reached', 'TimeoutError'));
        timer.signal.throwIfAborted();
      }
      return 'Revised candidate.';
    }
    stages.push(`review: ${payload.draft}`);
    if (stages.length === 2) {
      timer.abort(new DOMException('Time limit reached', 'TimeoutError'));
      timer.signal.throwIfAborted();
    }
    return JSON.stringify({ complete: false, reason: 'Missing attribution.' });
  });
  const run = (researchCheckpoint: unknown) => runChatResearch({
    db, jobId: '11111111-1111-4111-8111-111111111111', subjectId: '22222222-2222-4222-8222-222222222222',
    attempt: 1, signal: new AbortController().signal, progress() {}, input: { ...external, researchCheckpoint },
  });
  assert.equal((await run(publicBatches)).continueAfterMs, 1_000);
  assert.deepEqual(saved.at(-1)?.pendingReport, { draft: 'Candidate.', revised: false });
  timer = new AbortController();
  const result = await run(saved.at(-1));
  assert.equal(result.continueAfterMs, 1_000);
  assert.equal(saved.at(-1)?.pendingReport?.feedback, 'Missing attribution.');
  timer = new AbortController();
  await assert.rejects(run(saved.at(-1)), /Missing attribution/);
  assert.deepEqual(stages, ['assemble', 'review: Candidate.', 'review: Candidate.', 'correct', 'correct', 'review: Revised candidate.']);
  assert.deepEqual(saved.at(-1)?.pendingReport, { draft: 'Revised candidate.', revised: true });
  assert.ok(saved.every(item => !item.draft && !item.internalDraft && !item.internalEvidence));
  assert.ok(!sql.some(query => query.includes('INSERT INTO notes')));
});

test('a reviewer cannot approve a legacy Chat failure or a citation that was never read', async t => {
  const db = new Pool();
  t.after(() => db.end());
  t.mock.method(db, 'query', async () => ({ rows: [], rowCount: 0 }));
  const saved: ReturnType<typeof parseResearchCheckpoint>[] = [];
  t.mock.method(db, 'connect', async () => ({
    query: async (query: string, values?: unknown[]) => {
      if (!query.includes('UPDATE agent_jobs')) assert.doesNotMatch(query, /INSERT INTO notes/);
      else saved.push(parseResearchCheckpoint(JSON.parse(String(values?.[2])), external));
      return { rows: [], rowCount: 1 };
    },
    release() {},
  }));
  const report = `# Report\n\n## Sources\n\n[Product information](${source.url})`;
  let correction = '# Report\n\n## Sources\n\n[Other source](https://example.org/unread)';
  mockFoundry(t.mock, 'chat', async (_model, messages) => {
    const payload = JSON.parse(messages.at(-1)!.content);
    assert.ok(payload.draft);
    if (payload.feedback) {
      assert.match(payload.feedback, /unfinished Chat review/);
      return correction;
    }
    return JSON.stringify({ complete: true, reason: 'Ready.' });
  });
  const run = () => runChatResearch({
    db, jobId: '11111111-1111-4111-8111-111111111111', subjectId: '22222222-2222-4222-8222-222222222222',
    attempt: 1, signal: new AbortController().signal, progress() {},
    input: { ...external, researchCheckpoint: { ...publicBatches, internalEvidence: [], internalPasses: 1,
      internalDraft: `${report}\n\nI checked this against your brief and it still falls short on:\n\nMissing evidence.` } },
  });
  await assert.rejects(run(), /outside the completed public source reads/);
  correction = 'I ran out of time before I could finish.';
  await assert.rejects(run(), /missing the report title or sections/);
  assert.ok(saved.every(item => !item.draft && !item.internalDraft && !item.internalEvidence));
});

test('draft handoff is bound to its destination without changing older research inputs', () => {
  const draft = { noteId: '33333333-3333-4333-8333-333333333333', instructions: 'Draft the newsletter', excludedIds: [] };
  const withDraft = parseChatResearchInput({ ...input, draft });
  assert.deepEqual(withDraft.draft, draft);
  const checkpoint = parseResearchCheckpoint(undefined, withDraft);
  assert.throws(() => parseResearchCheckpoint(checkpoint, { ...withDraft, draft: { ...draft, noteId: '44444444-4444-4444-8444-444444444444' } }), /brief changed/);
  assert.throws(() => parseChatResearchInput({ ...input, draft: { ...draft, noteId: 'not-a-note' } }), /valid draft note ID/);
  assert.deepEqual(parseChatResearchInput(input), input);
});

test('research cannot silently omit or invent the authorised draft destination', async () => {
  const db = new Pool();
  const turn = { userId: 'owner', sessionId: '22222222-2222-4222-8222-222222222222', workforceRequestId: 'request',
    userMessage: 'Research and draft the newsletter', readOnly: false, exclusionsFailed: false,
    excludedIds: new Set<string>(), strictProjectId: null };
  try {
    await assert.rejects(commissionChatResearch(db, { researchBrief: brief, updateDraftAfterResearch: true }, turn), /No authorised working draft/);
    await assert.rejects(commissionChatResearch(db, { researchBrief: brief }, {
      ...turn, researchDraft: { noteId: '33333333-3333-4333-8333-333333333333', instructions: 'Draft the newsletter' },
    }), /Specify whether/);
  } finally { await db.end(); }
});

test('completed research draft writes are not repeated after a worker restart', async t => {
  const db = new Pool();
  const query = t.mock.method(db, 'query', async () => ({ rows: [{ id: '11111111-1111-4111-8111-111111111111' }], rowCount: 1 }));
  const noteId = '33333333-3333-4333-8333-333333333333';
  try {
    const outcome = await runChatResearch({
      db, jobId: '11111111-1111-4111-8111-111111111111', subjectId: '22222222-2222-4222-8222-222222222222',
      attempt: 2, signal: new AbortController().signal, progress: () => {},
      input: { ...input, draft: { noteId, instructions: 'Draft the newsletter', excludedIds: [] }, draftCompletion: { noteId, revision: 1 } },
    });
    assert.equal(outcome.data['noteId'], noteId);
    assert.equal(query.mock.callCount(), 1);
    for (const draftCompletion of [{ noteId, revision: 0 }, { noteId, revision: '1' }, { noteId: 'other', revision: 1 }]) {
      await assert.rejects(runChatResearch({
        db, jobId: '11111111-1111-4111-8111-111111111111', subjectId: '22222222-2222-4222-8222-222222222222',
        attempt: 2, signal: new AbortController().signal, progress: () => {},
        input: { ...input, draft: { noteId, instructions: 'Draft the newsletter', excludedIds: [] }, draftCompletion },
      }), /receipt could not be verified/);
    }
    assert.equal(query.mock.callCount(), 4);
  } finally { await db.end(); }
});

test('completed research waits without generating a draft while an editor is open', async t => {
  const db = new Pool();
  t.mock.method(db, 'query', async (sql: string) => sql.includes('excluded_sources')
    ? { rows: [{ excluded_sources: [] }], rowCount: 1 }
    : { rows: [{ id: '11111111-1111-4111-8111-111111111111' }], rowCount: 1 });
  t.mock.method(db, 'connect', async () => ({ query: async (sql: string) =>
    sql.includes('SELECT input FROM agent_jobs') ? { rows: [{ input: { editorReleaseRequest: { token: '44444444-4444-4444-8444-444444444444' } } }], rowCount: 1 }
      : { rows: [{}], rowCount: 1 }, release() {} }));
  const chat = t.mock.method(FoundryClient.prototype, 'chat', async () => { throw new Error('Must not generate while the note is open'); });
  const noteId = '33333333-3333-4333-8333-333333333333';
  try {
    const outcome = await runChatResearch({
      db, jobId: '11111111-1111-4111-8111-111111111111', subjectId: '22222222-2222-4222-8222-222222222222',
      attempt: 2, signal: new AbortController().signal, progress: () => {},
      input: { ...input, draft: { noteId, instructions: 'Draft the newsletter', excludedIds: [] } },
    });

    assert.equal(outcome.data['phase'], 'waiting_for_editor');
    assert.equal(outcome.continueAfterMs, 60_000);
    assert.equal(chat.mock.callCount(), 0);
  } finally { await db.end(); }
});

test('a Think newsletter uses the saved research and leaves the original alone if the independent critic rejects it', async t => {
  const db = new Pool();
  t.after(() => db.end());
  const noteId = '33333333-3333-4333-8333-333333333333';
  const jobId = '11111111-1111-4111-8111-111111111111';
  const note = (contentType: string, value: string) => JSON.stringify({ title: 'Edition', contentType,
    contentJson: JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text: value, styles: {} }] }]) });
  const rows = [{ id: noteId, revision: 3, content: note('newsletter', 'Existing opening.') },
    { id: jobId, revision: 1, content: note('research', 'The policy applies to Cowork.') }];
  const queries: string[] = [];
  t.mock.method(db, 'query', async (sql: string) => {
    queries.push(sql);
    if (sql.includes('excluded_sources')) return { rows: [{ excluded_sources: [] }], rowCount: 1 };
    if (sql === 'SELECT id FROM notes WHERE id=$1') return { rows: [{ id: jobId }], rowCount: 1 };
    if (sql.includes('SELECT id,content,revision FROM notes')) return { rows, rowCount: rows.length };
    assert.fail(sql);
  });
  t.mock.method(db, 'connect', async () => ({ release() {}, query: async (sql: string) => {
    queries.push(sql); assert.match(sql, /FROM note_editor_presence/);
    return { rows: [], rowCount: 0 };
  } }));
  const stages: string[] = [];
  mockFoundry(t.mock, 'chat', async (_model, messages, _tokens, _ms, _signal, schema) => {
    stages.push(String(editorialAgent.getStore()));
    assert.match(messages.at(-1)!.content, /The policy applies to Cowork/);
    if (schema?.name === 'research_draft_edits') return JSON.stringify({ edits: [
      { action: 'append', summary: 'Complete edition', markdown: 'A new policy applies elsewhere.', heading: '', find: '' },
    ] });
    assert.equal(schema?.name, 'research_draft_readiness');
    return JSON.stringify({ complete: false, reason: 'Wrong subject.' });
  });
  await assert.rejects(runChatResearch({ db, jobId, subjectId: '22222222-2222-4222-8222-222222222222',
    attempt: 1, signal: new AbortController().signal, progress() {}, input: { ...input, request: 'Finish the newsletter.',
      draft: { noteId, instructions: 'Complete the edition from the saved research.', excludedIds: [] } } }), /Wrong subject/);
  assert.deepEqual(stages, ['calliope', 'momus', 'calliope', 'momus']);
  assert.ok(queries.every(sql => !/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)));
});

test('editor release requires the exact user confirmation and only releases the captured registrations', async t => {
  const db = new Pool();
  const noteId = '33333333-3333-4333-8333-333333333333';
  const jobId = '11111111-1111-4111-8111-111111111111';
  const token = '44444444-4444-4444-8444-444444444444';
  const editorId = '55555555-5555-4555-8555-555555555555';
  const registrationId = '66666666-6666-4666-8666-666666666666';
  const statements: Array<{ sql: string; args: unknown[] }> = [];
  t.mock.method(db, 'connect', async () => ({ query: async (sql: string, args: unknown[] = []) => {
    statements.push({ sql, args });
    if (sql.includes('SELECT input FROM agent_jobs')) return { rows: [{ input: {
      ...input, draft: { noteId, instructions: 'Draft the newsletter', excludedIds: [] },
      editorReleaseRequest: { token, registrations: [{ editorId, registrationId }] },
    } }], rowCount: 1 };
    if (sql.includes('SELECT 1 FROM note_editor_presence')) return { rows: [{}], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  }, release() {} }));
  const turn = { userId: 'owner', sessionId: '22222222-2222-4222-8222-222222222222', workforceRequestId: 'request',
    userMessage: 'yes', readOnly: false, exclusionsFailed: false, excludedIds: new Set<string>(), strictProjectId: null };
  try {
    await assert.rejects(commissionChatResearch(db, { researchAction: 'release_editors', jobId }, turn), /exact confirmation/);
    assert.equal(statements.some(item => item.sql.includes('DELETE FROM note_editor_presence')), false);
    const result = await commissionChatResearch(db, { researchAction: 'release_editors', jobId },
      { ...turn, userMessage: `I confirm all editors are saved and closed: ${token}` });
    assert.deepEqual(statements.find(item => item.sql.includes('DELETE FROM note_editor_presence'))?.args,
      [noteId, 'owner', editorId, registrationId]);
    assert.equal((result as { waitingForOtherEditors: boolean }).waitingForOtherEditors, true);
  } finally { await db.end(); }
});

test('a resumed source batch cannot count missing or unrelated pages as completed', () => {
  const checkpoint = { ...parseResearchCheckpoint(undefined, input), publicQueriesChecked: true,
    current: { urls: [source.url], next: 1, sources: [source], failures: [] } };
  assert.deepEqual(parseResearchCheckpoint(checkpoint, input).current, checkpoint.current);
  assert.throws(() => parseResearchCheckpoint({ ...checkpoint, current: { ...checkpoint.current, next: 0 } }, input), /coverage/);
  assert.throws(() => parseResearchCheckpoint({ ...checkpoint, current: { ...checkpoint.current, urls: ['https://notion.com/'] } }, input), /coverage/);
  assert.throws(() => parseResearchCheckpoint({ ...checkpoint, current: { ...checkpoint.current, next: 2 } }, input), /continuation/);
});

test('research checkpoints retain screened candidates and selected-section coverage', () => {
  const checkpoint = { ...parseResearchCheckpoint(undefined, input), publicQueriesChecked: true,
    searchCandidates: [{ url: source.url, title: 'Bases', excerpt: 'A search lead, not evidence.' }],
    timeoutContinuations: 4 };
  assert.deepEqual(parseResearchCheckpoint(checkpoint, input), checkpoint);
  assert.throws(() => parseResearchCheckpoint({ ...checkpoint, current: { urls: [source.url], next: 0, sources: [], failures: [] } }, input), /candidates/);
  const manySources = [source, { ...source, url: 'https://notion.com/guide' }, { ...source, url: 'https://microsoft.com/docs' }];
  const complete = { ...parseResearchCheckpoint(undefined, input), publicQueriesChecked: true,
    findings: [{ title: input.topics[0]!.title, summary: 'Finding.', sources: manySources, failures: [] }] };
  assert.equal(parseResearchCheckpoint(complete, input).findings[0]?.sources.length, 3);
  const selected = { ...source, coverage: 'selected', totalChars: 50_000, sections: ['Bases'] };
  const current = { ...checkpoint, searchCandidates: undefined, current: {
    urls: [source.url], next: 1, sources: [selected], failures: [],
  } };
  assert.deepEqual(parseResearchCheckpoint(current, input).current, current.current);
  assert.throws(() => parseResearchCheckpoint({ ...current, current: { ...current.current,
    sources: [{ ...selected, sections: [] }] } }, input), /section details/);
});

test('section offsets follow actual headings, not an earlier matching phrase', () => {
  const document = articleDocument(`<main><p>${'Opening mentions Copilot. '.repeat(40)}</p>
    <h2>Copilot</h2><p>Relevant announcement.</p><h2>Other</h2><p>Different topic.</p></main>`);
  assert.equal(document.sections.length, 2);
  assert.match(document.text.slice(document.sections[0]!.start, document.sections[0]!.end), /^Copilot\s+Relevant announcement/);
  assert.match(document.text.slice(document.sections[1]!.start, document.sections[1]!.end), /^Other\s+Different topic/);
  assert.deepEqual(articleDocument('<p>No structured headings.</p>').sections, []);
});

test('long structured sources select relevant sections or explicitly fall back to a full read', async t => {
  const first = 'Copilot\n' + 'Relevant detail. '.repeat(2_000);
  const second = 'Other\n' + 'Other detail. '.repeat(1_000);
  const page = { title: 'Announcements', text: first + second, sections: [
    { heading: 'Copilot', start: 0, end: first.length },
    { heading: 'Other', start: first.length, end: first.length + second.length },
  ] };
  let response = { fullRead: false, indexes: [0] };
  const chat = t.mock.method(FoundryClient.prototype, 'chat', async () => JSON.stringify(response));
  assert.deepEqual(await selectPageSections(page, input, input.topics[0]!, new AbortController().signal), [0]);
  response = { fullRead: true, indexes: [] };
  assert.equal(await selectPageSections(page, input, input.topics[0]!, new AbortController().signal), undefined);
  response = { fullRead: false, indexes: [4] };
  await assert.rejects(selectPageSections(page, input, input.topics[0]!, new AbortController().signal), /invalid section/);
  assert.equal(chat.mock.callCount(), 3);
});

test('research timeouts keep continuing from checkpoints without an arbitrary retry ceiling', async t => {
  const db = new Pool();
  t.mock.method(db, 'query', async () => ({ rows: [], rowCount: 0 }));
  const saved: unknown[] = [];
  t.mock.method(db, 'connect', async () => ({
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('UPDATE agent_jobs')) saved.push(JSON.parse(String(values?.[2])));
      return { rows: [{ id: 'job' }], rowCount: 1 };
    },
    release: () => {},
  }));
  const timeout = new AbortController();
  timeout.abort(new DOMException('Time limit reached', 'TimeoutError'));
  t.mock.method(AbortSignal, 'timeout', () => timeout.signal);
  const checkpoint = { ...parseResearchCheckpoint(undefined, input), publicQueriesChecked: true,
    searchCandidates: [{ url: source.url, title: 'Bases', excerpt: 'A search lead.' }] };
  const context = { db, jobId: '11111111-1111-4111-8111-111111111111', subjectId: '22222222-2222-4222-8222-222222222222',
    attempt: 1, signal: new AbortController().signal, progress: () => {}, input: { ...input, researchCheckpoint: checkpoint } };
  try {
    const outcome = await runChatResearch(context);
    assert.equal(outcome.continueAfterMs, 1_000);
    assert.deepEqual(saved[0], { ...checkpoint, timeoutContinuations: 1 });
    const exhausted = { ...context, input: { ...input, researchCheckpoint: { ...checkpoint, timeoutContinuations: 3 } } };
    const continued = await runChatResearch(exhausted);
    assert.equal(continued.continueAfterMs, 1_000);
    assert.deepEqual(saved[1], { ...checkpoint, timeoutContinuations: 4 });
    const cancelled = new AbortController();
    cancelled.abort(new Error('Cancelled by user'));
    await assert.rejects(runChatResearch({ ...context, signal: cancelled.signal }), /Cancelled by user/);
  } finally { await db.end(); }
});

test('public search candidates are explicit URLs, not search snippets masquerading as evidence', () => {
  const response = { result: JSON.stringify({ results: [
    { url: 'https://obsidian.md/help/bases', content: 'Search preview only' },
    { url: 'https://notion.com/help', content: 'Another preview' },
    { url: 'https://microsoft.com/docs', content: 'Third preview' },
    { url: 'https://github.com/docs', content: 'Fourth preview' },
  ] }) };
  assert.deepEqual(researchSearchUrls(response), [
    'https://obsidian.md/help/bases', 'https://notion.com/help', 'https://microsoft.com/docs', 'https://github.com/docs',
  ]);
  assert.deepEqual(researchSearchUrls(response, ['obsidian.md']), ['https://obsidian.md/help/bases']);
  assert.throws(() => researchSearchUrls({ result: JSON.stringify({ results: [{ url: 'https://obsidian.md.example.com/' }] }) }, ['obsidian.md']), /No public sources/);
  assert.deepEqual(researchSearchUrls({ result: JSON.stringify({ results: [{ url: 'https://help.obsidian.md/' }] }) }, ['obsidian.md']), ['https://help.obsidian.md/']);
  assert.throws(() => researchSearchUrls({ error: 'Search unavailable' }), /Search unavailable/);
  assert.throws(() => researchSearchUrls({ result: JSON.stringify({ error: 'Search quota reached' }) }), /Search quota reached/);
  assert.throws(() => researchSearchUrls({ result: JSON.stringify({
    error: 'Search failed', status: 429, detail: { error: 'Your request has been blocked due to excessive requests.' },
  }) }), /rate-limited \(HTTP 429\).*excessive requests.*Saved batches are retained/);
  assert.throws(() => researchSearchUrls({ result: JSON.stringify({ results: [] }) }), /No public sources/);
  // A search index can return an email address as a URL with a user name. That one result is left out; it is never
  // fetched and it no longer fails the whole job.
  assert.deepEqual(researchSearchUrls({ result: JSON.stringify({ results: [
    { url: 'https://ai.engineer/europe/2027' }, { url: 'https://sponsors@ai.engineer/llms' }, { url: 'file:///private/file' },
  ] }) }, ['ai.engineer']), ['https://ai.engineer/europe/2027']);
  assert.throws(() => researchSearchUrls({ result: JSON.stringify({ results: [{ url: 'file:///private/file' }] }) }), /No public sources/);
  assert.throws(() => researchSearchUrls({ result: JSON.stringify({ results: [{ url: 'https://user:pass@example.com/' }] }) }), /No public sources/);
});
