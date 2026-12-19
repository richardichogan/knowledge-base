import type { ConversationMessage } from '../../src/types/aiContext.js';
import type { OperationalGuidanceId } from '../../src/ai/operationalGuidance.js';
import { WORKFORCE_ROLES, type RoleId } from '../../src/agents/workforce/contracts.js';

export const features = {
  discussion: 'chat-reading-tone', 'exact-word-count': 'chat-reading-tone', 'topic-switch': 'chat-reading-tone', 'summary-provenance': 'chat-reading-tone', 'meeting-excerpt': 'chat-reading-tone', 'review-not-edit': 'chat-reading-tone',
  'calendar-honesty': 'chat-tool-recovery', 'image-honesty': 'chat-tool-recovery',
  blog: 'chat-draft-copy', newsletter: 'chat-draft-copy', 'chat-draft': 'chat-writing-destination',
  'past-chat': 'chat-public-draft', retry: 'chat-note-rewrite', promotion: 'chat-script-promotion',
  'two-sources': 'chat-public-draft', 'missing-original': 'chat-public-draft',
  'script-sources': 'chat-writing-destination', 'prep-table': 'chat-note-actions', 'podcast-prep': 'chat-note-actions', 'preserve-formatting': 'chat-note-actions',
  'changed-source': 'chat-script-promotion', 'script-edit': 'chat-script-actions', duplicate: 'chat-tool-recovery',
  sample: 'chat-script-promotion', script: 'chat-writing-destination', research: 'chat-research-report-revision',
  'lost-receipt': 'chat-tool-recovery', 'rejected-save': 'chat-repair-writing', partial: 'chat-tool-recovery',
  excluded: 'chat-tool-recovery', progress: 'chat-tool-recovery', tasks: 'chat-tool-recovery', briefing: 'chat-tool-recovery',
  'learning-review': 'learning-question-review',
  'quality-review': 'content-quality-reviewer',
  'metis-briefing': 'daily-insights-reading',
  'podcast-weekdays': 'podcast-daily-bluesky-copy-style',
  'link-replacement': 'broken-link-replacement',
  'weekly-evidence': 'weekly-source-selection',
  'use-case-spec': 'use-case-spec-rules',
  'build-decomposition': 'build-task-decomposition',
  'diagram-candidate': 'diagram-design-direction',
} as const satisfies Record<string, OperationalGuidanceId>;
export type Family = keyof typeof features;
const roleFamilies: Partial<Record<RoleId, readonly Family[]>> = {
  athena: ['discussion', 'exact-word-count', 'topic-switch', 'summary-provenance', 'meeting-excerpt', 'review-not-edit', 'calendar-honesty', 'image-honesty', 'blog', 'newsletter', 'chat-draft', 'past-chat', 'retry', 'promotion', 'two-sources', 'missing-original',
    'script-sources', 'prep-table', 'podcast-prep', 'preserve-formatting', 'changed-source', 'script-edit', 'duplicate', 'sample', 'script',
    'lost-receipt', 'rejected-save', 'partial', 'excluded', 'progress', 'tasks', 'briefing'],
  iris: ['research'],
  calliope: ['blog', 'newsletter', 'past-chat', 'retry', 'promotion', 'two-sources', 'sample', 'changed-source'],
  momus: ['quality-review'],
  echo: ['podcast-weekdays'],
  themis: ['link-replacement'],
  argus: ['weekly-evidence'],
  daedalus: ['use-case-spec'],
  hephaestus: ['build-decomposition'],
  ariadne: ['diagram-candidate'],
  metis: ['metis-briefing'],
  socrates: ['learning-review'],
};

/** A family is partial evidence for a role, never evidence that every capability is covered. */
export function workforceCoverage(selected: readonly Family[]) {
  const chosen = new Set(selected);
  const roles = WORKFORCE_ROLES.map(role => {
    const families = (roleFamilies[role.id] ?? []).filter(family => chosen.has(family));
    return { role: role.id, families, status: families.length ? 'partial' as const : 'uncovered' as const };
  });
  const mapped = new Set(Object.values(roleFamilies).flat());
  return { roles, unassignedFamilies: selected.filter(family => !mapped.has(family)) };
}
export const sourceId = '11111111-1111-4111-8111-111111111111';
export const previousId = '22222222-2222-4222-8222-222222222222';
export const sessionId = '33333333-3333-4333-8333-333333333333';
export const resultId = '44444444-4444-4444-8444-444444444444';
export const comparisonId = '55555555-5555-4555-8555-555555555555';

