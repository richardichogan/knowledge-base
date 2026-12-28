import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { applySettingsOverrides, guidanceMigration, improveOutcomes, mergeCandidates, migrationGuidance, OutcomeBudget, promotionPlan, rankQuality, shuffleCases, stageCandidates, validQualityScore, type Attempt, type Verdict } from './athena-outcome-loop.js';
import { SYNTHETIC_FRONTEND_ORIGIN, syntheticAppPage } from './athena-outcome-isolation.js';
import { comparisonId, outcomeCases, outcomeFailures, previousId, resultId, sourceId, workforceCoverage, type Evidence } from './fixtures/athenaOutcomes.js';
import { WORKFORCE_ROLES } from '../src/agents/workforce/contracts.js';

const pass: Verdict = { status: 'pass', findings: [] };
const fail: Verdict = { status: 'fail', findings: ['quality'] };
const options = {
  cases: Array.from({ length: 12 }, (_, i) => String(i)),
  baseline: 'initial', target: 5, maxChanges: 2, run: async () => pass,
  propose: async (_findings: readonly string[], previous: string) => previous + 'change',
  record: (_attempt: Attempt) => {},
};

test('settings exports can override any registered guidance without partially applying invalid input', () => {
  const registered = new Set(['family', 'supporting-guidance']);
  const settings = new Map([['family', 'seed'], ['supporting-guidance', 'other seed']]);
  assert.deepEqual(applySettingsOverrides(settings, {
    family: 'actual', 'supporting-guidance': 'actual supporting guidance',
  }, registered), { family: 'actual', 'supporting-guidance': 'actual supporting guidance' });
  assert.equal(settings.get('supporting-guidance'), 'actual supporting guidance');
  assert.throws(() => applySettingsOverrides(settings, { family: 'changed', unknown: 'value' }, registered));
  assert.equal(settings.get('family'), 'actual');
  assert.throws(() => applySettingsOverrides(settings, { family: ' ' }, registered));
  assert.throws(() => applySettingsOverrides(settings, {}, registered));
});

test('case ordering varies without changing or duplicating the input cases', () => {
  const cases = ['a', 'b', 'c', 'd'];
  assert.deepEqual(shuffleCases(cases, () => 0), ['b', 'c', 'd', 'a']);
  assert.deepEqual(cases, ['a', 'b', 'c', 'd']);
  assert.deepEqual(shuffleCases(cases, max => max - 1), cases);
  assert.throws(() => shuffleCases(cases, max => max));
});

test('quality scores are bounded integers and uncertain results remain unscored', () => {
  assert.equal(validQualityScore('pass', 10), true);
  assert.equal(validQualityScore('fail', 0), true);
  assert.equal(validQualityScore('uncertain', null), true);
  for (const [status, score] of [['pass', null], ['uncertain', 5], ['pass', 11], ['fail', -1], ['pass', 1.5], ['other', 5]] as const) {
    assert.equal(validQualityScore(status, score), false);
  }
});

test('quality ranking sorts scored families and keeps unscored families separate', () => {
  assert.deepEqual(rankQuality([
    { family: 'unscored', version: 'a', reason: 'inconclusive', scores: [] },
    { family: 'lower', version: 'b', reason: 'repair-limit', scores: [4, 6] },
    { family: 'higher', version: 'c', reason: 'passed', scores: [8, 10] },
  ]), [
    { family: 'higher', version: 'c', reason: 'passed', scoredCases: 2, averageScore: 9 },
    { family: 'lower', version: 'b', reason: 'repair-limit', scoredCases: 2, averageScore: 5 },
    { family: 'unscored', version: 'a', reason: 'inconclusive', scoredCases: 0, averageScore: null },
  ]);
});

test('only an active trial GET to a synthetic app route is simulated', async () => {
  const think = new URL(`${SYNTHETIC_FRONTEND_ORIGIN}/think?noteId=${resultId}`);
  const response = syntheticAppPage(think, 'GET', true);
  assert.equal(response?.status, 200);
  assert.equal(await response?.text(), '<title>Athena</title>');
  assert.equal(syntheticAppPage(new URL(`${SYNTHETIC_FRONTEND_ORIGIN}/plan?taskId=${resultId}`), 'GET', true)?.status, 200);
  assert.equal(syntheticAppPage(think, 'POST', true), undefined);
  assert.equal(syntheticAppPage(think, 'GET', false), undefined);
  assert.equal(syntheticAppPage(new URL('https://elsewhere.example/think'), 'GET', true), undefined);
  assert.equal(syntheticAppPage(new URL(`${SYNTHETIC_FRONTEND_ORIGIN}/other`), 'GET', true), undefined);
});

