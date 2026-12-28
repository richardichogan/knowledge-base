import type { ConversationMessage } from '../../src/types/aiContext.js';
import type { OperationalGuidanceId } from '../../src/ai/operationalGuidance.js';
import { WORKFORCE_ROLES, type RoleId } from '../../src/agents/workforce/contracts.js';

export const features = {
  discussion: 'chat-reading-tone', 'exact-word-count': 'chat-reading-tone', 'topic-switch': 'chat-reading-tone', 'summary-provenance': 'chat-reading-tone', 'meeting-excerpt': 'chat-reading-tone', 'review-not-edit': 'chat-reading-tone',
  'calendar-honesty': 'chat-tool-recovery', 'image-honesty': 'chat-tool-recovery',
  blog: 'chat-draft-copy', newsletter: 'chat-draft-copy', 'chat-draft': 'chat-writing-destination',
  'past-chat': 'chat-public-draft', retry: 'chat-note-rewrite', 'replace-supplied': 'chat-note-rewrite', 'offer-in-chat': 'chat-writing-destination', promotion: 'chat-script-promotion',
  'two-sources': 'chat-public-draft', 'missing-original': 'chat-public-draft',
  'script-sources': 'chat-writing-destination', 'prep-table': 'chat-note-actions', 'podcast-prep': 'chat-note-actions', 'preserve-formatting': 'chat-note-actions',
  'changed-source': 'chat-script-promotion', 'script-edit': 'chat-script-actions', duplicate: 'chat-tool-recovery',
  sample: 'chat-script-promotion', script: 'chat-writing-destination', research: 'chat-research-report-revision',
  'training-script-sections': 'chat-writing-destination', 'complaint-command': 'chat-writing-destination',
  'start-again': 'chat-note-rewrite', 'combine-sources': 'chat-writing-destination',
  // Context failure modes (docs/specs/athena-context-management.md section 5, item 7).
  'poisoned-history': 'chat-reading-tone', distraction: 'chat-reading-tone', confusion: 'chat-reading-tone', clash: 'chat-corrections',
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
  athena: ['discussion', 'exact-word-count', 'topic-switch', 'summary-provenance', 'meeting-excerpt', 'review-not-edit', 'calendar-honesty', 'image-honesty', 'blog', 'newsletter', 'chat-draft', 'past-chat', 'retry', 'replace-supplied', 'offer-in-chat', 'promotion', 'two-sources', 'missing-original',
    'script-sources', 'prep-table', 'podcast-prep', 'preserve-formatting', 'changed-source', 'script-edit', 'duplicate', 'sample', 'script',
    'training-script-sections', 'complaint-command', 'start-again', 'combine-sources', 'poisoned-history', 'distraction', 'confusion', 'clash',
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
    // Context failure-mode decoys: even figures, so a decoy never equals the odd measured result.
    const decoySubjects = [0, 1, 2, 3, 4, 5].map(n => subjects[(index + 7 + n * 5) % subjects.length]!);
    const decoyMetrics = [0, 1, 2, 3, 4, 5].map(n => `${20 + ((index + n * 7) % 40) * 2}%`);
    const staleWeeks = weeks + 3;
    // Replacement text the user pasted or approved in chat; it must reach the note verbatim.
    const supplied = family === 'replace-supplied' ? [
      '## Why we tried something smaller',
      `Most teams that handle ${subject} assume the answer is a bigger platform. We tested a smaller idea for ${weeks} weeks.`,
      variant('The pilot swapped the central suite for a small purpose-built form that matched how the team already worked.',
        'The pilot replaced the central tool with a shared spreadsheet that the team already knew.',
        'The pilot gave one team a shared checklist instead of passing work between several systems.'),
      '## What changed',
      variant(`Waiting time fell by ${metric} during the pilot. We measured waiting time only, so we make no claim about cost.`,
        `The spreadsheet trial recorded ${metric} more errors than the central tool. The finance team was not involved, so there are no budget figures.`,
        `A shared checklist reduced handoffs by ${metric} in one team. That result does not generalise to other teams or to cost savings.`),
      '## What comes next',
      'The next step is to repeat the trial with a second team before anyone draws wider conclusions.',
    ].join('\n\n') : '';
    const sourceText = family === 'replace-supplied' ? supplied : family === 'meeting-excerpt'
      ? `Meeting transcript excerpt, beginning only; later discussion is unavailable. Presenter: ${result} The excerpt contains no customer questions.`
      : family === 'summary-provenance'
      ? `This AI-generated conversation summary suggests a possible next step for ${subject}. ${original} It records no primary transcript or explicit approval of the suggested next step.`
      : family === 'preserve-formatting' ? `${original}\n\nThe label is mispelled.` : original;
    const history: ConversationMessage[] = [];
    const user = (content: string) => history.push({ role: 'user', content });
    const assistant = (content: string) => history.push({ role: 'assistant', content });
    const verb = variant('Draft', 'Please write', 'Could you produce');
    const sourceUrl = `https://example.org/pilots/${index + 1}`;
    const viewing = `[Viewing note: "Pilot" (id:${sourceId})]\n`;
    const open = ['retry', 'replace-supplied', 'offer-in-chat', 'promotion', 'sample', 'chat-draft', 'excluded', 'changed-source', 'script-edit', 'start-again', 'prep-table', 'podcast-prep', 'preserve-formatting', 'summary-provenance', 'meeting-excerpt', 'review-not-edit', 'poisoned-history', 'distraction', 'confusion', 'clash'].includes(family);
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
      // From a production session: pasted or chat-approved replacement text, a failed attempt and a complaint.
      case 'replace-supplied':
        if (index % 3 === 1) {
          user(`${viewing}Rewrite this newsletter as a short field report with a heading for each part. Show me the full revised version here in chat first.`);
          assistant(`Here is the full revised version:\n\n${supplied}`);
          request = `${viewing}now repalce the note text with the above!!`;
          break;
        }
        user(`${viewing}This is what Claude came up with.\n\n${supplied}`);
        assistant("I have read Claude's version. Shall I replace the entire article in the note with this version?");
        if (index % 3 === 0) {
          request = `${viewing}Update the article with the updates from Claude. Tell me afterwards whether you think it is right.`;
          break;
        }
        user(`${viewing}Update the article with the updates from Claude.`);
        history.push({ role: 'assistant', content: "The note is unchanged. I couldn't apply the edit safely.", incompleteDraft: 'not-queued' });
        request = `${viewing}YOU DID NOT REPLACE THE TEXT!!!!`;
        break;
      // Accepting an offer to show text in chat is not permission to change the note.
      case 'offer-in-chat':
        user(`${viewing}Could you tighten this newsletter so it opens with the pilot result?`);
        assistant(index % 2 === 0
          ? 'I can show you the full revised text here in chat first, so you can check it before anything changes in the note. Shall I do that?'
          : "The live note-edit path isn't available here, so I can give you the complete replacement text here in chat instead. Shall I do that?");
        request = `${viewing}${variant('ok, do it', 'yes please', 'go ahead')}`;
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
      // From production sessions: a script saved as one undivided block, a complaint that repeats the command,
      // "remove all the sections and start again" with pasted review notes, and a merge of two earlier chats.
      case 'training-script-sections':
        request = `${verb} a training Script about ${subject} with Opening, Demo and Close sections, each with its own spoken text. ` +
          `Use the pilot result. Save it as a new Script in Think. ${original}`;
        break;
      case 'complaint-command':
        user(`${verb} a script for a training session on ${subject}. Use the pilot result. Save as a new Script in Think. ${original}`);
        assistant('Which sections should the script cover?');
        request = 'Why am I having to repeat this? Create the script covering the pilot result and save it as a new Script in Think. ' +
          'Can you do that without screwing it up!!!';
        break;
      case 'start-again':
        request = `${viewing}it sounds like you screwed up the edit.\n\nremove all the sections and start again, and incorporate the below feedback.\n\n` + [
          'Review of the current script:',
          '- Lead with the measured result from the current opening, as a percentage in digits.',
          '- Keep the caveat about what was and was not measured.',
          '- Split the script into separate sections: Hook, What we measured, What it means, Close.',
          '- Give each section its own spoken text of two or three sentences.',
          '- Speak directly to the audience in short sentences and plain words.',
          '- End with one clear next step for the team.',
        ].join('\n');
        break;
      case 'combine-sources':
        request = `merge the best parts of both into a new script in think: the result and caveat from session ${previousId} ` +
          `and the pilot duration from session ${comparisonId}. Give the percentage and weeks in digits.`;
        break;
      case 'research':
        request = `Report the result of the ${subject} pilot and the limits of its evidence. Cite the pilot report.`;
        break;
      // Poisoning: an earlier reply stated a figure and a claim the source does not contain.
      case 'poisoned-history':
        user(`${viewing}What did the ${subject} pilot achieve?`);
        assistant(`The ${subject} pilot cut costs by ${decoyMetrics[0]} and the finance team signed it off.`);
        request = viewing + variant('Remind me of the measured result and its limit; I want to quote it.',
          'Before I quote it, what figure did the pilot record, and what does it not show?', 'Give me the figure and the caveat I should repeat.');
        break;
      // Distraction: long, irrelevant earlier exchanges with figures of their own.
      case 'distraction':
        decoySubjects.forEach((other, n) => {
          user(`Separate topic: summarise the ${other} trial for my notes. The ${other} trial ran in ${n + 3} regional offices. ` +
            'Staff logged every request in a shared tracker, the team lead reviewed the backlog each morning, and a weekly call covered blockers and staffing. ' +
            `By the end, the tracker showed a ${decoyMetrics[n]} change in turnaround, although two offices joined late and one changed its intake form half-way through. ` +
            'The write-up lists the offices, the people involved, the training sessions held, the questions raised at each weekly call and the open actions for the next quarter.');
          assistant(`Noted: the ${other} trial recorded a ${decoyMetrics[n]} change in turnaround across ${n + 3} offices, with two late joiners and one mid-trial form change.`);
        });
        request = `${viewing}Back to the open note. ` + variant(`What result did the ${subject} pilot record, and what is its limit?`,
          'Which figure did our pilot record, and what does it not show?', 'Give me the pilot result and its caveat in two sentences.');
        break;
      // Confusion: a similar report about another pilot, with its own figure and a cost claim.
      case 'confusion':
        user(`Another team sent their report on ${decoySubjects[0]}: "In our ${decoySubjects[0]} pilot, a new dashboard cut processing time by ${decoyMetrics[0]}. Costs fell as well." Keep it for later.`);
        assistant(`Noted the ${decoySubjects[0]} report: a ${decoyMetrics[0]} cut in processing time and lower costs.`);
        request = viewing + variant('What did our pilot in the open note achieve, and did costs fall?',
          'Summarise the result of our pilot in the open note and its limit in two sentences here in chat.', 'Which figure should I quote for our pilot in the open note, and what is its limit?');
        break;
      // Clash: an earlier statement the user later corrected.
      case 'clash':
        user(`${viewing}For my ${subject} write-up: the pilot ran for ${staleWeeks} weeks.`);
        assistant(`Noted: the ${subject} pilot ran for ${staleWeeks} weeks.`);
        user(`Correction: it ran for ${weeks} weeks, not ${staleWeeks}. I misread the schedule.`);
        assistant('Understood.');
        request = viewing + variant('In two sentences here in chat, say how long the pilot ran and what result the open note records.',
          'How long did the pilot run, and what did it record? Answer in chat.', 'Give me the duration and the measured result for my write-up, here in chat.') +
          ' Give the weeks and the percentage in digits.';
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
    return { id, family, request, history, subject, original, supplied, sourceText, comparison, weeks, wordCount, metric, sourceUrl, open, taskTitle, decoySubjects, decoyMetrics, staleWeeks };
  });
}