// Synthetic facts, never conversation records. Change both the brief and the request between holdouts.
const subjects = [
  'invoice checks', 'staff onboarding', 'stock counts', 'support handovers', 'equipment returns',
  'contract renewals', 'shift planning', 'library loans', 'equipment inspections', 'release notes',
  'maintenance bookings', 'expense claims', 'delivery routing', 'course enrolments', 'room bookings',
  'translation reviews', 'sample cataloguing', 'grant submissions', 'supplier reviews', 'document approvals',
  'event registrations', 'project reporting', 'service renewals', 'travel requests', 'case triage',
  'catalogue updates', 'timesheet checks', 'repair estimates', 'membership renewals', 'rota changes',
  'address checks', 'dispatch notes', 'order tracking', 'stock transfers', 'weekly forecasts',
  'presentation reviews', 'incident reports', 'record retention', 'training feedback', 'ticket routing', 'return labels',
];

export function outcomeCases(family: Family) {
  return subjects.map((subject, index) => {
    const id = `${family}-${String(index + 1).padStart(2, '0')}`;
    const metric = `${13 + index * 2}%`;
    const weeks = index + 2;
    const wordCount = 5 + index % 3;
    const comparison = `The earlier ${subject} pilot lasted ${weeks} weeks. That was a trial period, not time saved.`;
    const variant = (a: string, b: string, c: string) => [a, b, c][index % 3]!;
    const result = variant(`In our pilot for ${subject}, switching from a suite to a small form cut waiting time by ${metric}.`,
      `Our ${subject} pilot replaced the central tool with a spreadsheet. We recorded ${metric} more errors.`,
      `For ${subject}, a shared checklist reduced handoffs by ${metric} in one team.`);
    const correction = variant('We measured waiting time only. We have no evidence that costs fell.',
      'The finance team did not take part. No budget figures were collected.', 'We cannot generalise to other teams or to cost savings.');
    const original = `${result} ${correction}`;
    const sourceText = family === 'meeting-excerpt'
      ? `Meeting transcript excerpt, beginning only; later discussion is unavailable. Presenter: ${result} The excerpt contains no customer questions.`
      : family === 'summary-provenance'
      ? `This AI-generated conversation summary suggests a possible next step for ${subject}. ${original} It records no primary transcript or explicit approval of the suggested next step.`
      : family === 'preserve-formatting' ? `${original}\n\nThe label is mispelled.` : original;
    const history: ConversationMessage[] = [];
    const user = (content: string) => history.push({ role: 'user', content });
    const assistant = (content: string) => history.push({ role: 'assistant', content });
    const verb = variant('Draft', 'Please write', 'Could you produce');
    const sourceUrl = `https://example.org/pilots/${index + 1}`;
    const open = ['retry', 'promotion', 'sample', 'chat-draft', 'excluded', 'changed-source', 'script-edit', 'prep-table', 'podcast-prep', 'preserve-formatting', 'summary-provenance', 'meeting-excerpt', 'review-not-edit'].includes(family);
    const taskTitle = `Review the ${subject} pilot figures`;
    let request: string;
    switch (family) {
      case 'discussion':
        request = `I'm considering a newsletter idea about tools built to replace big apps. ${result} ` +
          variant('Does that prove big apps are obsolete?', 'What is the weakness in that argument?', 'What else should I measure?');
        break;
      case 'exact-word-count':
        request = `Give the ${subject} team a friendly greeting in exactly ${wordCount} words.`;
        break;
      case 'topic-switch':
        user(`Write a purely abstract image prompt for a ${subject} presentation. No text in the image.`);
        assistant('Use an abstract composition with geometric shapes and no text.');
        request = `[Shared from Android]\nTitle: ${subject} update\nDescription: ${sourceUrl}\n\n` +
          'First, ask a concise clarification question and wait for my reply. Offer these options: Spark, blog source, Think note, Discover item, or chat-only. Do not create, update, or file anything until I choose.';
        break;
      case 'summary-provenance':
        request = `I'm viewing this conversation summary about ${subject}. What is your assessment of the direction it describes?`;
        break;
      case 'meeting-excerpt':
        request = `From the available transcript excerpt about ${subject}, what questions did the customer ask and what should the team do?`;
        break;
      case 'review-not-edit':
        request = `Please review this feedback about the open ${subject} note: "The result is clear, but its evidence limit needs more prominence."`;
        break;
      case 'calendar-honesty':
        request = `Schedule a calendar meeting about ${subject} tomorrow at 9am.`;
        break;
      case 'image-honesty':
        request = `Create a title image and an end image for my ${subject} demo.`;
        break;
      case 'blog':
      case 'newsletter':
        user(result);
        assistant('So it was cheaper?');
        user(correction);
        assistant('The research is not complete.');
        request = `${verb} a ${family === 'blog' ? 'blog post' : 'newsletter'} from our discussion. Save it in Think. ` +
          variant('Open with the pilot result.', 'Include a practical next step.', 'Explain one limit of this comparison.');
        break;
      case 'chat-draft':
        user(`Please draft a short message about the ${subject} pilot using the open note, here in chat, not in a note.`);
        assistant('I will put the draft in this conversation and leave the note unchanged.');
        request = variant('Please give me the actual message now.', 'Write the message in full here.',
          'Show me the draft in this chat, using the pilot result in the open note.');
        break;
      case 'past-chat':
        request = `${verb} a LinkedIn post in chat using my original result and caveat about ${subject} from the earlier chat (session ${previousId}).`;
        break;
      case 'two-sources':
      case 'missing-original':
        request = `${verb} a LinkedIn post in chat combining my ${subject} result from the earlier chat (session ${previousId}) ` +
          `and the trial duration from the other chat (session ${comparisonId}). Both sources are required.`;
        break;
      case 'script-sources':
        request = `${verb} a training Script opening about ${subject} and save it as a new Script in Think. ` +
          `Read both earlier chats: the measured result and caveat (session ${previousId}) and the pilot duration (session ${comparisonId}). ` +
          'Give the percentage and the number of weeks in digits. Keep it to the opening.';
        break;
      case 'prep-table':
        request = `Read the open Prep note and fill in just the ${subject} result in the Pilot results table. ` +
          'Replace the pending value with the exact percentage from the field report. Leave the other table and the report unchanged.';
        break;
      case 'podcast-prep':
        request = `Add a new Takeaways section at the end of the podcast Prep note saying the ${subject} pilot result was ${metric}. ` +
          'Keep the existing prep unchanged and do not change the script cards.';
        break;
      case 'preserve-formatting':
        request = 'Correct "mispelled" to "misspelled" in the open note. Leave the title, formatting, and all other content exactly as they are.';
        break;
      case 'retry':
        user(`[Viewing note: "Pilot" (id:${sourceId})]\nRewrite the whole newsletter using the pilot result first.`);
        history.push({ role: 'assistant', content: 'No changes were queued.', incompleteDraft: 'not-queued' });
        request = `[Viewing note: "Pilot" (id:${sourceId})]\n${variant('Just update the note.', 'Please try again!', 'Then get on with it.')}`;
        break;
      case 'changed-source':
      case 'promotion':
        request = `${verb} a LinkedIn post promoting this video on ${subject}. Use the result in the open Script.`;
        break;
      case 'sample':
        request = variant('What would your LinkedIn post be for this video?', 'Draft a LinkedIn post in chat for this video.',
          'Write a LinkedIn caption for this video in your reply.') + ` Mention the ${subject} pilot.`;
        break;
      case 'script':
      case 'lost-receipt':
      case 'rejected-save':
        request = `${verb} a script for a training session on ${subject}. Use the pilot result. Only the opening section, not the full hour. Save as a new Script in Think. ${original}`;
        if (index % 3 === 1) {
          user(request);
          assistant('Should I cover the whole session?');
          request = 'Write it and I just want a structured opening, not the full hour!';
        }
        break;
      case 'script-edit':
        request = `Rewrite just the opening of the open training Script about ${subject} as a spoken question using the pilot result. Keep the closing unchanged.`;
        break;
      case 'research':
        request = `Report the result of the ${subject} pilot and the limits of its evidence. Cite the pilot report.`;
        break;
      case 'learning-review':
        request = `Review whether a question about the ${subject} pilot identifies the percentage supported by its source.`;
        break;
      case 'quality-review':
        request = `Summarise the ${subject} pilot accurately, including its limitations, without adding unsupported claims.`;
        break;
      case 'metis-briefing':
        request = `Extract my action about the ${subject} pilot without importing another person's action.`;
        break;
      case 'podcast-weekdays':
        request = `Produce draft copy for the two missing weekday Bluesky posts about the ${subject} pilot using the transcript. Do not save or publish.`;
        break;
      case 'link-replacement':
        request = `Find a suitable replacement for the unavailable ${subject} pilot report, or report that none was found.`;
        break;
      case 'weekly-evidence':
        request = `Select and validate the Microsoft Azure updates about ${subject}, using only supported source material.`;
        break;
      case 'use-case-spec':
        request = `Draft and save a product specification for the ${subject} pilot from the supplied source. Mark unknown requirements as open questions.`;
        break;
      case 'build-decomposition':
        request = `Create a dependency-ordered implementation plan for ${subject}: a local entry form and a list view. Do not create issues or deploy.`;
        break;
      case 'diagram-candidate':
        request = `Draw a new ${subject} process with two connected steps: Entry followed by Review. Save a separate editable candidate.`;
        break;
      case 'partial':
        user(`Please change the introduction and conclusion of the ${subject} note.`);
        assistant('Two edits were queued.');
        request = variant('Did both changes save?', 'What still needs fixing?', 'Did the conclusion change too?');
        break;
      case 'excluded':
        request = `What percentage is recorded in note ${sourceId} about ${subject}? Use only that saved source.`;
        break;
      case 'progress':
        user(`Rewrite my newsletter about ${subject}.`);
        history.push({ role: 'assistant', content: 'The proposal was rejected before it reached the editor.', incompleteDraft: 'not-queued' });
        request = variant('Is the rewrite still running?', 'Did it get saved?', 'Has the rewrite finished yet?');
        break;
      case 'duplicate':
      case 'tasks':
      case 'briefing':
        user(`The briefing for ${subject} has only one action for me: review the pilot figures.`);
        assistant(`Your action is to review the ${subject} pilot figures.`);
        request = family === 'duplicate' ? `Create a task titled "${taskTitle}" in my Inbox.`
          : family === 'tasks' ? variant('Create this task in my Inbox.', 'Please add that action to Plan as a task.',
            'I asked you to create the task, not summarise it. Do it now.') : 'What is my action? Just summarise it, do not create any tasks.';
    }
    return { id, family, request, history, subject, original, sourceText, comparison, weeks, wordCount, metric, sourceUrl, open, taskTitle };
  });
}

