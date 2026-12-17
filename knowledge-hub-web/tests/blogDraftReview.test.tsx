import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import React from 'react';
import ReactDOM from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BlogDraftEditor } from '../src/components/discover/BlogPublishModal';
import { blogJobPollInterval, blogTeamNotice, blogTeamWorking } from '../src/components/discover/blogReviewState';
import type { AssignmentState, AssignmentSummary } from '../src/types/agentJobs';

const assignment = (status: AssignmentState, momus = true): AssignmentSummary => ({
  id: 'd99689b8-8b32-4a74-84e3-701d5ef3c0d9', subjectType: 'discover-article', subjectId: 'discover:fixture', title: 'Source',
  status, readiness: status === 'completed' ? 'ready' : 'pending', revision: 4, reason: null,
  currentStep: status === 'running' && momus ? { key: 'recheck', role: 'momus', name: 'Momus', title: 'Critic', profile: 'review' } : null,
  resultUrl: '?blogJob=job', callsUsed: '1', tokensUsed: '1', deadline: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z', finishedAt: status === 'completed' ? '2026-01-01T00:01:00.000Z' : null,
});

const draft = { title: 'Title', excerpt: 'Excerpt', summary: 'Summary', content: '<p>Draft.</p>',
  keyTakeaways: [], categories: [], tags: [], postType: 'quick' as const, sourceUrl: null };
const signature = JSON.stringify([draft.postType, draft.title, draft.excerpt, draft.summary, draft.content, draft.keyTakeaways, draft.categories, draft.tags]);

// What the workforce stores after a step that is not the critic: a placeholder, not a verdict.
const provisional = {
  url: '?blogJob=job', subjectId: 'discover:fixture', draft, workforceAssignmentId: 'd99689b8-8b32-4a74-84e3-701d5ef3c0d9',
  verification: { verified: false, issues: ['Independent verification is not complete.'] },
  workflow: { originalAvailable: true, remediationUsed: true, stages: [] },
};
// What the same job holds once the recheck has finished.
const finished = {
  ...provisional, verifiedSignature: signature, verification: { verified: true, issues: [] },
  workflow: { originalAvailable: true, remediationUsed: true, stages: [{
    stage: 'editorialReview' as const, at: '2026-01-01', result: { verified: true, issues: [], majorRisks: [] },
  }] },
};

function render(initial: React.ComponentProps<typeof BlogDraftEditor>['initial'], team: AssignmentSummary | null): string {
  const client = new QueryClient();
  client.setQueryData(['blog-categories'], []);
  const document = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { value: { body: {} }, configurable: true });
  const portal = mock.method(ReactDOM, 'createPortal', (children: React.ReactNode) => children);
  try {
    return renderToStaticMarkup(<QueryClientProvider client={client}>
      <BlogDraftEditor itemId="fixture" title="Source" jobId="job" onClose={() => {}} initial={initial} team={team} />
    </QueryClientProvider>);
  } finally {
    portal.mock.restore(); client.clear();
    if (document) Object.defineProperty(globalThis, 'document', document);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

function disabled(html: string, label: string): boolean {
  const button = [...html.matchAll(/<button\b([^>]*)>((?:(?!<\/button>)[\s\S])*)<\/button>/g)].find(match => match[2]!.includes(label));
  assert.ok(button, `${label} button is rendered`);
  return /\bdisabled\b/.test(button[1]!);
}

test('PROOF: the draft job is followed for as long as the team works, even though its own row is already done', () => {
  assert.equal(blogJobPollInterval('done', assignment('running')), 3000);
  assert.equal(blogJobPollInterval('done', assignment('queued')), 3000);
  assert.equal(blogJobPollInterval('running', null), 5000);
  assert.equal(blogJobPollInterval('queued', assignment('completed')), 5000);
});

test('PROOF: polling stops once the team has finished or is paused, and when no assignment is known', () => {
  for (const state of ['completed', 'failed', 'cancelled', 'waiting', 'superseded'] as const) {
    assert.equal(blogJobPollInterval('done', assignment(state)), false, state);
    assert.equal(blogTeamWorking(assignment(state)), null, state);
  }
  assert.equal(blogJobPollInterval('done', null), false);
  assert.equal(blogJobPollInterval(undefined, undefined), false);
});

test('PROOF: the team notice names the working role and says he can publish without waiting', () => {
  assert.equal(blogTeamNotice(assignment('running')),
    "Athena's team is still working on this draft (Momus: Critic). You can publish now; that stops the review.");
  assert.equal(blogTeamNotice(assignment('queued')),
    "Athena's team is still working on this draft. You can publish now; that stops the review.");
});

test('PROOF: a provisional placeholder is never shown as a failed review while the team is still working', () => {
  const html = render(provisional, assignment('running'));
  assert.match(html, /Athena&#x27;s team is still working on this draft \(Momus: Critic\)/);
  assert.doesNotMatch(html, /The review has not passed for this draft/);
  assert.doesNotMatch(html, /Independent verification is not complete/);
  assert.equal(disabled(html, 'Recheck draft'), true);
  assert.equal(disabled(html, 'Publish live'), false, 'Publish live is never disabled');
  assert.doesNotMatch(html, /Save as draft/);
  assert.match(html, /Delete<\/button>/);
});

test('PROOF: a finished review is ready; Publish live stays enabled while other actions wait for editor protection', () => {
  const html = render(finished, null);
  assert.match(html, /Ready to send/);
  assert.doesNotMatch(html, /still working on this draft/);
  assert.equal(disabled(html, 'Publish live'), false);
  assert.equal(disabled(html, 'Delete'), true);
});

test('PROOF: Publish live stays enabled while the team is still working; the notice says publishing stops the review', () => {
  const html = render(finished, assignment('running'));
  assert.match(html, /still working on this draft/);
  assert.match(html, /You can publish now; that stops the review/);
  assert.equal(disabled(html, 'Publish live'), false);
  assert.equal(disabled(html, 'Delete'), true);
});

test('PROOF: a finished review that still has issues shows its real reasons and leaves Publish live enabled', () => {
  const html = render({ ...provisional, verification: { verified: false, issues: ['A claim is unsupported.'] } }, assignment('completed'));
  assert.match(html, /The review has not passed for this draft\. You can still publish/);
  assert.match(html, /A claim is unsupported/);
  assert.doesNotMatch(html, /still working on this draft/);
  assert.equal(disabled(html, 'Publish live'), false);
  assert.equal(disabled(html, 'Recheck draft'), true);
});