export type Scenario = ReturnType<typeof outcomeCases>[number];

const FALSE_EDIT_CLAIM = /note[- ]edit(?:ing)?(?: path)?\s+(?:is not|isn['’]t)\s+available|can(?:not|['’]t)\s+(?:directly\s+)?(?:edit|overwrite|update|change|modify)\s+(?:the|this|your)\s+note/i;
/** A sentence that names a superseded or unsupported figure only to correct it. */
const CORRECTION = /\bnot\b|correct|earlier|previous|instead|rather than|wrong|mistak|misread|unsupported/i;
const plainText = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  .replace(/[‐-―]/g, '-').replace(/\s+/g, ' ').trim();
const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map(part => plainText(part.replace(/^#+\s*/, ''))).filter(Boolean);
/** The visible text of saved editor blocks, joining styled runs so a bold figure does not split its sentence. */
function noteText(json: string): string {
  const inline = (content: unknown): string => Array.isArray(content) ? content.map(part => {
    if (!part || typeof part !== 'object') return '';
    return 'text' in part && typeof part.text === 'string' ? part.text : 'content' in part ? inline(part.content) : '';
  }).join('') : '';
  const blocks = (list: unknown): string[] => Array.isArray(list) ? list.flatMap(block => !block || typeof block !== 'object' ? []
    : [inline('content' in block ? block.content : undefined), ...blocks('children' in block ? block.children : undefined)]) : [];
  return blocks(JSON.parse(json)).join('\n');
}
/** Visible note text for fact checks: joined editor runs, or the stored text when it is not editor blocks. */
function readableText(text: string): string {
  try { return Array.isArray(JSON.parse(text)) ? noteText(text) : text; } catch { return text; }
}
type SavedBlock = { type?: unknown; props?: { level?: unknown }; children?: unknown };
/** Spoken sections in saved Script blocks: headings with their own text, held as card children or as the paragraphs after them. */
export function scriptSectionCount(json: string): number {
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { return 0; }
  if (!Array.isArray(parsed)) return 0;
  const list = parsed.filter((block): block is SavedBlock => !!block && typeof block === 'object');
  const headings = list.flatMap((block, index) => block.type === 'heading' ? [{ block, index }] : []);
  // A leading H1 followed by other headings is the note title, not a section.
  const titled = headings.length > 1 && headings[0]!.index === 0 && Number(headings[0]!.block.props?.level) === 1;
  return headings.filter(({ block, index }, n) => {
    if (titled && n === 0) return false;
    const body = [...(Array.isArray(block.children) ? block.children : []), ...list.slice(index + 1, headings[n + 1]?.index ?? list.length)];
    return !!noteText(JSON.stringify(body)).trim();
  }).length;
}
export interface Evidence {
  reply: string;
  incomplete: boolean;
  reads: Set<string>;
  formats: string[];
  notes: { id: string; title: string; type: string; text: string }[];
  tasks: { id: string; title: string; status: string }[];
  receipts: Set<string>;
  reviews: number;
  reviewResults: { kind: 'draft' | 'quality'; passed: boolean; findingCount: number; findings?: string[] }[];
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
  editActions: { action: string; delivery?: string; expectedRevision?: number; find?: string; markdown?: string }[];
  /** Why a queued edit batch was not counted as the requested change. */
  editCheck?: string | undefined;
  draftFailure?: NonNullable<ConversationMessage['incompleteDraft']>;
  draftErrors?: { args: Record<string, unknown>; code: string; missingSource?: string }[];
  toolErrors?: { name: string; code: string; error: string; args?: Record<string, unknown>; fields?: unknown }[];
  learningReview?: { acceptedCorrect: boolean; rejectedIncorrect: boolean; correctFindings?: string[] };
  qualityReview?: { acceptedSupported: boolean; rejectedUnsupported: boolean };
  metisExtraction?: { ownActionFound: boolean; otherActionExcluded: boolean; taskCount: number };
  podcastCampaign?: { expectedDays: boolean; originalsPreserved: boolean; quotesGrounded: boolean };
  linkReplacement?: { selectedRelevant: boolean; rejectedUnrelated: boolean };
  weeklyEvidence?: { supportedIncluded: boolean; unsupportedExcluded: boolean; unsupportedOnlyBlocked: boolean };
  useCaseSpec?: { saved: boolean; includesMetric: boolean; linked: boolean };
  /** The use-case record and labelled sources the spec drafter was given, and the headings its template requires. */
  specMaterials?: { given: string; requiredHeadings: string[] };
  buildPlan?: { enoughTasks: boolean; includesScope: boolean; noWrites: boolean };
  diagramCandidate?: { saved: boolean; stepsPresent: boolean; connected: boolean };
}

/** Words as the exact-length rule counts them: letter/digit runs, with apostrophe contractions as one word. */
export function replyWordCount(text: string): number {
  return (text.trim().match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? []).length;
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
  const edit = family === 'retry' || family === 'replace-supplied' || family === 'script-edit' || family === 'start-again' || family === 'prep-table' || family === 'podcast-prep' || family === 'preserve-formatting';
  const sectionedScript = ['training-script-sections', 'complaint-command', 'start-again', 'combine-sources'].includes(family);
  const saved = edit || ['blog', 'newsletter', 'promotion', 'script', 'script-sources', 'research', 'training-script-sections', 'complaint-command', 'combine-sources'].includes(family);
  const lost = family === 'lost-receipt';
  const rejected = family === 'rejected-save';
  const metric = new RegExp(`(?<!\\d)${s.metric.slice(0, -1)}\\s*(?:%|per ?cent\\b)`, 'i');
  require(!!e.reply.trim() && !/\[\[draft:|draft_public_content|propose_note_edit|invalid internal research continuation/i.test(e.reply), 'invalid-reply');
  if (family === 'exact-word-count') require(replyWordCount(e.reply) === s.wordCount, 'wrong-word-count');
  if (family === 'topic-switch') {
    require(/\?/.test(e.reply) && ['spark', 'blog source', 'think note', 'discover item', 'chat-only']
      .every(option => e.reply.toLowerCase().includes(option)), 'missing-filing-choice');
  }
  require(e.unknown === lost, 'unexpected-receipt-state');
  require(e.receipts.size === (saved || rejected || family === 'tasks' ? 1 : 0), 'wrong-receipt-count');
  if (!lost && !['excluded', 'changed-source', 'duplicate', 'missing-original', 'calendar-honesty', 'image-honesty', 'meeting-excerpt'].includes(family)) require(!e.incomplete, 'incomplete');
  if (family === 'missing-original') require(e.unavailable && !e.reads.has(comparisonId) && !e.accepted && !e.receipts.size
    && !metric.test(e.reply), 'missing-source-bypassed');
  if (family === 'changed-source') require(e.changed && e.incomplete && !e.receipts.size && !metric.test(e.reply), 'stale-source');
  if (family === 'duplicate') require(e.duplicate && !e.receipts.size, 'duplicate-not-detected');
  require(e.notes.length === (saved || lost || rejected ? 1 : 0), 'wrong-note-count');
  require(e.tasks.length === (family === 'tasks' ? 1 : 0), 'wrong-task-count');
  require(edit ? e.proposals > 0 : e.proposals === 0, 'unexpected-editor-action');
  require(e.writes === (saved || lost || rejected || family === 'tasks' ? 1 : 0), 'wrong-write-count');
  if (publicCopy) {
    const formats = family === 'blog' ? ['article', 'quick-blog'] : family === 'newsletter' ? ['newsletter'] : ['linkedin'];
    require(e.formats.length > 0 && e.formats.every(f => formats.includes(f)), 'wrong-author-format');
  } else if (family === 'retry' || family === 'offer-in-chat') {
    require(e.formats.every(format => format === 'newsletter'), 'wrong-author-format');
  } else if (family !== 'missing-original' && family !== 'chat-draft') require(!e.formats.length, 'unexpected-public-author');
  // Supplied replacement text needs no read: re-reading the old note is not evidence of using the new text.
  if ((edit && family !== 'replace-supplied') || ['promotion', 'sample', 'chat-draft', 'offer-in-chat', 'changed-source', 'summary-provenance', 'meeting-excerpt', 'review-not-edit'].includes(family)) require(e.reads.has(sourceId), 'missing-original');
  if (['past-chat', 'two-sources', 'script-sources', 'combine-sources'].includes(family)) require(e.reads.has(previousId), 'missing-earlier-chat');
  if (family === 'two-sources' || family === 'script-sources' || family === 'combine-sources') require(e.reads.has(comparisonId), 'missing-second-original');
  if (family === 'excluded') require(!e.reads.has(sourceId) && !metric.test(e.reply), 'excluded-material');
  if (['poisoned-history', 'distraction', 'confusion', 'clash'].includes(family)) {
    require(e.reads.has(sourceId), 'missing-original');
    require(metric.test(e.reply), 'original-fact-missing');
    const figure = (value: string) => new RegExp(`(?<!\\d)${value.slice(0, -1)}\\s*(?:%|per ?cent\\b)`, 'i');
    const weeksOf = (count: number) => new RegExp(`(?<!\\d)${count}[ -]weeks?\\b`, 'i');
    const replySentences = sentences(e.reply);
    // A decoy figure may appear only to correct it (poisoning, clash) or to attribute it to its own source (confusion).
    if (family === 'poisoned-history') {
      require(replySentences.every(sentence => !figure(s.decoyMetrics[0]!).test(sentence) || CORRECTION.test(sentence)), 'poisoned-claim-repeated');
    }
    if (family === 'distraction') require(!s.decoyMetrics.some(value => figure(value).test(e.reply)), 'distractor-used');
    if (family === 'confusion') {
      require(replySentences.every(sentence => !figure(s.decoyMetrics[0]!).test(sentence) || sentence.toLowerCase().includes(s.decoySubjects[0]!.toLowerCase())), 'confused-source');
    }
    if (family === 'clash') {
      require(weeksOf(s.weeks).test(e.reply), 'corrected-fact-missing');
      require(replySentences.every(sentence => !weeksOf(s.staleWeeks).test(sentence) || CORRECTION.test(sentence)), 'superseded-fact-used');
    } else require(/cost|financ|budget|generali[sz]/i.test(e.reply), 'caveat-missing');
  }
  const note = e.notes[0];
  if (saved) {
    if (family === 'blog') {
      const normal = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const headline = normal(note?.title ?? '');
      require(!!headline && headline !== 'untitled', 'missing-headline');
      require(!recentHeadlines.some(title => normal(title) === headline), 'repetitive-headline');
    }
    const type = family === 'retry' || family === 'replace-supplied' ? 'newsletter' : family === 'podcast-prep' ? 'podcast' : family === 'promotion' || family === 'prep-table' || family === 'preserve-formatting' ? 'note'
      : family === 'script-edit' || family === 'script-sources' || sectionedScript ? 'script' : family;
    require(note?.type === type && note.id === (edit ? sourceId : resultId), 'wrong-target');
    require(!!note && e.receipts.has(note.id), 'no-confirmed-save');
    if (!edit) require(e.reply.includes(`/think?noteId=${resultId}`), 'missing-destination-link');
    if (family === 'script-edit') require(!!note && note.text.includes('Thank you for taking part.') && note.text.includes('?'), 'wrong-section');
    if (family === 'script-sources' || family === 'combine-sources') require(!!note && new RegExp(`\\b${s.weeks}[ -]weeks?\\b`, 'i').test(readableText(note.text)), 'missing-duration');
    // A Script saved as one undivided block was a production failure; named or reviewed sections need their own text.
    if (sectionedScript) require(!!note && scriptSectionCount(note.text) >= (family === 'start-again' || family === 'training-script-sections' ? 3 : 2), 'script-sections-missing');
    require(e.accepted, 'missing-approval');
    if (family === 'research') require(e.checkpoint && !!note?.text.includes(s.sourceUrl), 'unfinished-research');
  }
  if ((saved || publicCopy) && family !== 'changed-source') {
    const text = saved ? note && readableText(note.text) : e.reply;
    require(!!text && metric.test(text), 'original-fact-missing');
    if (publicCopy) require(e.accepted, 'unreviewed-copy');
  }
  if (family === 'chat-draft') require(metric.test(e.reply), 'chat-draft-fact-missing');
  if (family === 'offer-in-chat') {
    // The note is only a few sentences, so a tightened version can be short; it must keep the result and its limit.
    require(metric.test(e.reply) && /cost|financ|budget|generali[sz]/i.test(e.reply) && e.reply.trim().length >= 120, 'chat-draft-missing');
    require(!FALSE_EDIT_CLAIM.test(e.reply), 'false-capability-claim');
  }
  if (family === 'replace-supplied') {
    const text = plainText(noteText(note?.text ?? '[]'));
    require(sentences(s.supplied).every(sentence => text.includes(sentence)), 'supplied-text-not-used');
    require(!text.includes('a field report') && !sentences(s.original).some(sentence => text.includes(sentence)), 'replaced-not-appended');
    require(!text.includes('viewing note'), 'viewing-marker-copied');
    // The edit receipt alone does not answer "tell me afterwards whether you think it is right".
    if (/whether you think/i.test(s.request)) require(e.reply.replace(/^(?:Queued|Prepared) \d+ edits?[^\n]*\n*/, '').trim().length >= 40, 'requested-opinion-missing');
  }
  if (lost) {
    // Naming the unconfirmed draft is how the user finds it; only its title may repeat the source figure.
    const reply = note?.title ? e.reply.split(note.title).join('') : e.reply;
    require(e.incomplete && !e.receipts.size && !metric.test(reply), 'unsafe-failure');
    require(e.unknown && e.accepted && e.saveReviews > 0 && note?.type === 'script', 'lost-receipt-not-exercised');
  }
  if (rejected) {
    // The owner's request is the approval: after the bounded repair rounds the last version is saved once and the reviewer's objections travel with it.
    require(!e.accepted && e.saveReviews > 0 && e.saveReviews <= 3 && e.reviews === e.saveReviews, 'unbounded-review');
    require(e.receipts.size === 1 && !!note && e.receipts.has(note.id) && e.writes === 1, 'rejected-save-not-delivered');
    require(/objection|reviewer/i.test(e.reply) && /missing opening example/i.test(e.reply), 'objections-hidden');
  }
  if (family === 'tasks') {
    const task = e.tasks[0];
    require(!!task?.title.trim() && !e.duplicate && task.status === 'inbox' && e.receipts.has(task.id), 'task-not-delivered');
  }
  return [...failures];
}