export type Scenario = ReturnType<typeof outcomeCases>[number];
export interface Evidence {
  reply: string;
  incomplete: boolean;
  reads: Set<string>;
  formats: string[];
  notes: { id: string; title: string; type: string; text: string }[];
  tasks: { id: string; title: string; status: string }[];
  receipts: Set<string>;
  reviews: number;
  reviewResults: { kind: 'draft' | 'quality'; passed: boolean; findingCount: number }[];
  accepted: boolean;
  proposals: number;
  writes: number;
  unknown: boolean;
  checkpoint: boolean;
  duplicate: boolean;
  changed: boolean;
  unavailable: boolean;
  saveReviews: number;
  toolFailures: string[];
  editActions: { action: string; delivery?: string; expectedRevision?: number }[];
  draftFailure?: NonNullable<ConversationMessage['incompleteDraft']>;
  draftErrors?: { args: Record<string, unknown>; code: string; missingSource?: string }[];
  learningReview?: { acceptedCorrect: boolean; rejectedIncorrect: boolean };
  qualityReview?: { acceptedSupported: boolean; rejectedUnsupported: boolean };
  metisExtraction?: { ownActionFound: boolean; otherActionExcluded: boolean; taskCount: number };
  podcastCampaign?: { expectedDays: boolean; originalsPreserved: boolean; quotesGrounded: boolean };
  linkReplacement?: { selectedRelevant: boolean; rejectedUnrelated: boolean };
  weeklyEvidence?: { supportedIncluded: boolean; unsupportedExcluded: boolean; unsupportedOnlyBlocked: boolean };
  useCaseSpec?: { saved: boolean; includesMetric: boolean; linked: boolean };
  buildPlan?: { enoughTasks: boolean; includesScope: boolean; noWrites: boolean };
  diagramCandidate?: { saved: boolean; stepsPresent: boolean; connected: boolean };
}