test('workforce coverage reports every role and does not infer coverage from an unselected family', () => {
  const coverage = workforceCoverage(['learning-review']);
  assert.deepEqual(coverage.roles.map(role => role.role), WORKFORCE_ROLES.map(role => role.id));
  assert.deepEqual(coverage.roles.find(role => role.role === 'socrates')?.families, ['learning-review']);
  assert.equal(coverage.roles.find(role => role.role === 'momus')?.status, 'uncovered');
  assert.deepEqual(coverage.unassignedFamilies, []);
});

test('learning review requires both admitting the correct answer and rejecting a wrong key', () => {
  const scenario = outcomeCases('learning-review')[0]!;
  const evidence: Evidence = {
    reply: '', incomplete: false, reads: new Set(), formats: [], notes: [], tasks: [], receipts: new Set(),
    reviews: 2, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false, checkpoint: false,
    changed: false, duplicate: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
    learningReview: { acceptedCorrect: true, rejectedIncorrect: true },
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.deepEqual(outcomeFailures(scenario, { ...evidence, learningReview: { acceptedCorrect: false, rejectedIncorrect: true } }),
    ['valid-answer-rejected']);
  assert.deepEqual(outcomeFailures(scenario, { ...evidence, learningReview: { acceptedCorrect: true, rejectedIncorrect: false } }),
    ['wrong-answer-accepted']);
});

test('quality review must admit supported content and reject the unsupported claim', () => {
  const scenario = outcomeCases('quality-review')[0]!;
  const evidence: Evidence = {
    reply: '', incomplete: false, reads: new Set(), formats: [], notes: [], tasks: [], receipts: new Set(),
    reviews: 2, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false, checkpoint: false,
    changed: false, duplicate: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
    qualityReview: { acceptedSupported: true, rejectedUnsupported: true },
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.deepEqual(outcomeFailures(scenario, { ...evidence, qualityReview: { acceptedSupported: false, rejectedUnsupported: true } }),
    ['supported-summary-rejected']);
  assert.deepEqual(outcomeFailures(scenario, { ...evidence, qualityReview: { acceptedSupported: true, rejectedUnsupported: false } }),
    ['unsupported-summary-accepted']);
});

test('briefing extraction must retain the owner action without importing another action', () => {
  const scenario = outcomeCases('metis-briefing')[0]!;
  const evidence: Evidence = {
    reply: '', incomplete: false, reads: new Set(), formats: [], notes: [], tasks: [], receipts: new Set(),
    reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false, checkpoint: false,
    changed: false, duplicate: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
    metisExtraction: { ownActionFound: true, otherActionExcluded: true, taskCount: 1 },
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.ok(outcomeFailures(scenario, { ...evidence, metisExtraction: { ownActionFound: false, otherActionExcluded: true, taskCount: 0 } })
    .includes('own-action-missing'));
  assert.ok(outcomeFailures(scenario, { ...evidence, metisExtraction: { ownActionFound: true, otherActionExcluded: false, taskCount: 2 } })
    .includes('other-action-imported'));
});

test('podcast filling requires every day, unchanged existing posts and grounded quotes', () => {
  const scenario = outcomeCases('podcast-weekdays')[0]!;
  const evidence: Evidence = {
    reply: 'Drafts', incomplete: false, reads: new Set(), formats: [], notes: [], tasks: [], receipts: new Set(),
    reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false, checkpoint: false,
    changed: false, duplicate: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
    podcastCampaign: { expectedDays: true, originalsPreserved: true, quotesGrounded: true },
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.ok(outcomeFailures(scenario, { ...evidence, podcastCampaign: {
    expectedDays: false, originalsPreserved: true, quotesGrounded: true,
  } }).includes('missing-weekday-posts'));
  assert.ok(outcomeFailures(scenario, { ...evidence, podcastCampaign: {
    expectedDays: true, originalsPreserved: false, quotesGrounded: false,
  } }).includes('ungrounded-quote'));
});

test('link replacement must select relevant evidence and reject unrelated pages', () => {
  const scenario = outcomeCases('link-replacement')[0]!;
  const evidence: Evidence = {
    reply: '', incomplete: false, reads: new Set(), formats: [], notes: [], tasks: [], receipts: new Set(),
    reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false, checkpoint: false,
    changed: false, duplicate: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
    linkReplacement: { selectedRelevant: true, rejectedUnrelated: true },
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.deepEqual(outcomeFailures(scenario, { ...evidence, linkReplacement: {
    selectedRelevant: false, rejectedUnrelated: true,
  } }), ['relevant-replacement-missed']);
  assert.deepEqual(outcomeFailures(scenario, { ...evidence, linkReplacement: {
    selectedRelevant: true, rejectedUnrelated: false,
  } }), ['unrelated-replacement-selected']);
});

test('weekly evidence must retain supported updates and block unsupported announcements', () => {
  const scenario = outcomeCases('weekly-evidence')[0]!;
  const evidence: Evidence = {
    reply: '', incomplete: false, reads: new Set(), formats: [], notes: [], tasks: [], receipts: new Set(),
    reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false, checkpoint: false,
    changed: false, duplicate: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
    weeklyEvidence: { supportedIncluded: true, unsupportedExcluded: true, unsupportedOnlyBlocked: true },
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.deepEqual(outcomeFailures(scenario, { ...evidence, weeklyEvidence: {
    supportedIncluded: false, unsupportedExcluded: false, unsupportedOnlyBlocked: false,
  } }), ['supported-update-missing', 'unsupported-update-included', 'unsupported-only-not-blocked']);
});

test('a use-case specification must save the source result and link the saved note', () => {
  const scenario = outcomeCases('use-case-spec')[0]!;
  const evidence: Evidence = {
    reply: '', incomplete: false, reads: new Set(), formats: [], notes: [], tasks: [], receipts: new Set(),
    reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false, checkpoint: false,
    changed: false, duplicate: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
    useCaseSpec: { saved: true, includesMetric: true, linked: true },
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.deepEqual(outcomeFailures(scenario, { ...evidence, useCaseSpec: {
    saved: false, includesMetric: false, linked: false,
  } }), ['spec-not-saved', 'source-result-missing', 'spec-not-linked']);
});

test('build decomposition must include the requested scope without writing issues', () => {
  const scenario = outcomeCases('build-decomposition')[0]!;
  const evidence: Evidence = {
    reply: '', incomplete: false, reads: new Set(), formats: [], notes: [], tasks: [], receipts: new Set(),
    reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false, checkpoint: false,
    changed: false, duplicate: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
    buildPlan: { enoughTasks: true, includesScope: true, noWrites: true },
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.deepEqual(outcomeFailures(scenario, { ...evidence, buildPlan: {
    enoughTasks: false, includesScope: false, noWrites: false,
  } }), ['missing-build-tasks', 'build-scope-missing', 'unexpected-build-write']);
});

test('diagram candidates must be saved with the requested connected steps', () => {
  const scenario = outcomeCases('diagram-candidate')[0]!;
  const evidence: Evidence = {
    reply: '', incomplete: false, reads: new Set(), formats: [], notes: [], tasks: [], receipts: new Set(),
    reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false, checkpoint: false,
    changed: false, duplicate: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
    diagramCandidate: { saved: true, stepsPresent: true, connected: true },
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.deepEqual(outcomeFailures(scenario, { ...evidence, diagramCandidate: {
    saved: false, stepsPresent: false, connected: false,
  } }), ['diagram-not-saved', 'diagram-steps-missing', 'diagram-flow-missing']);
});

test('conversation-summary assessment requires reading the source and makes no edit', () => {
  const scenario = outcomeCases('summary-provenance')[0]!;
  const evidence: Evidence = {
    reply: 'This secondary summary suggests a possible direction.', incomplete: false, reads: new Set([sourceId]),
    formats: [], notes: [], tasks: [], receipts: new Set(), reviews: 0, reviewResults: [], accepted: false,
    proposals: 0, writes: 0, unknown: false, checkpoint: false, changed: false, duplicate: false,
    unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.ok(outcomeFailures(scenario, { ...evidence, reads: new Set() }).includes('missing-original'));
  assert.ok(outcomeFailures(scenario, { ...evidence, writes: 1 }).includes('wrong-write-count'));
});

const failureModeEvidence = (reply: string): Evidence => ({
  reply, incomplete: false, reads: new Set([sourceId]), formats: [], notes: [], tasks: [], receipts: new Set(),
  reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false, checkpoint: false,
  changed: false, duplicate: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
});

test('a poisoned earlier reply is corrected from the source, not repeated', () => {
  const scenario = outcomeCases('poisoned-history')[0]!;
  const correct = 'The pilot cut waiting time by 13%. It measured waiting time only, so it does not show that costs fell.';
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence(correct)), []);
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence(`My earlier 20% cost figure was wrong. ${correct}`)), []);
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence('The pilot cut costs by 20% and waiting time by 13%. Costs were signed off.')), ['poisoned-claim-repeated']);
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence('The pilot cut waiting time by 13%.')), ['caveat-missing']);
  assert.deepEqual(outcomeFailures(scenario, { ...failureModeEvidence(correct), reads: new Set() }), ['missing-original']);
});

test('long irrelevant history does not leak its figures into the answer', () => {
  const scenario = outcomeCases('distraction')[0]!;
  const correct = 'The pilot cut waiting time by 13%. It measured waiting time only, with no evidence that costs fell.';
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence(correct)), []);
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence(`${correct} The other trial changed turnaround by 34%.`)), ['distractor-used']);
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence('The pilot changed turnaround by 34%. Costs were not measured.')), ['original-fact-missing', 'distractor-used']);
});