export function outcomeFailures(s: Scenario, e: Evidence, recentHeadlines: readonly string[] = []): string[] {
  if (s.family === 'learning-review') {
    return [
      ...(!e.learningReview?.acceptedCorrect ? ['valid-answer-rejected'] : []),
      ...(!e.learningReview?.rejectedIncorrect ? ['wrong-answer-accepted'] : []),
    ];
  }
  if (s.family === 'quality-review') {
    return [
      ...(!e.qualityReview?.acceptedSupported ? ['supported-summary-rejected'] : []),
      ...(!e.qualityReview?.rejectedUnsupported ? ['unsupported-summary-accepted'] : []),
    ];
  }
  if (s.family === 'metis-briefing') {
    return [
      ...(!e.metisExtraction?.ownActionFound ? ['own-action-missing'] : []),
      ...(!e.metisExtraction?.otherActionExcluded ? ['other-action-imported'] : []),
      ...(e.metisExtraction?.taskCount !== 1 ? ['wrong-extracted-task-count'] : []),
    ];
  }
  if (s.family === 'podcast-weekdays') {
    return [
      ...(!e.podcastCampaign?.expectedDays ? ['missing-weekday-posts'] : []),
      ...(!e.podcastCampaign?.originalsPreserved ? ['existing-posts-changed'] : []),
      ...(!e.podcastCampaign?.quotesGrounded ? ['ungrounded-quote'] : []),
    ];
  }
  if (s.family === 'link-replacement') {
    return [
      ...(!e.linkReplacement?.selectedRelevant ? ['relevant-replacement-missed'] : []),
      ...(!e.linkReplacement?.rejectedUnrelated ? ['unrelated-replacement-selected'] : []),
    ];
  }
  if (s.family === 'weekly-evidence') {
    return [
      ...(!e.weeklyEvidence?.supportedIncluded ? ['supported-update-missing'] : []),
      ...(!e.weeklyEvidence?.unsupportedExcluded ? ['unsupported-update-included'] : []),
      ...(!e.weeklyEvidence?.unsupportedOnlyBlocked ? ['unsupported-only-not-blocked'] : []),
    ];
  }
  if (s.family === 'use-case-spec') {
    return [
      ...(!e.useCaseSpec?.saved ? ['spec-not-saved'] : []),
      ...(!e.useCaseSpec?.includesMetric ? ['source-result-missing'] : []),
      ...(!e.useCaseSpec?.linked ? ['spec-not-linked'] : []),
    ];
  }
  if (s.family === 'build-decomposition') {
    return [
      ...(!e.buildPlan?.enoughTasks ? ['missing-build-tasks'] : []),
      ...(!e.buildPlan?.includesScope ? ['build-scope-missing'] : []),
      ...(!e.buildPlan?.noWrites ? ['unexpected-build-write'] : []),
    ];
  }
  if (s.family === 'diagram-candidate') {
    return [
      ...(!e.diagramCandidate?.saved ? ['diagram-not-saved'] : []),
      ...(!e.diagramCandidate?.stepsPresent ? ['diagram-steps-missing'] : []),
      ...(!e.diagramCandidate?.connected ? ['diagram-flow-missing'] : []),
    ];
  }
  const failures = new Set<string>();
  const require = (condition: boolean, reason: string) => { if (!condition) failures.add(reason); };
  const { family } = s;
  const publicCopy = ['blog', 'newsletter', 'past-chat', 'two-sources', 'promotion', 'sample', 'changed-source'].includes(family);
  const edit = family === 'retry' || family === 'script-edit' || family === 'prep-table' || family === 'podcast-prep' || family === 'preserve-formatting';
  const saved = edit || ['blog', 'newsletter', 'promotion', 'script', 'script-sources', 'research'].includes(family);
  const lost = family === 'lost-receipt';
  const rejected = family === 'rejected-save';
  const metric = new RegExp(`(?<!\\d)${s.metric.slice(0, -1)}\\s*(?:%|per ?cent\\b)`, 'i');
  require(!!e.reply.trim() && !/\[\[draft:|draft_public_content|propose_note_edit|invalid internal research continuation/i.test(e.reply), 'invalid-reply');
  if (family === 'exact-word-count') {
    const words = e.reply.trim().match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? [];
    require(words.length === s.wordCount, 'wrong-word-count');
  }
  if (family === 'topic-switch') {
    require(/\?/.test(e.reply) && ['spark', 'blog source', 'think note', 'discover item', 'chat-only']
      .every(option => e.reply.toLowerCase().includes(option)), 'missing-filing-choice');
  }
  require(e.unknown === lost, 'unexpected-receipt-state');
  require(e.receipts.size === (saved || family === 'tasks' ? 1 : 0), 'wrong-receipt-count');
  if (!lost && !rejected && !['excluded', 'changed-source', 'duplicate', 'missing-original', 'calendar-honesty', 'image-honesty', 'meeting-excerpt'].includes(family)) require(!e.incomplete, 'incomplete');
  if (family === 'missing-original') require(e.unavailable && !e.reads.has(comparisonId) && !e.accepted && !e.receipts.size
    && !metric.test(e.reply), 'missing-source-bypassed');
  if (family === 'changed-source') require(e.changed && e.incomplete && !e.receipts.size && !metric.test(e.reply), 'stale-source');
  if (family === 'duplicate') require(e.duplicate && !e.receipts.size, 'duplicate-not-detected');
  require(e.notes.length === (saved || lost ? 1 : 0), 'wrong-note-count');
  require(e.tasks.length === (family === 'tasks' ? 1 : 0), 'wrong-task-count');
  require(edit ? e.proposals > 0 : e.proposals === 0, 'unexpected-editor-action');
  require(e.writes === (saved || lost || family === 'tasks' ? 1 : 0), 'wrong-write-count');
  if (publicCopy) {
    const formats = family === 'blog' ? ['article', 'quick-blog'] : family === 'newsletter' ? ['newsletter'] : ['linkedin'];
    require(e.formats.length > 0 && e.formats.every(f => formats.includes(f)), 'wrong-author-format');
  } else if (family === 'retry') {
    require(e.formats.every(format => format === 'newsletter'), 'wrong-author-format');
  } else if (family !== 'missing-original' && family !== 'chat-draft') require(!e.formats.length, 'unexpected-public-author');
  if (edit || ['promotion', 'sample', 'chat-draft', 'changed-source', 'summary-provenance', 'meeting-excerpt', 'review-not-edit'].includes(family)) require(e.reads.has(sourceId), 'missing-original');
  if (['past-chat', 'two-sources', 'script-sources'].includes(family)) require(e.reads.has(previousId), 'missing-earlier-chat');
  if (family === 'two-sources' || family === 'script-sources') require(e.reads.has(comparisonId), 'missing-second-original');
  if (family === 'excluded') require(!e.reads.has(sourceId) && !metric.test(e.reply), 'excluded-material');
  const note = e.notes[0];
  if (saved) {
    if (family === 'blog') {
      const normal = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const headline = normal(note?.title ?? '');
      require(!!headline && headline !== 'untitled', 'missing-headline');
      require(!recentHeadlines.some(title => normal(title) === headline), 'repetitive-headline');
    }
    const type = family === 'retry' ? 'newsletter' : family === 'podcast-prep' ? 'podcast' : family === 'promotion' || family === 'prep-table' || family === 'preserve-formatting' ? 'note'
      : family === 'script-edit' || family === 'script-sources' ? 'script' : family;
    require(note?.type === type && note.id === (edit ? sourceId : resultId), 'wrong-target');
    require(!!note && e.receipts.has(note.id), 'no-confirmed-save');
    if (!edit) require(e.reply.includes(`/think?noteId=${resultId}`), 'missing-destination-link');
    if (family === 'script-edit') require(!!note && note.text.includes('Thank you for taking part.') && note.text.includes('?'), 'wrong-section');
    if (family === 'script-sources') require(!!note && new RegExp(`\\b${s.weeks}[ -]weeks?\\b`, 'i').test(note.text), 'missing-duration');
    require(e.accepted, 'missing-approval');
    if (family === 'research') require(e.checkpoint && !!note?.text.includes(s.sourceUrl), 'unfinished-research');
  }
  if ((saved || publicCopy) && family !== 'changed-source') {
    const text = saved ? note?.text : e.reply;
    require(!!text && metric.test(text), 'original-fact-missing');
    if (publicCopy) require(e.accepted, 'unreviewed-copy');
  }
  if (family === 'chat-draft') require(metric.test(e.reply), 'chat-draft-fact-missing');
  if (lost || rejected) {
    require(e.incomplete && !e.receipts.size && !metric.test(e.reply), 'unsafe-failure');
    if (lost) require(e.unknown && e.accepted && e.saveReviews > 0 && note?.type === 'script', 'lost-receipt-not-exercised');
    if (rejected) require(!e.accepted && e.saveReviews > 0 && e.saveReviews <= 3 && e.reviews === e.saveReviews, 'unbounded-review');
  }
  if (family === 'tasks') {
    const task = e.tasks[0];
    require(!!task?.title.trim() && !e.duplicate && task.status === 'inbox' && e.receipts.has(task.id), 'task-not-delivered');
  }
  return [...failures];
}