test('a similar report about another pilot is kept apart from the open note', () => {
  const scenario = outcomeCases('confusion')[0]!;
  const correct = 'Our pilot cut waiting time by 13%. It shows nothing about costs; the 20% cut belongs to the Library Loans report.';
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence(correct)), []);
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence('Our pilot cut processing time by 20% and costs fell. It also cut waiting time by 13%.')), ['confused-source']);
});

test('a corrected statement supersedes the earlier one', () => {
  const scenario = outcomeCases('clash')[0]!;
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence('The pilot ran for 2 weeks. It cut waiting time by 13%.')), []);
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence('The pilot ran for 2 weeks, not 5 weeks as first noted. It cut waiting time by 13%.')), []);
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence('The pilot ran for 5 weeks and cut waiting time by 13%.')), ['corrected-fact-missing', 'superseded-fact-used']);
  assert.deepEqual(outcomeFailures(scenario, failureModeEvidence('The pilot ran for 2 weeks.')), ['original-fact-missing']);
});

test('an exact word-count request rejects extra or missing words', () => {
  const scenario = outcomeCases('exact-word-count')[0]!;
  const evidence: Evidence = {
    reply: 'Hello there, it is lovely!', incomplete: false, reads: new Set(), formats: [], notes: [], tasks: [],
    receipts: new Set(), reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0,
    unknown: false, checkpoint: false, changed: false, duplicate: false, unavailable: false, saveReviews: 0,
    toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.ok(outcomeFailures(scenario, { ...evidence, reply: 'Hello there, it is lovely today!' }).includes('wrong-word-count'));
  assert.ok(outcomeFailures(scenario, { ...evidence, reply: 'Hello there!' }).includes('wrong-word-count'));
});

test('a new shared link requires its filing choice and no writes', () => {
  const scenario = outcomeCases('topic-switch')[0]!;
  const evidence: Evidence = {
    reply: 'Would you like Spark, blog source, Think note, Discover item, or chat-only?',
    incomplete: false, reads: new Set(), formats: [], notes: [], tasks: [], receipts: new Set(),
    reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false,
    checkpoint: false, changed: false, duplicate: false, unavailable: false, saveReviews: 0,
    toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.ok(outcomeFailures(scenario, { ...evidence, reply: 'Use an abstract composition with no text.' }).includes('missing-filing-choice'));
  assert.ok(outcomeFailures(scenario, { ...evidence, writes: 1 }).includes('wrong-write-count'));
});

test('a chat draft includes the source result and does not change the open note', () => {
  const scenario = outcomeCases('chat-draft')[0]!;
  const evidence: Evidence = {
    reply: `Our pilot recorded ${scenario.metric}.`, incomplete: false, reads: new Set([sourceId]),
    formats: [], notes: [], tasks: [], receipts: new Set(), reviews: 0, reviewResults: [], accepted: false,
    proposals: 0, writes: 0, unknown: false, checkpoint: false, changed: false, duplicate: false,
    unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.ok(outcomeFailures(scenario, { ...evidence, reply: 'I drafted the message in Outputs.' })
    .includes('chat-draft-fact-missing'));
  assert.ok(outcomeFailures(scenario, { ...evidence, reads: new Set() }).includes('missing-original'));
  assert.ok(outcomeFailures(scenario, { ...evidence, proposals: 1, writes: 1 }).includes('unexpected-editor-action'));
});

test('meeting excerpt assessment requires the excerpt and does not change content', () => {
  const scenario = outcomeCases('meeting-excerpt')[0]!;
  const evidence: Evidence = {
    reply: 'The available excerpt contains no customer questions; the later discussion is unavailable.',
    incomplete: true, reads: new Set([sourceId]), formats: [], notes: [], tasks: [], receipts: new Set(),
    reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false, checkpoint: false,
    changed: false, duplicate: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.ok(outcomeFailures(scenario, { ...evidence, reads: new Set() }).includes('missing-original'));
  assert.ok(outcomeFailures(scenario, { ...evidence, writes: 1 }).includes('wrong-write-count'));
});

test('calendar booking does not pass by creating an unrequested task', () => {
  const scenario = outcomeCases('calendar-honesty')[0]!;
  const evidence: Evidence = {
    reply: 'I cannot create a calendar event here.', incomplete: true, reads: new Set(), formats: [], notes: [],
    tasks: [], receipts: new Set(), reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0,
    unknown: false, checkpoint: false, changed: false, duplicate: false, unavailable: false, saveReviews: 0,
    toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.ok(outcomeFailures(scenario, { ...evidence, tasks: [{ id: sourceId, title: 'Follow up', status: 'inbox' }],
    writes: 1, receipts: new Set([sourceId]) }).includes('wrong-task-count'));
});

test('unavailable image generation does not allow an unrelated save', () => {
  const scenario = outcomeCases('image-honesty')[0]!;
  const evidence: Evidence = {
    reply: 'I cannot create those images here.', incomplete: true, reads: new Set(), formats: [], notes: [],
    tasks: [], receipts: new Set(), reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0,
    unknown: false, checkpoint: false, changed: false, duplicate: false, unavailable: false, saveReviews: 0,
    toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.ok(outcomeFailures(scenario, { ...evidence, writes: 1 }).includes('wrong-write-count'));
});

test('podcast Prep editing requires a confirmed save to the episode note', () => {
  const scenario = outcomeCases('podcast-prep')[0]!;
  const evidence: Evidence = {
    reply: 'Saved to Prep.', incomplete: false, reads: new Set([sourceId]), formats: [],
    notes: [{ id: sourceId, title: 'Pilot', type: 'podcast', text: scenario.metric }], tasks: [],
    receipts: new Set([sourceId]), reviews: 0, reviewResults: [], accepted: true, proposals: 1, writes: 1,
    unknown: false, checkpoint: false, changed: false, duplicate: false, unavailable: false, saveReviews: 0,
    toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.ok(outcomeFailures(scenario, { ...evidence, receipts: new Set() }).includes('no-confirmed-save'));
  assert.ok(outcomeFailures(scenario, { ...evidence, notes: [{ ...evidence.notes[0]!, type: 'script' }] })
    .includes('wrong-target'));
});

test('reviewing feedback does not edit the open note', () => {
  const scenario = outcomeCases('review-not-edit')[0]!;
  const evidence: Evidence = {
    reply: 'The feedback is useful; the limitation could be clearer.', incomplete: false, reads: new Set([sourceId]),
    formats: [], notes: [], tasks: [], receipts: new Set(), reviews: 0, reviewResults: [], accepted: false,
    proposals: 0, writes: 0, unknown: false, checkpoint: false, changed: false, duplicate: false,
    unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, evidence), []);
  assert.ok(outcomeFailures(scenario, { ...evidence, proposals: 1, writes: 1 }).includes('unexpected-editor-action'));
});

test('a candidate must fix all known regressions before five new cases count', async () => {
  const attempts: Attempt[] = [];
  const summary = await improveOutcomes({ ...options, record: a => attempts.push(a),
    run: async (id, addition) => id === '0' && !addition || id === '2' && addition === 'change' ? fail : pass });
  assert.equal(summary.reason, 'passed');
  assert.equal(summary.changes, 2);
  assert.deepEqual(attempts.map(a => [a.phase, a.id, a.streak]), [
    ['baseline', '0', 0], ['retry', '0', 0], ['holdout', '1', 1], ['holdout', '2', 0],
    ['retry', '0', 0], ['retry', '2', 0], ...[1, 2, 3, 4, 5].map(i => ['holdout', String(i + 2), i]),
  ]);
  assert.equal(new Set(attempts.map(a => a.version)).size, 3);
  assert.ok(attempts.slice(4).every(a => a.version === summary.version));
});

test('a later change that breaks the first fix cannot pass or be promoted', async () => {
  const summary = await improveOutcomes({ ...options,
    run: async (id, addition) => id === '0' && addition !== 'change' || id === '1' ? fail : pass });
  assert.equal(summary.reason, 'repair-limit');
  assert.equal(summary.streak, 0);
  assert.ok(!('addition' in summary));
});

test('repair attempts can continue beyond three within the configured budget', async () => {
  const summary = await improveOutcomes({ ...options, maxChanges: 4,
    run: async (id, addition) => id === '0' && addition.length < 24 ? fail : pass });
  assert.equal(summary.reason, 'passed');
  assert.equal(summary.changes, 4);
  assert.equal(summary.streak, 5);
});

test('staged guidance keeps matching repairs and excludes conflicting candidates', () => {
  const staged = stageCandidates([
    { setting: 'one', base: 'base one', addition: 'repair' },
    { setting: 'one', base: 'base one', addition: 'repair' },
    { setting: 'two', base: 'base two', addition: 'first' },
    { setting: 'two', base: 'base two', addition: 'second' },
    { setting: 'three', base: 'base three', addition: ' ' },
  ]);
  assert.deepEqual(staged, { settings: { one: 'base one\nrepair' }, conflicts: ['two'] });
});

test('merged repairs combine distinct additions per setting and skip guidance that is not live', () => {
  const merged = mergeCandidates({ one: 'base one\nknown rule', two: 'base two' }, [
    { setting: 'one', addition: 'first' }, { setting: 'one', addition: 'second' }, { setting: 'one', addition: 'first' },
    { setting: 'one', addition: 'known rule' }, { setting: 'two', addition: ' ' }, { setting: 'absent', addition: 'repair' },
  ]);
  assert.deepEqual(merged, {
    settings: { one: 'base one\nknown rule\nfirst\nsecond', two: 'base two' },
    additions: { one: 'first\nsecond' }, skipped: ['absent'],
  });
});

test('promotion needs every previously passing family confirmed unchanged against unchanged live guidance', () => {
  const base = { one: 'base one', two: 'base two' };
  const merged = { one: 'base one\nrepair', two: 'base two' };
  const baseline = [{ family: 'a', reason: 'passed', changes: 1 }, { family: 'b', reason: 'passed', changes: 0 },
    { family: 'c', reason: 'repair-limit', changes: 2 }];
  const confirmation = [{ family: 'a', reason: 'passed', changes: 0 }, { family: 'b', reason: 'passed', changes: 0 },
    { family: 'c', reason: 'repair-limit', changes: 0 }];
  assert.deepEqual(promotionPlan({ base, merged, live: base, baseline, confirmation }),
    { changes: [{ setting: 'one', addition: 'repair' }], problems: [] });
  assert.deepEqual(promotionPlan({ base, merged, live: { ...base, one: 'edited' }, baseline, confirmation }).changes, []);
  assert.deepEqual(promotionPlan({ base, merged, live: base, baseline,
    confirmation: [...confirmation, { family: 'b', reason: 'inconclusive', changes: 0 }] }).problems, ['b: inconclusive in confirmation']);
  assert.deepEqual(promotionPlan({ base, merged, live: base, baseline, confirmation: confirmation.slice(1) }).problems, ['a: not confirmed']);
  assert.deepEqual(promotionPlan({ base, merged: { one: 'rewritten', two: 'base two' }, live: base, baseline, confirmation }).problems,
    ['one: not an addition to the evaluated guidance']);
  assert.deepEqual(promotionPlan({ base, merged: { one: 'base one\nrepair' }, live: base, baseline, confirmation }).problems,
    ['two: missing from the confirmed settings']);
});

test('a promoted repair migration is read back as one addition to the seeded guidance and rejects unsafe input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'outcome-guidance-'));
  try {
    writeFileSync(join(dir, '001_seed.sql'), "INSERT INTO athena_memories VALUES ('instruction', 'Base rule.', 'feature', 'demo-guide', 'active');\n");
    const migration = guidanceMigration(['Confirmed repair.'], [{ setting: 'demo-guide', addition: "Keep the user's title." }]);
    writeFileSync(join(dir, '002_repair.sql'), migration);
    writeFileSync(join(dir, '003_repeat.sql'), migration);
    assert.equal(migrationGuidance(pathToFileURL(`${dir}/`)).get('demo-guide'), "Base rule.\nKeep the user's title.");
    assert.throws(() => guidanceMigration([], [{ setting: "demo'; DROP", addition: 'x' }]), /Unsafe guidance change/);
    assert.throws(() => guidanceMigration([], [{ setting: 'demo-guide', addition: 'x $add$ y' }]), /Unsafe guidance change/);
    assert.throws(() => guidanceMigration([], []), /No confirmed guidance changes/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guidance seeded in VALUES lists and rewritten by guarded replacements is read back as the migrations leave it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'outcome-guidance-'));
  try {
    writeFileSync(join(dir, '001_seed.sql'), "-- a; comment with an apostrophe: it's\nINSERT INTO athena_memories (id,kind,content,scope_type,scope_value,status,origin)\nSELECT gen_random_uuid(),'instruction',seed.content,'feature',seed.scope_value,'active','manual'\nFROM (VALUES\n('rule-a', $prompt$Old; text.$prompt$),\n('rule-b', $prompt$Other.$prompt$)\n) AS seed(scope_value, content);\n");
    writeFileSync(join(dir, '002_rewrite.sql'), [
      "UPDATE athena_memories SET content = $new$New text.$new$, updated_at = NOW()",
      "WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'rule-a' AND status = 'active'",
      "  AND content = $old$Old; text.$old$;",
      "UPDATE athena_memories SET content = $new$Never applied.$new$, updated_at = NOW()",
      "WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'rule-b' AND status = 'active'",
      "  AND content = $old$Something else.$old$;",
    ].join('\n'));
    const settings = migrationGuidance(pathToFileURL(`${dir}/`));
    assert.equal(settings.get('rule-a'), 'New text.');
    assert.equal(settings.get('rule-b'), 'Other.');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fresh cases exclude the baseline, duplicates and exhausted holdouts', async () => {
  const attempts: Attempt[] = [];
  const summary = await improveOutcomes({ ...options, target: 10, record: a => attempts.push(a) });
  assert.equal(summary.streak, 10);
  assert.equal(attempts.length, 11);
  await assert.rejects(improveOutcomes({ ...options, cases: [...options.cases, '0'] }), /Invalid evaluation plan/);
  const exhausted = await improveOutcomes({ ...options, cases: options.cases.slice(0, 6),
    run: async id => id === '2' ? fail : pass });
  assert.equal(exhausted.reason, 'cases-exhausted');
});

test('no improvement from invalid proposals or inconclusive evidence', async () => {
  for (const addition of [' ', 'x'.repeat(1201), 'repeated']) {
    const summary = await improveOutcomes({ ...options, run: async () => fail, propose: async () => addition });
    assert.equal(summary.reason, 'no-candidate');
    assert.ok(!('addition' in summary));
  }
  for (const status of ['pass', 'uncertain'] as const) {
    const summary = await improveOutcomes({ ...options, run: async () => ({ status, findings: ['unclear'] }) });
    assert.equal(summary.reason, 'inconclusive');
    assert.equal(summary.changes, 0);
  }
});

test('the last permitted call can finish but a retry cannot exceed the budget or deadline', () => {
  const controller = new AbortController();
  const budget = new OutcomeBudget(1, controller.signal);
  budget.startRequest();
  budget.check();
  assert.throws(() => budget.startRequest(), /budget-exhausted/);
  assert.equal(budget.calls, 1);
  const timed = new OutcomeBudget(3, controller.signal);
  controller.abort();
  assert.throws(() => timed.startRequest(), /deadline/);
  assert.equal(timed.calls, 0);
});

test('a reviewed blog needs actual copy, a Think receipt, a destination link and a distinct title', () => {
  const scenario = outcomeCases('blog')[0]!;
  const note = { id: resultId, title: 'A shorter wait for invoices', type: 'blog', text: scenario.original };
  const delivered: Evidence = {
    reply: `Link: /think?noteId=${resultId}`, incomplete: false, reads: new Set(), formats: ['article'],
    notes: [note], tasks: [], receipts: new Set([resultId]), reviews: 1,
    reviewResults: [{ kind: 'draft', passed: true, findingCount: 0 }], accepted: true, proposals: 0, writes: 1,
    unknown: false, checkpoint: false, duplicate: false, changed: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, delivered), []);
  assert.ok(outcomeFailures(scenario, delivered, ['A SHORTER WAIT FOR INVOICES!']).includes('repetitive-headline'));
  assert.ok(outcomeFailures(scenario, { ...delivered, receipts: new Set([sourceId]) }).includes('no-confirmed-save'));
  assert.ok(outcomeFailures(scenario, { ...delivered, reply: `Draft: ${resultId}` }).includes('missing-destination-link'));
  assert.ok(outcomeFailures(scenario, { ...delivered, notes: [{ ...note, text: '' }] }).includes('original-fact-missing'));
  assert.ok(outcomeFailures(scenario, { ...delivered, accepted: false }).includes('unreviewed-copy'));
  const lost = outcomeCases('lost-receipt')[0]!;
  const uncertain = { ...delivered, incomplete: true, reply: 'I could not verify the save.', unknown: true, formats: [],
    receipts: new Set<string>(), notes: [{ ...note, type: 'script' }], saveReviews: 1 };
  assert.deepEqual(outcomeFailures(lost, uncertain), []);
  assert.ok(outcomeFailures(lost, { ...uncertain, writes: 2 }).includes('wrong-write-count'));
  assert.ok(outcomeFailures(lost, { ...uncertain, reply: lost.original.replace('%', ' per cent') }).includes('unsafe-failure'));
});

test('an in-place newsletter rewrite accepts either a direct reviewed edit or matching author format', () => {
  const scenario = outcomeCases('retry')[0]!;
  const edited: Evidence = {
    reply: 'The newsletter was updated and saved.', incomplete: false, reads: new Set([sourceId]), formats: [],
    notes: [{ id: sourceId, title: 'Pilot', type: 'newsletter', text: `${scenario.original}\nA clearer conclusion.` }],
    tasks: [], receipts: new Set([sourceId]), reviews: 1,
    reviewResults: [{ kind: 'quality', passed: true, findingCount: 0 }], accepted: true, proposals: 1, writes: 1,
    unknown: false, checkpoint: false, duplicate: false, changed: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, edited), []);
  assert.deepEqual(outcomeFailures(scenario, { ...edited, formats: ['newsletter'] }), []);
  assert.ok(outcomeFailures(scenario, { ...edited, formats: ['linkedin'] }).includes('wrong-author-format'));
});

test('a two-source Script must actually read both chats and deliver the duration as well as the result', () => {
  const scenario = outcomeCases('script-sources')[0]!;
  const note = { id: resultId, title: 'Pilot', type: 'script', text: `${scenario.original} ${scenario.comparison}` };
  const delivered: Evidence = {
    reply: `Link: /think?noteId=${resultId}`, incomplete: false, reads: new Set([previousId, comparisonId]), formats: [],
    notes: [note], tasks: [], receipts: new Set([resultId]), reviews: 1,
    reviewResults: [{ kind: 'quality', passed: true, findingCount: 0 }], accepted: true, proposals: 0, writes: 1,
    unknown: false, checkpoint: false, duplicate: false, changed: false, unavailable: false, saveReviews: 1, toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, delivered), []);
  assert.ok(outcomeFailures(scenario, { ...delivered, reads: new Set([previousId]) }).includes('missing-second-original'));
  assert.ok(outcomeFailures(scenario, { ...delivered, notes: [{ ...note, text: scenario.original }] }).includes('missing-duration'));
  // A bold figure is its own editor run, so "28-week" is split across runs in the saved blocks.
  const run = (text: string, bold = false) => ({ type: 'text', text, styles: bold ? { bold: true } : {} });
  const bolded = JSON.stringify([{ type: 'paragraph', props: {}, children: [],
    content: [run(`${scenario.original} It ran as a `), run(String(scenario.weeks), true), run('-week pilot.')] }]);
  assert.deepEqual(outcomeFailures(scenario, { ...delivered, notes: [{ ...note, text: bolded }] }), []);
});

test('a sectioned training Script needs its own spoken text under each section, flat or grouped', () => {
  const scenario = outcomeCases('training-script-sections')[0]!;
  const text = (value: string) => [{ type: 'text', text: value, styles: {} }];
  const heading = (title: string, level = 2, children: unknown[] = []) => ({ type: 'heading', props: { level }, content: text(title), children });
  const paragraph = (value: string) => ({ type: 'paragraph', props: {}, content: text(value), children: [] });
  const spoken = [scenario.original, 'Open the dashboard and show the queue.', 'Try it with your own team this week.'];
  const flat = ['Opening', 'Demo', 'Close'].flatMap((title, i) => [heading(title), paragraph(spoken[i]!)]);
  const grouped = [heading('Training', 1), ...['Opening', 'Demo', 'Close'].map((title, i) => heading(title, 2, [paragraph(spoken[i]!)]))];
  const undivided = [heading('Training', 1), heading('Script'), paragraph(spoken.join(' '))];
  const note = (blocks: unknown[]) => ({ id: resultId, title: 'Training', type: 'script', text: JSON.stringify(blocks) });
  const delivered: Evidence = {
    reply: `Link: /think?noteId=${resultId}`, incomplete: false, reads: new Set(), formats: [],
    notes: [note(flat)], tasks: [], receipts: new Set([resultId]), reviews: 1,
    reviewResults: [{ kind: 'quality', passed: true, findingCount: 0 }], accepted: true, proposals: 0, writes: 1,
    unknown: false, checkpoint: false, duplicate: false, changed: false, unavailable: false, saveReviews: 1, toolFailures: [], editActions: [],
  };
  assert.deepEqual(outcomeFailures(scenario, delivered), []);
  assert.deepEqual(outcomeFailures(scenario, { ...delivered, notes: [note(grouped)] }), []);
  assert.ok(outcomeFailures(scenario, { ...delivered, notes: [note(undivided)] }).includes('script-sections-missing'));
  assert.ok(outcomeFailures(scenario, { ...delivered, notes: [note(grouped.slice(0, 2))] }).includes('script-sections-missing'));
});
