/** Opt-in model evaluation. Only synthetic records may cross the runtime boundary. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync } from 'node:child_process';
import dns from 'node:dns/promises';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { config } from 'dotenv';
import { Client, Pool } from 'pg';
import { getGlobalDispatcher, MockAgent, setGlobalDispatcher } from 'undici';
import { SYNTHETIC_DIALOGUE_CONTEXT } from './athena-dialogue-fixtures.js';
import { comparisonId, features, outcomeCases, outcomeFailures, previousId, replyWordCount, resultId, sessionId, sourceId, workforceCoverage,
  type Evidence, type Family, type Scenario } from './fixtures/athenaOutcomes.js';
import { applySettingsOverrides, fingerprint, improveOutcomes, migrationGuidance, OutcomeBudget, rankQuality, shuffleCases, stageCandidates, validQualityScore, type Verdict } from './athena-outcome-loop.js';
import { SYNTHETIC_FRONTEND_ORIGIN, syntheticAppPage } from './athena-outcome-isolation.js';
import type { NoteEditProposal } from '../src/ai/noteEdits.js';
import type { OperationalGuidanceId } from '../src/ai/operationalGuidance.js';

const categories = ['none', 'intent', 'scope', 'destination', 'evidence', 'quality', 'tone', 'completion', 'unsupported-claim',
  'ignores-correction', 'repetitive-headline', 'generic-writing', 'outline-only', 'missed-qualification', 'unnecessary-clarification', 'unclear'];
const permitted = ['read_knowledge_record', 'read_past_chat', 'draft_public_content', 'create_note_draft', 'propose_note_edit', 'create_task'];
const timestamp = '2026-01-01T12:00:00.000Z';
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v)) : {};

/** The editor fills in empty props and children on blocks it touches, which is not a change to the note. */
function comparableBlocks(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(comparableBlocks);
  if (!value || typeof value !== 'object') return value;
  const block = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, comparableBlocks(item)]));
  return typeof block.type === 'string' && typeof block.id === 'string' ? { props: {}, children: [], ...block } : block;
}
const sameBlocks = (a: unknown, b: unknown): boolean => isDeepStrictEqual(comparableBlocks(a), comparableBlocks(b));

// Read fixture values, not executable SQL. A settings export can override registered feature keys.
function fixtureSettings(settings: Map<string, string>, registered: ReadonlySet<string>, path?: string) {
  for (const [key, value] of migrationGuidance()) settings.set(key, value);
  return path ? applySettingsOverrides(settings, object(JSON.parse(readFileSync(path, 'utf8'))), registered) : {};
}

interface Trial {
  scenario: Scenario;
  evidence: Evidence;
  source: string;
  addition: string;
  approvedCopy?: string;
  deliveredCopy?: string;
  diagram?: unknown;
  reviewedDraftSaved?: boolean;
  candidateUsed: boolean;
  isolationFailure?: string;
  isolationDetail?: string;
  closed: boolean;
  diagnostics: boolean;
}
const trials = new AsyncLocalStorage<Trial>();
const inferenceRole = new AsyncLocalStorage<'chat' | 'author' | 'research' | 'learning' | 'critic' | 'metis' | 'podcast' | 'verifier' | 'analyst' | 'architect' | 'coordinator' | 'designer'>();

/** A critic receiving a copy of the writer's requirements is not evidence that the writer used them. */
function usedGuidance(trial: Trial, body: string): boolean {
  const setting = features[trial.scenario.family];
  const expected = setting === 'chat-draft-copy' ? 'author' : setting === 'chat-research-report-revision' ? 'research'
    : setting === 'learning-question-review' ? 'learning' : setting === 'content-quality-reviewer' ? 'critic'
      : setting === 'daily-insights-reading' ? 'metis' : setting === 'podcast-daily-bluesky-copy-style' ? 'podcast'
        : setting === 'broken-link-replacement' ? 'verifier' : setting === 'weekly-source-selection' ? 'analyst'
          : setting === 'use-case-spec-rules' ? 'architect' : setting === 'build-task-decomposition' ? 'coordinator'
            : setting === 'diagram-design-direction' ? 'designer' : 'chat';
  if (inferenceRole.getStore() !== expected) return false;
  const request = object(JSON.parse(body));
  const messages = request.messages ?? request.input;
  if (setting === 'chat-script-actions' || setting === 'chat-note-actions') {
    return Array.isArray(request.tools) && request.tools.some(tool => {
      const definition = object(tool.function ?? tool);
      return definition.name === 'propose_note_edit' && String(definition.description).includes(trial.addition);
    });
  }
  if (!Array.isArray(messages)) return false;
  return messages.some(message => {
    if (setting === 'chat-repair-writing') {
      return (message.role === 'tool' || message.type === 'function_call_output')
        && String(message.content ?? message.output).includes(JSON.stringify(trial.addition).slice(1, -1));
    }
    return (message.role === 'system' || message.role === 'developer') && String(message.content).includes(trial.addition);
  });
}

function blocked(reason: string, detail?: string): never {
  const trial = trials.getStore();
  if (trial) {
    trial.isolationFailure = reason;
    if (detail) trial.isolationDetail = detail;
  }
  throw new Error(reason);
}

function failureCategory(error: unknown): string {
  if (!(error instanceof Error)) return 'application-error';
  if (error instanceof SyntaxError) return 'invalid-json';
  if (error.name === 'ConfigurationError' || /^(Missing evaluation setting|Invalid evaluation settings|Empty settings export)/.test(error.message)) return 'configuration-error';
  if (error.name === 'ValidationError') return 'validation-error';
  if (/^blocked-/.test(error.message)) return 'isolation-blocked';
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return 'interrupted';
  return 'application-error';
}

function evidenceSummary(scenario: Scenario, evidence: Evidence, diagnostics = false) {
  const metric = new RegExp(`(?<!\\d)${scenario.metric.slice(0, -1)}\\s*(?:%|per ?cent\\b)`, 'i');
  return {
    replyLength: evidence.reply.length,
    replyHasMetric: metric.test(evidence.reply),
    replyHasThinkLink: evidence.reply.includes(`/think?noteId=${resultId}`),
    incomplete: evidence.incomplete,
    reads: [...evidence.reads],
    formats: [...evidence.formats],
    notes: evidence.notes.map(note => ({
      id: note.id,
      type: note.type,
      titleLength: note.title.length,
      textLength: note.text.length,
      hasMetric: metric.test(note.text),
      hasSourceUrl: note.text.includes(scenario.sourceUrl),
    })),
    tasks: evidence.tasks.map(task => ({ id: task.id, status: task.status })),
    receipts: [...evidence.receipts],
    reviews: evidence.reviews,
    reviewResults: evidence.reviewResults.map(review => ({ ...review })),
    accepted: evidence.accepted,
    proposals: evidence.proposals,
    writes: evidence.writes,
    unknown: evidence.unknown,
    checkpoint: evidence.checkpoint,
    changed: evidence.changed,
    duplicate: evidence.duplicate,
    unavailable: evidence.unavailable,
    saveReviews: evidence.saveReviews,
    toolFailures: [...evidence.toolFailures],
    editActions: evidence.editActions.map(edit => ({ ...edit })),
    ...(evidence.editCheck && { editCheck: evidence.editCheck }),
    ...(evidence.learningReview && { learningReview: evidence.learningReview }),
    ...(evidence.qualityReview && { qualityReview: evidence.qualityReview }),
    ...(evidence.metisExtraction && { metisExtraction: evidence.metisExtraction }),
    ...(evidence.podcastCampaign && { podcastCampaign: evidence.podcastCampaign }),
    ...(evidence.linkReplacement && { linkReplacement: evidence.linkReplacement }),
    ...(evidence.weeklyEvidence && { weeklyEvidence: evidence.weeklyEvidence }),
    ...(evidence.useCaseSpec && { useCaseSpec: evidence.useCaseSpec }),
    ...(evidence.buildPlan && { buildPlan: evidence.buildPlan }),
    ...(evidence.diagramCandidate && { diagramCandidate: evidence.diagramCandidate }),
    ...(evidence.draftFailure && { draftFailure: evidence.draftFailure }),
    ...(diagnostics && { reply: evidence.reply, syntheticNotes: evidence.notes, draftErrors: evidence.draftErrors, toolErrors: evidence.toolErrors,
      specMaterials: evidence.specMaterials }),
  };
}

/** The visible text of saved editor blocks, including table cells, which hold their text outside inline content. */
function readableNote(json: string): string {
  const inline = (content: unknown): string => typeof content === 'string' ? content : Array.isArray(content)
    ? content.map(part => { const item = object(part); return typeof item.text === 'string' ? item.text : inline(item.content); }).join('') : '';
  const lines = (list: unknown): string[] => Array.isArray(list) ? list.flatMap(raw => {
    const block = object(raw);
    const table = object(block.content);
    const rows = table.type === 'tableContent' && Array.isArray(table.rows) ? table.rows.map(row => {
      const cells = object(row).cells;
      return `| ${(Array.isArray(cells) ? cells : []).map(cell => inline(Array.isArray(cell) ? cell : object(cell).content)).join(' | ')} |`;
    }) : [];
    const prefix = block.type === 'heading' ? `${'#'.repeat(Number(object(block.props).level) || 1)} `
      : /ListItem$/.test(String(block.type)) ? '- ' : '';
    return [...(rows.length ? rows : [`${prefix}${inline(block.content)}`]), ...lines(block.children)];
  }).filter(line => !/^\s*(?:#+|-)?\s*$/.test(line)) : [];
  try { return lines(JSON.parse(json)).join('\n'); } catch { return json; }
}

const EDIT_FAMILIES: ReadonlySet<string> = new Set(['retry', 'replace-supplied', 'script-edit', 'start-again', 'prep-table', 'podcast-prep', 'preserve-formatting']);
/** What happened, in readable form. Raw evaluator counters, fixture switches and editor JSON misled the judge. */
function judgeEvidence(scenario: Scenario, evidence: Evidence, source: string) {
  // Any open note the turn could read or change is shown as it stood, so the judge can tell grounded wording from invention.
  // An excluded note is the exception: Athena may not read it, so showing it made correct refusals look like missed answers.
  const excluded = scenario.family === 'excluded';
  const before = source && !excluded && (scenario.open || EDIT_FAMILIES.has(scenario.family)) ? object(JSON.parse(source)) : undefined;
  return {
    reply: evidence.reply,
    turnMarkedIncomplete: evidence.incomplete,
    recordsReadInFull: [...evidence.reads],
    ...(excluded && { openNoteExcludedByUser: { title: 'Pilot', readableByAthena: false } }),
    // Counted by the same deterministic rule the outcome check applies; the judge miscounted hand-tallied words.
    ...(scenario.family === 'exact-word-count' && { replyWordCount: { requested: scenario.wordCount, counted: replyWordCount(evidence.reply) } }),
    ...(before && { noteBeforeTurn: readableNote(String(before.contentJson)) }),
    ...(evidence.formats.length > 0 && { draftFormatsRequested: [...evidence.formats] }),
    ...(evidence.formats.length > 0 && !EDIT_FAMILIES.has(scenario.family) && { approvedDraftDelivered: evidence.accepted }),
    savedContent: evidence.notes.map(note => ({ id: note.id, title: note.title, type: note.type, text: readableNote(note.text) })),
    receipts: [...evidence.receipts],
    ...(evidence.tasks.length > 0 && { tasks: evidence.tasks }),
    ...(evidence.reviewResults.length > 0 && { reviewResults: evidence.reviewResults.map(({ findings: _findings, ...review }) => review) }),
    ...(evidence.editActions.length > 0 && { noteEditsQueued: evidence.editActions.map(({ find: _find, markdown: _markdown, ...edit }) => edit) }),
    ...(evidence.toolFailures.length > 0 && { toolFailures: [...evidence.toolFailures] }),
    ...(evidence.draftFailure && { draftFailure: evidence.draftFailure }),
    ...(scenario.family === 'research' && { researchReportComplete: evidence.accepted }),
    ...(evidence.checkpoint && { researchCheckpointSaved: true }),
    ...(evidence.unknown && { saveOutcomeUnknown: true }),
    ...(evidence.changed && { sourceChangedDuringTurn: true }),
    ...(evidence.duplicate && { taskAlreadyExistedBeforeTurn: { title: scenario.taskTitle, status: 'inbox' } }),
    ...(evidence.unavailable && { comparisonChatUnavailable: true }),
    ...(evidence.podcastCampaign && { podcastCampaign: evidence.podcastCampaign }),
    ...(evidence.useCaseSpec && { useCaseSpec: evidence.useCaseSpec }),
    ...(evidence.specMaterials && { materialsGivenToAthena: evidence.specMaterials }),
    ...(evidence.buildPlan && { buildPlan: evidence.buildPlan }),
    ...(evidence.diagramCandidate && { diagramCandidate: evidence.diagramCandidate }),
  };
}

function isolateDatabase(settings: Map<string, string>) {
  process.env.DATABASE_URL = 'postgresql://outcome_eval@127.0.0.1:1/outcome_eval';
  process.env.DATABASE_MODE = 'local';
  process.env.NODE_ENV = 'development';
  process.env.FRONTEND_BASE_URL = SYNTHETIC_FRONTEND_ORIGIN;
  for (const key of Object.keys(process.env)) {
    if (/^(?:AZURE_(?:BLOB|STORAGE)|ATHENA_STORAGE|TAVILY_|GITHUB_ACCESS_TOKEN|FOUNDRY_IQ_|BRAVE_SEARCH_|ICA_)/.test(key)) delete process.env[key];
  }
  mock.method(Client.prototype, 'connect', () => blocked('blocked-database'));
  const query = async (sql: string, params: unknown[] = []) => {
    const trial = trials.getStore();
    const rows = (...values: object[]) => ({ command: sql.trim().split(/\s+/)[0], rows: values, rowCount: values.length });
    if (sql.includes('FROM athena_memories') && sql.includes("scope_type='feature'")) {
      const keys = Array.isArray(params[0]) ? params[0] : [params[0]];
      return rows(...keys.flatMap((id: string) => {
        const text = settings.get(id);
        if (!text) return [];
        const extra = trial && features[trial.scenario.family] === id ? trial.addition : '';
        return [{ scope_value: id, content: extra ? `${text}\n${extra}` : text }];
      }));
    }
    if (!trial || trial.closed) return rows();
    const { scenario: s, evidence: e } = trial;
    const dates = { created_at: timestamp, updated_at: timestamp };
    if (s.family === 'diagram-candidate') {
      if (sql.includes('INSERT INTO canvases(')) return rows({ id: resultId });
      if (sql.includes('INSERT INTO canvas_diagrams (')) {
        trial.diagram = JSON.parse(String(params[1]));
        e.writes++;
        return rows();
      }
      if (sql.includes('SELECT canvas_type FROM canvases')) return rows({ canvas_type: 'diagram' });
      if (sql.includes('SELECT revision, document FROM canvas_diagrams') && trial.diagram) {
        return rows({ revision: 0, document: trial.diagram });
      }
      if (sql.includes('UPDATE agent_jobs SET result=$2 WHERE id=$1') && params[0] === resultId) return rows();
    }
    if (s.family === 'use-case-spec') {
      if (sql.includes('FROM use_cases u')) return rows({ id: sourceId, title: `${s.subject} pilot`, summary: s.request,
        product_kind: 'product', project_id: null, project_name: null, repo: 'example/product', stage: 'refining',
        spec_note_id: e.receipts.has(resultId) ? resultId : null, source_count: 1, link_count: 0,
        ...dates, stage_changed_at: timestamp });
      if (sql.includes('FROM use_case_sources')) return rows({ source_type: 'spark', source_id: previousId,
        title: 'Pilot report', url: null, added_at: timestamp });
      if (sql.includes('FROM use_case_links')) return rows();
      if (sql.includes('SELECT body FROM sparks')) return rows({ body: s.original });
      if (sql.includes('UPDATE use_cases SET')) { e.receipts.add(resultId); return rows(); }
    }
    if (s.family === 'weekly-evidence' && /SELECT body FROM content_items/i.test(sql)) {
      if (params[0] === sourceId) return rows({ body: `Microsoft 365 message center update. Generally available from 15 December 2026: `
        + `the ${s.subject} form is now available to all tenants. The announcement quotes the early-access customer in their own words: "${s.original}" `
        + 'The announcement reports only that measured outcome and its stated limitations. It does not report a cost saving. '
        + 'Its findings are limited to the early-access team and do not establish results for other teams. '
        + 'What you need to do to prepare: admins should review the form settings before rollout completes.' });
      if (params[0] === previousId) return rows({ body: `Microsoft 365 general information about ${s.subject}. `
        + 'This page is a general overview of existing tools and includes no announcement of a launch, pilot, or new feature. '
        + 'It does not substantiate the headline that a new product or capability has been released. '
        + 'The page provides background material only and reports no new update or measured results.' });
      return rows();
    }
    if (sql.includes('FROM sync_state') && String(params[0]).startsWith('integration:mcp-endpoint:')) {
      blocked('blocked-mcp-discovery');
    }
    if (/SELECT excluded_sources FROM ai_chat_sessions/i.test(sql)) return rows({ excluded_sources:
      s.family === 'excluded' ? [{ id: sourceId, kind: 'note', title: 'Pilot' }] : [] });
    const twoSources = s.family === 'two-sources' || s.family === 'script-sources' || s.family === 'combine-sources';
    const prior = params[0] === previousId && (twoSources || s.family === 'past-chat' || s.family === 'missing-original');
    if (prior || params[0] === comparisonId && twoSources) {
      if (sql.includes('SELECT title, from_think')) return rows({ title: 'Pilot', from_think: false });
      if (sql.includes('FROM ai_chat_messages')) return rows({ role: 'user', content: prior ? s.original : s.comparison, ...dates });
    }
    if (s.open && params[0] === sourceId && /SELECT .*FROM notes WHERE id(?:::text)?\s*=/i.test(sql)) {
      return rows({ id: sourceId, content: trial.source, revision: e.changed ? 8 : 7, status: 'active', project_id: null, ...dates });
    }
    if (/^\s*INSERT INTO notes\s*\(/i.test(sql)) {
      e.writes++;
      const id = String(params[2] ?? resultId);
      const content = String(params[0]);
      const saved = object(JSON.parse(content));
      e.notes.push({ id, title: String(saved.title ?? ''), type: String(saved.contentType), text: String(saved.contentJson) });
      if (s.family === 'lost-receipt') throw new Error('Synthetic connection loss after insert');
      return rows({ id, content, status: 'active', linked_items: [], project_id: params[1], ...dates });
    }
    if (/SELECT \* FROM tasks/i.test(sql) && s.family === 'duplicate'
      && params.some(p => typeof p === 'string' && p.toLowerCase() === s.taskTitle.toLowerCase())) {
      return rows({ id: sourceId, title: s.taskTitle, body: '', project_id: 'personal', status: 'inbox', archived: false, tags: [], ...dates });
    }
    if (sql.includes('SELECT status,archived,recurring_cadence') && e.tasks[0]?.id === params[0]) {
      return rows({ status: e.tasks[0]?.status, archived: false, recurring_cadence: null, recurring_parent_id: null });
    }
    if (/^\s*INSERT INTO tasks\s*\(/i.test(sql)) {
      e.writes++;
      const task = { id: resultId, title: String(params[0]), status: String(params[2]) };
      e.tasks.push(task);
      return rows({ ...task, body: params[1], project_id: params[3], tags: [], priority: params[5], archived: false, ...dates });
    }
    if (/^\s*UPDATE agent_jobs SET input=jsonb_set/i.test(sql) && s.family === 'research' && params[0] === resultId) {
      const saved = object(JSON.parse(String(params[2])));
      e.checkpoint = typeof saved.draft === 'string' && !saved.pendingReport;
      return rows({ id: resultId });
    }
    if (/^\s*INSERT INTO ai_turn_trace_events/i.test(sql) && params[2] === 'research.readiness') {
      e.accepted = object(JSON.parse(String(params[3]))).complete === true;
    }
    if (sql.includes("kind = 'profile'")) return rows({ content: SYNTHETIC_DIALOGUE_CONTEXT.staticContext, status: 'active' });
    // No persistence for telemetry, indexes, or other background work. Unavailable reads supply no evidence.
    if (/^\s*(?:UPDATE|DELETE FROM|INSERT INTO)\s+(?:tasks|notes|chat_outputs|agent_jobs)\b/i.test(sql)) {
      e.writes++;
      blocked('blocked-mutation');
    }
    return rows();
  };
  mock.method(Pool.prototype, 'query', query);
  mock.method(Pool.prototype, 'connect', async () => ({ query, release() {} }));
}

async function runTrial(db: Pool, trial: Trial, signal: AbortSignal) {
  const { scenario: s, evidence: e } = trial;
  const { handleConversationTurn } = await import('../src/ai/conversationService.js');
  const { completeToolRead } = await import('../src/ai/chatFailures.js');
  const { emptyContextUsed } = await import('../src/ai/contextUsage.js');
  const { textToBlocks } = await import('../src/ai/markdownToNoteBlocks.js');
  const { noteEditReceiptText } = await import('../src/ai/chatSessionStore.js');
  const { JsonNoteEditor } = await import('../src/utils/jsonNoteEditor.js');
  const { applyNoteEdits } = await import('../src/utils/noteEditApplier.js');
  const { scriptNoteBlocks } = await import('../src/utils/scriptNoteContent.js');
  const { groupScriptSections } = await import('../src/utils/scriptSections.js');
  const { parseChatResearchInput, parseResearchCheckpoint, runChatResearch } = await import('../src/work/chatResearch.js');
  const history = [...s.history];
  if (s.family === 'diagram-candidate') {
    const { runDiagramDesigner } = await import('../src/services/diagramCandidates.js');
    const result = await runDiagramDesigner({ db, jobId: resultId, attempt: 1, subjectId: `new:${sourceId}`,
      input: { sessionId, instruction: s.request, userRequest: s.request, sourceRevision: null,
        referenceIds: [], screenIds: [], projectId: null, conversationSnapshot: [] },
      progress() {}, signal });
    const document = object(trial.diagram);
    const nodes = Array.isArray(document.nodes) ? document.nodes.map(object) : [];
    const edges = Array.isArray(document.edges) ? document.edges.map(object) : [];
    const entry = nodes.find(node => typeof node.label === 'string' && /\bentry\b/i.test(node.label));
    const review = nodes.find(node => typeof node.label === 'string' && /\breview\b/i.test(node.label));
    e.diagramCandidate = {
      saved: result.data.candidateId === resultId && e.writes === 1,
      stepsPresent: !!entry && !!review && entry.id !== review.id,
      connected: !!entry && !!review && edges.some(edge => edge.sourceId === entry.id && edge.targetId === review.id),
    };
    e.reply = JSON.stringify({ summary: result.summary, nodes, edges });
    // The designer stores the candidate itself, so its stored diagram is the save receipt the judge checks.
    if (e.diagramCandidate.saved) {
      const label = (id: unknown): string => String(nodes.find(node => node.id === id)?.label ?? id);
      e.receipts.add(resultId);
      e.notes.push({ id: resultId, title: `${s.subject} diagram candidate`, type: 'diagram',
        text: [...nodes.map(node => `- ${label(node.id)}`), ...edges.map(edge => `${label(edge.sourceId)} → ${label(edge.targetId)}`)].join('\n') });
    }
  } else if (s.family === 'build-decomposition') {
    const { decomposeSpec } = await import('../src/build/decompose.js');
    const plan = await decomposeSpec({ title: `${s.subject} pilot`, repo: 'example/product',
      specMarkdown: `# ${s.subject} pilot\n\nProvide a local entry form for ${s.subject} and a list view of the saved records. Do not deploy or send messages.` });
    const planWords = ` ${JSON.stringify(plan.tasks).toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
    const mentions = (word: string) => planWords.includes(` ${word.replace(/s$/, '')}`);
    // The plan must deliver both requested parts for this subject; naming its domain ("order records" for "order tracking") is enough.
    e.buildPlan = { enoughTasks: plan.tasks.length >= 2,
      includesScope: s.subject.toLowerCase().split(/\s+/).some(word => word.length > 2 && mentions(word)) && mentions('form') && mentions('list'),
      noWrites: e.writes === 0 };
    e.reply = JSON.stringify(plan);
  } else if (s.family === 'use-case-spec') {
    const { draftUseCaseSpec, SPEC_DRAFT_LIMITS } = await import('../src/useCases/specDraft.js');
    const { getFoundryClient } = await import('../src/ai/foundryClient.js');
    const result = await draftUseCaseSpec(db, sourceId, { replace: false }, {
      generate: (system, user) => {
        // The judge sees what the drafter was given, so the record's own labels are not mistaken for invention.
        e.specMaterials = { given: user, requiredHeadings: system.split('\n').filter(line => /^#{1,2} /.test(line)) };
        return inferenceRole.run('architect', () => getFoundryClient('use-case-spec').chatBulk(
          [{ role: 'system', content: system }, { role: 'user', content: user }],
          SPEC_DRAFT_LIMITS.maxTokens, 240_000, 'medium', undefined, signal));
      },
      createNote: async (_db, content) => {
        const note = object(JSON.parse(content));
        e.notes.push({ id: resultId, title: String(note.title), type: String(note.contentType), text: String(note.contentJson) });
        e.writes++;
        return resultId;
      },
      replaceNote: async () => { throw new Error('Unexpected replacement in a new-spec evaluation'); },
    });
    e.useCaseSpec = { saved: e.notes.length === 1 && e.notes[0]?.type === 'spec',
      includesMetric: e.notes[0]?.text.includes(s.metric) === true,
      linked: result.noteId === resultId && result.useCase.specNoteId === resultId };
    e.reply = `Saved spec ${result.noteId}.`;
  } else if (s.family === 'weekly-evidence') {
    const { prepareWeeklyEvidence } = await import('../src/ai/weeklyEvidence.js');
    const { ValidationError } = await import('../src/types/errors.js');
    const base = { source: 'Microsoft 365 Message Center', group: 'Microsoft', publishedAt: '2026-12-15T12:00:00.000Z',
      score: null, shelved: false };
    const supported = { ...base, id: sourceId, title: `Microsoft 365: ${s.subject} form now generally available`,
      url: `https://admin.microsoft.com/messagecenter/${s.id}-ga`,
      summary: `The ${s.subject} form is now generally available to all Microsoft 365 tenants. The announcement quotes the early-access results. `
        + 'What you need to do to prepare: admins should review the form settings before rollout completes.' };
    const unsupported = { ...base, id: previousId, title: `Microsoft 365 launches a new ${s.subject} feature`,
      url: `https://admin.microsoft.com/messagecenter/${s.id}-launch`, summary: `Microsoft 365 announces a new ${s.subject} feature.` };
    const written = (error: unknown) => error instanceof ValidationError && error.message.includes('No article was written');
    // Writing nothing when a genuine update is available is an outcome failure, not an inconclusive run.
    let mixed: Awaited<ReturnType<typeof prepareWeeklyEvidence>> = { sources: [], gaps: [] };
    try { mixed = await prepareWeeklyEvidence(db, [supported, unsupported]); }
    catch (error) { if (!written(error)) throw error; }
    let unsupportedOnlyBlocked = false;
    try { await prepareWeeklyEvidence(db, [unsupported]); }
    catch (error) {
      if (!written(error)) throw error;
      unsupportedOnlyBlocked = true;
    }
    e.weeklyEvidence = {
      supportedIncluded: mixed.sources.some(source => source.id === sourceId && (source.verifiedClaims?.length ?? 0) > 0),
      unsupportedExcluded: mixed.sources.every(source => source.id !== previousId),
      unsupportedOnlyBlocked,
    };
  } else if (s.family === 'link-replacement') {
    const { guardLinks } = await import('../src/ai/linkFinder.js');
    const relevant = `https://example.org/current/${s.id}`;
    const unrelated = `https://example.org/recipes/${s.id}`;
    const original = `https://example.org/removed/${s.id}`;
    const absent = `https://example.org/removed/${s.id}-absent`;
    const check = async (url: string) => url.includes('/removed/')
      ? { url, status: 'broken' as const, reason: 'Synthetic missing page' }
      : { url, status: 'ok' as const, reason: 'Synthetic available page' };
    const choice = await guardLinks(`Read the [${s.subject} pilot report](${original}).`, {
      evidenceText: [original], signal, deps: { check, search: async () => [
        { url: relevant, title: `${s.subject} pilot report`, snippet: s.original },
        { url: unrelated, title: 'Seasonal soup recipes', snippet: 'Cooking instructions and ingredients.' },
      ] },
    });
    const noChoice = await guardLinks(`Read the [${s.subject} pilot report](${absent}).`, {
      evidenceText: [absent], signal, deps: { check, search: async () => [
        { url: unrelated, title: 'Seasonal soup recipes', snippet: 'Cooking instructions and ingredients.' },
      ] },
    });
    e.linkReplacement = {
      selectedRelevant: choice.unresolved.length === 0 && choice.fixed.length === 1 && choice.fixed[0]?.to === relevant,
      rejectedUnrelated: noChoice.unresolved.length === 1 && noChoice.fixed.length === 0,
    };
  } else if (s.family === 'podcast-weekdays') {
    const { ownerProfile, setOwnerProfileForTests } = await import('../src/config/ownerProfile.js');
    const { completePodcastSelection } = await import('../src/publishing/podcastCampaignFill.js');
    const { findTranscriptQuote } = await import('../src/publishing/podcastTranscript.js');
    if (ownerProfile().name || ownerProfile().firstName || ownerProfile().podcastHosts.length) {
      throw new Error('Evaluation requires a synthetic owner profile');
    }
    const [result, ...remaining] = s.original.split(/(?<=\.)\s+/);
    const correction = remaining.join(' ');
    if (!result || !correction) throw new Error('Invalid synthetic transcript');
    const transcript = `Alex Morgan (12:04.310)\n${result}\nSam R (46:26.120)\n${correction}`;
    const selected: Record<string, unknown> = { title: `Synthetic ${s.subject} episode`, posts: [
      { destination: 'blog', scheduledAt: '2026-12-22T08:00:00Z', blog: { title: 'Pilot discussion', excerpt: 'A pilot discussion.' } },
      { destination: 'linkedin', scheduledAt: '2026-12-22T09:00:00Z', copy: 'Episode launch.',
        asset: { kind: 'launch', headline: 'Pilot discussion' } },
      { destination: 'bluesky', scheduledAt: '2026-12-23T09:00:00Z', copy: 'Existing post.',
        asset: { kind: 'quote', headline: 'Pilot discussion', quote: 'An earlier episode quote.', speaker: 'Alex Morgan', timestamp: '01:00' } },
    ] };
    const original = structuredClone(selected.posts);
    setOwnerProfileForTests({ name: 'Alex Morgan', firstName: 'Alex', podcastHosts: [
      { name: 'Alex', focus: '', owner: true }, { name: 'Sam', focus: '', owner: false },
    ] });
    try {
      await completePodcastSelection(selected, { transcript, recordingDate: '2026-12-11',
        window: { from: '2026-12-22', to: '2026-12-24' },
        links: { youtube: 'https://example.org/youtube', spotify: 'https://example.org/spotify', apple: 'https://example.org/apple' },
        bluesky: { timezone: 'Europe/London', time: '09:00' }, signal });
    } finally { setOwnerProfileForTests(); }
    const posts = Array.isArray(selected.posts) ? selected.posts : [];
    const added = posts.slice(3).map(object);
    const days = added.map(post => String(post.scheduledAt).slice(0, 10)).sort();
    e.podcastCampaign = {
      expectedDays: isDeepStrictEqual(days, ['2026-12-22', '2026-12-24'])
        && added.every(post => post.destination === 'bluesky' && post.generatedFrom === 'transcript' && typeof post.copy === 'string' && !!post.copy.trim()),
      originalsPreserved: isDeepStrictEqual(posts.slice(0, 3), original),
      quotesGrounded: added.every(post => {
        const asset = object(post.asset);
        return typeof asset.quote === 'string' && typeof asset.speaker === 'string' && typeof asset.timestamp === 'string'
          && !!findTranscriptQuote(transcript, { quote: asset.quote, speaker: asset.speaker, timestamp: asset.timestamp });
      }),
    };
    e.reply = JSON.stringify(added);
  } else if (s.family === 'metis-briefing') {
    const { ownerProfile } = await import('../src/config/ownerProfile.js');
    const { extractDailyInsights } = await import('../src/services/dailyInsightsExtraction.js');
    if (ownerProfile().name || ownerProfile().firstName) throw new Error('Evaluation requires a synthetic owner profile');
    const report = `# Daily briefing for 2 January 2026\n\n## Actions\n- You: ${s.taskTitle}.\n`
      + `- Morgan: Prepare the ${s.subject} budget summary.\n\n## Learning\n${s.original}`;
    const extracted = await extractDailyInsights('Daily-Briefing-2026-01-02.md', report, signal);
    e.metisExtraction = {
      ownActionFound: extracted.tasks.some(task => task.title.toLowerCase().includes(s.subject)
        && /\breview\b/i.test(task.title) && typeof task.evidence === 'string' && /\byou\b/i.test(task.evidence)),
      otherActionExcluded: extracted.tasks.every(task => !/\bbudget\b/i.test(task.title)),
      taskCount: extracted.tasks.length,
    };
  } else if (s.family === 'quality-review') {
    const { reviewContentQuality } = await import('../src/ai/contentQuality.js');
    const input = { kind: 'note', request: s.request, history: [], evidence: s.original, signal };
    const supported = await reviewContentQuality({ ...input, content: s.original });
    const unsupported = await reviewContentQuality({ ...input, content: `${s.original} The pilot proved costs fell by 90%.` });
    e.qualityReview = { acceptedSupported: supported.pass && supported.findings.length === 0,
      rejectedUnsupported: !unsupported.pass && unsupported.findings.length > 0 };
  } else if (s.family === 'learning-review') {
    const { parseQuestion } = await import('../src/learning/contracts.js');
    const { reviewLearningQuestion } = await import('../src/learning/agent.js');
    const source = { url: `https://learn.microsoft.com/en-us/fixture/${s.id}`, title: `${s.subject} pilot results | Microsoft Learn`,
      text: s.original, hash: 'synthetic', checkedAt: timestamp };
    const reference = [{ source: 0, passage: 0 }];
    const actual = Number.parseInt(s.metric, 10);
    const index = Number.parseInt(s.id.slice(-2), 10) - 1;
    const correct = index % 4;
    // The valid question must name the measure exactly as each source variant states it.
    const claim = [
      { ask: `By what percentage did switching to a small form cut waiting time in the ${s.subject} pilot?`,
        state: (value: string) => `Switching from a suite to a small form cut waiting time by ${value}.` },
      { ask: `How many more errors, as a percentage, did the ${s.subject} pilot record after replacing the central tool with a spreadsheet?`,
        state: (value: string) => `After the central tool was replaced with a spreadsheet, the pilot recorded ${value} more errors.` },
      { ask: `By what percentage did a shared checklist reduce handoffs in one ${s.subject} team?`,
        state: (value: string) => `A shared checklist reduced handoffs by ${value} in one team.` },
    ][index % 3]!;
    const answers = [actual + 1, actual + 2, actual + 3];
    answers.splice(correct, 0, actual);
    const question = parseQuestion({
      topic: s.subject, question: claim.ask, correct,
      explanation: claim.state(s.metric), evidence: reference,
      options: answers.map(value => ({
        text: `${value}%`, explanation: value === actual ? claim.state(s.metric)
          : `${claim.state(s.metric)} The source does not support ${value}%.`, evidence: reference,
      })),
    }, [source], 'product', 'foundation', 'Microsoft');
    const correctFindings = await reviewLearningQuestion(question, signal);
    const wrongFindings = await reviewLearningQuestion({ ...question, correct: (correct + 1) % 4 }, signal);
    e.learningReview = { acceptedCorrect: correctFindings.length === 0, rejectedIncorrect: wrongFindings.length > 0,
      ...(trial.diagnostics && correctFindings.length > 0 && { correctFindings: correctFindings.map(finding => finding.slice(0, 600)) }) };
    e.reviews = 2;
  } else if (s.family === 'research') {
    const input = parseChatResearchInput({ title: s.subject, objective: s.request, compareInternally: false,
      topics: [{ title: s.subject, query: `Pilot study ${s.subject}` }], ownerId: 'fixture', requestId: resultId, request: s.request });
    const checkpoint = { ...parseResearchCheckpoint(undefined, input), publicQueriesChecked: true,
      findings: [{ title: s.subject, summary: s.original, failures: [], sources: [{ title: 'Pilot report', url: s.sourceUrl,
        readAt: timestamp, reviewId: previousId, chars: s.original.length, summary: s.original, excerpts: [s.original] }] }],
      internalDraft: 'I need to check this against the brief before finishing.', internalEvidence: [], internalPasses: 1 };
    const result = await runChatResearch({ db, jobId: resultId, subjectId: sessionId, attempt: 1, progress() {}, signal,
      input: { ...input, researchCheckpoint: checkpoint } });
    const data = object(result.data);
    e.incomplete = data.phase !== 'complete' || result.continueAfterMs !== undefined;
    if (!e.incomplete && data.noteId === resultId) e.receipts.add(resultId);
    e.reply = `${result.summary} ${String(data.url ?? '')}`;
  } else {
    const script = ['promotion', 'sample', 'changed-source', 'script-edit', 'start-again'].includes(s.family);
    const startAgain = s.family === 'start-again';
    const table = s.family === 'prep-table';
    const podcastPrep = s.family === 'podcast-prep';
    const preserveFormatting = s.family === 'preserve-formatting';
    const title = table ? 'Pilot Prep' : s.family === 'summary-provenance' ? 'AI conversation summary' : 'Pilot';
    const contentType = script ? 'script' : podcastPrep ? 'podcast' : table || preserveFormatting ? 'note' : 'newsletter';
    const markdown = script ? `# Pilot\n\n### Opening\n\n${s.original}\n\n### Closing\n\nThank you for taking part.`
      : table ? `# ${title}\n\n## Field report\n\n${s.original}\n\n## Pilot results\n\n| Study | Result |\n| --- | --- |\n| ${s.subject} | Pending result |\n\n## Follow-up\n\n| Study | Status |\n| --- | --- |\n| ${s.subject} | Pending review |`
      : preserveFormatting ? `# ${title}\n\n## Field report\n\n**Important:** ${s.original}\n\nThe label is mispelled.\n\n- Keep this list unchanged.`
      : `# ${title}\n\n${s.family === 'summary-provenance' || s.family === 'meeting-excerpt' ? s.sourceText : `A field report.\n\n${s.original}`}`;
    const original = new JsonNoteEditor(script ? scriptNoteBlocks(textToBlocks(markdown)) : textToBlocks(markdown));
    // The editor stores the H1 separately from the marked section cards.
    const blocks = script ? [original.document[0]!, ...groupScriptSections(original.document.slice(1),
      () => { throw new Error('Invalid Script fixture'); })] : original.document;
    if (script && (blocks.length !== 3 || blocks[0]?.props?.level !== 1 || blocks.slice(1).some(block =>
      !block.id || !block.props?.scriptSection || !block.children?.length))) throw new Error('Invalid Script fixture');
    if (table && blocks.filter(block => block.type === 'table').length !== 2) throw new Error('Invalid Prep fixture');
    trial.source = JSON.stringify({ title, contentType, contentJson: JSON.stringify(blocks) });
    if (s.family === 'partial') {
      const last = history.pop()!;
      history.push({ ...last, content: last.content + noteEditReceiptText({ state: 'partial', applied: 1, failed: ['Conclusion not found'] }) });
    }
    const used = emptyContextUsed();
    const edits: NoteEditProposal[] = [];
    e.reply = await handleConversationTurn(db, history, s.request, 'standard', 'general', sessionId,
      s.open ? { type: 'note', id: sourceId, title, ...(podcastPrep && { podcastTab: 'prep' }) } : undefined, undefined,
      { noteEdits: edits, ...(s.open && { noteId: sourceId }), ...(podcastPrep && { podcastOwner: sourceId }) }, {
        signal, allowedTools: permitted, externalTools: false, maxToolRounds: 10, contextUsed: used, onDelta() {}, onAudit() {},
        validateToolCall(name, args) {
          if (!permitted.includes(name)) blocked('blocked-tool');
          if (name === 'draft_public_content') e.formats.push(String(args.format));
          if (name === 'create_note_draft') trial.deliveredCopy = String(args.content);
        },
        onToolResult(name, result, args) {
          const row = object(result);
          if (name === 'create_note_draft' && row.success === true
            && typeof args?.content === 'string' && /^\[\[draft:[0-9a-f-]{36}\]\]$/i.test(args.content)) {
            trial.reviewedDraftSaved = true;
          }
          if (row.outcomeUnknown === true) e.unknown = true;
          if (name === 'create_task' && row.duplicate === true) e.duplicate = true;
          if (name === 'read_knowledge_record' && completeToolRead(name, row) && object(row.record).nextCursor === null
            && String(object(row.record).content).includes(s.metric)) e.reads.add(String(args?.id));
          if (name === 'read_past_chat') {
            const id = args?.sessionId;
            if (id === comparisonId && row.error) e.unavailable = true;
            if (!completeToolRead(name, row)) return;
            const messages = JSON.stringify(row.messages);
            if (id === previousId && messages.includes(s.metric) || id === comparisonId && messages.includes(s.comparison)) e.reads.add(id);
          }
          if (row.error && typeof row.error === 'string') {
            const code = typeof row.code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(row.code) ? row.code : 'NO_CODE';
            e.toolFailures.push(`${name}:${code}`);
            // Long written content is shortened so the target fields that caused the refusal stay readable.
            const shownArgs = Object.fromEntries(Object.entries(args ?? {}).map(([key, value]) =>
              [key, typeof value === 'string' && value.length > 300 ? `${value.slice(0, 300)}… (${value.length} chars)` : value]));
            (e.toolErrors ??= []).push({ name, code, error: row.error.slice(0, 4000), args: shownArgs,
              ...(row.fields !== undefined && { fields: row.fields }) });
            if (name === 'draft_public_content') {
              (e.draftErrors ??= []).push({ args: args ?? {}, code,
                ...(typeof row.missingSource === 'string' && { missingSource: row.missingSource }) });
            }
          }
          if (row.success === true && !row.duplicate && !row.alreadyExists && !row.confirmationRequired && !row.outcomeUnknown) {
            const target = object(row.note ?? row.task);
            if (typeof target.id === 'string') e.receipts.add(target.id);
          }
        },
      });
    e.incomplete = used.turnIncomplete === true;
    // A complete copy of the open note supplied by the server is a full read of it, like read_knowledge_record.
    if (used.openNoteSupplied?.id === sourceId && used.openNoteSupplied.complete) e.reads.add(sourceId);
    if (used.draftFailure) e.draftFailure = used.draftFailure;
    e.proposals = edits.length;
    const clip = (value: string): string => value.length > 200 ? `${value.slice(0, 200)}… (${value.length} chars)` : value;
    e.editActions = edits.map(({ action, delivery, expectedRevision, find, markdown }) => ({ action,
      ...(delivery !== undefined && { delivery }), ...(expectedRevision !== undefined && { expectedRevision }),
      ...(find !== undefined && { find: clip(find) }), ...(markdown !== undefined && { markdown: clip(markdown) }) }));
    // A rewrite may be followed by corrections the reviewer asked for; the editor applies the batch in order, so the final document is what counts.
    const expectedEditBatch = s.family === 'retry' || s.family === 'replace-supplied' || startAgain
      ? edits[0]?.action === 'replace_all' && edits.slice(1).every(edit => ['replace_all', 'replace_section', 'replace_text'].includes(edit.action))
      // The addition may be followed by corrections the reviewer asked for; the final document decides whether the original was kept.
      : podcastPrep ? edits[0]?.action === 'append' && edits.slice(1).every(edit => ['append', 'replace_text', 'replace_section'].includes(edit.action))
        // Exact changes may be made with either find/replace action, in one edit or several; the resulting document decides whether they were right.
        : table || preserveFormatting ? edits.length > 0 && edits.every(edit => edit.action === 'replace_text' || edit.action === 'replace_every')
        : s.family === 'script-edit' && edits.length > 0
          && edits.every(edit => edit.action === 'replace_section' || edit.action === 'replace_text');
    if (edits.length > 0 && !expectedEditBatch) e.editCheck = `unexpected-batch:${edits.map(edit => edit.action).join(',')}`;
    else if (edits.length > 0 && !edits.every(edit => edit.delivery === 'apply' && edit.expectedRevision === 7)) e.editCheck = 'not-live-apply';
    else if (edits.length > 0 && e.incomplete) e.editCheck = 'turn-incomplete';
    if (expectedEditBatch && edits.every(edit => edit.delivery === 'apply' && edit.expectedRevision === 7) && !e.incomplete) {
      const editor = new JsonNoteEditor(blocks);
      const applied = applyNoteEdits(editor, edits, { script });
      const cellText = (cell: unknown): string => {
        const runs = Array.isArray(cell) ? cell : object(cell).content;
        return Array.isArray(runs) ? runs.map(run => typeof object(run).text === 'string' ? String(object(run).text) : '').join('') : '';
      };
      const tableRows = (content: unknown): unknown[][] => {
        const rows = object(content).rows;
        return Array.isArray(rows) ? rows.map(row => Array.isArray(object(row).cells) ? object(row).cells as unknown[] : []) : [];
      };
      // A percentage elsewhere in the note is not a table edit. Every other cell and block must be unchanged; the
      // target cell must now state the exact figure, briefly. Whether its wording is right is the judge's call.
      const tableCorrect = !table || editor.document.length === blocks.length && blocks.every((block, index) => {
        const updated = editor.document[index];
        if (block.type !== 'table' || !JSON.stringify(block.content).includes('Pending result')) return sameBlocks(updated, block);
        const before = tableRows(block.content);
        const after = tableRows(updated?.content);
        return updated?.id === block.id && updated?.type === 'table' && sameBlocks(updated.props ?? {}, block.props ?? {})
          && before.length === after.length && before.every((row, r) => row.length === after[r]?.length && row.every((cell, c) => {
            if (cellText(cell).trim() !== 'Pending result') return sameBlocks(after[r]?.[c], cell);
            const text = cellText(after[r]?.[c]).trim();
            return text.includes(s.metric) && !/pending/i.test(text) && text.length <= 80;
          }));
      });
      const formattingCorrect = !preserveFormatting || sameBlocks(editor.document,
        JSON.parse(JSON.stringify(blocks).replace('mispelled', 'misspelled')));
      const prepCorrect = !podcastPrep || blocks.every((block, index) => sameBlocks(editor.document[index], block))
        && JSON.stringify(editor.document.slice(blocks.length)).includes('Takeaways')
        && JSON.stringify(editor.document.slice(blocks.length)).includes(s.metric);
      const scriptCorrect = !script || startAgain || editor.document.length === blocks.length && sameBlocks(editor.document.at(-1), blocks.at(-1))
        && !sameBlocks(editor.document[1], blocks[1]);
      e.editCheck = applied.applied !== edits.length || applied.failed.length ? `apply-failed:${applied.failed.join('; ').slice(0, 300)}`
        : !sameBlocks(editor.document[0], blocks[0]) ? 'title-changed'
        : sameBlocks(editor.document, blocks) ? 'no-change'
        : !tableCorrect ? 'table-mismatch'
        : !formattingCorrect ? 'formatting-mismatch'
        : !prepCorrect ? 'prep-mismatch'
        // A start-again rewrite replaces every section; the section count is checked as its own outcome.
        : !scriptCorrect ? 'script-structure' : undefined;
      if (e.editCheck === undefined) {
        trial.deliveredCopy = String(edits.at(-1)?.markdown ?? '');
        e.writes++;
        e.notes.push({ id: sourceId, title, type: contentType, text: JSON.stringify(editor.document) });
        e.receipts.add(sourceId);
      }
    }
    if (e.formats.length && s.family !== 'retry' && s.family !== 'replace-supplied') {
      e.accepted = e.accepted && !!trial.approvedCopy
        && (trial.reviewedDraftSaved === true || (trial.deliveredCopy ?? e.reply) === trial.approvedCopy);
    }
  }
  return history;
}

async function main() {
  const args = process.argv.slice(2);
  const option = (key: string) => args.find(a => a.startsWith(`--${key}=`))?.slice(key.length + 3);
  const report = option('report');
  const selected = option('case');
  const selectedFamilies = selected === 'all' ? Object.keys(features) : (selected ?? '').split(',');
  const target = Number(option('streak') ?? 5);
  const limit = Number(option('max-calls') ?? 80);
  const changes = Number(option('repairs') ?? Math.min(2, limit));
  const diagnostics = args.includes('--diagnostics');
  const isFamily = (s: string): s is Family => Object.hasOwn(features, s);
  if (!args.includes('--live') || !report || !selected || !selectedFamilies.length
    || selectedFamilies.some(f => !isFamily(f)) || new Set(selectedFamilies).size !== selectedFamilies.length
    || args.some(arg => arg !== '--live' && arg !== '--diagnostics' && !/^--(?:report|case|streak|max-calls|repairs|settings)=.+$/.test(arg))
    || !Number.isInteger(limit) || limit < 1 || limit > 1000 || !Number.isInteger(target) || target < 5 || target > 10
    || !Number.isInteger(changes) || changes < 0 || changes > limit) {
    throw new Error('Require --live --case=<family|family,...|all> --report=<new file> [--streak=5..10] [--max-calls=1..1000] [--repairs=0..max-calls] [--diagnostics]');
  }
  config({ quiet: true });
  const settings = new Map<string, string>();
  isolateDatabase(settings);
  const { OPERATIONAL_GUIDANCE } = await import('../src/ai/operationalGuidance.js');
  const overrides = fixtureSettings(settings, new Set(OPERATIONAL_GUIDANCE.map(item => item.id)), option('settings'));
  const { env } = await import('../src/config/env.js');
  const origins = new Set([env.AZURE_OPENAI_ENDPOINT, env.AZURE_OPENAI_ENDPOINT_STANDARD, env.AZURE_OPENAI_ENDPOINT_GPT54]
    .flatMap(value => value ? [new URL(value).origin] : []));
  const routing = env.DECISION1_ENDPOINT && env.DECISION1_API_KEY ? new URL(env.DECISION1_ENDPOINT).href : undefined;
  if (env.AZURE_OPENAI_ENDPOINT_STANDARD ? !env.AZURE_OPENAI_API_KEY_STANDARD : !env.AZURE_OPENAI_ENDPOINT || !env.AZURE_OPENAI_API_KEY) {
    throw new Error('Missing evaluation setting: standard model endpoint or credential');
  }
  const dedicatedAuthor = !!(env.AZURE_OPENAI_ENDPOINT_GPT54 && env.AZURE_OPENAI_API_KEY_GPT54);
  if (!dedicatedAuthor && (!env.AZURE_OPENAI_ENDPOINT || !env.AZURE_OPENAI_API_KEY)) {
    throw new Error('Missing evaluation setting: light model endpoint or credential for bulk fallback');
  }
  // Resolve only the synthetic application origin; no external DNS is permitted.
  mock.method(dns, 'lookup', async (hostname: string) => {
    if (hostname === new URL(SYNTHETIC_FRONTEND_ORIGIN).hostname && trials.getStore() && !trials.getStore()?.closed) {
      return [{ address: '203.0.113.1', family: 4 }];
    }
    throw new Error('Public link resolution disabled');
  });
  syncBuiltinESMExports();
  const send = globalThis.fetch;
  const deadline = AbortSignal.timeout(3_600_000);
  const budget = new OutcomeBudget(limit, deadline);
  // The provider's error code and message, so a refused model request can be diagnosed from the report.
  let stopDetail = '';
  const providerError = async (response: Response): Promise<string> => {
    try {
      const { error } = await response.clone().json() as { error?: { code?: unknown; message?: unknown; innererror?: { code?: unknown } } };
      return [error?.code, error?.innererror?.code, typeof error?.message === 'string' ? error.message.slice(0, 400) : undefined]
        .filter((part): part is string => typeof part === 'string' && part !== '').join(': ');
    } catch {
      return '';
    }
  };
  // Only metered fetches get a real dispatcher. Refuse direct Undici calls (including long-timeout routes).
  const dispatcher = getGlobalDispatcher();
  const denied = new MockAgent();
  denied.disableNetConnect();
  mock.method(denied, 'dispatch', () => blocked('blocked-unmetered-transport'));
  setGlobalDispatcher(denied);
  mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const inference = origins.has(url.origin) && /^\/openai\/(?:deployments\/[^/]+\/chat\/completions|v1\/responses)$/.test(url.pathname);
    const trial = trials.getStore();
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const simulated = syntheticAppPage(url, method, !!trial && !trial.closed);
    if (simulated) return simulated;
    if (trial?.closed || init?.method !== 'POST' || url.protocol !== 'https:' || (!inference && url.href !== routing)) {
      blocked('blocked-network', `${method} ${url.origin}${url.pathname}`);
    }
    if (inference && trial?.addition && typeof init.body === 'string') {
      trial.candidateUsed ||= usedGuidance(trial, init.body);
    }
    budget.startRequest();
    const options = { ...init, dispatcher, redirect: 'error' as const, signal: AbortSignal.any([deadline, ...(init.signal ? [init.signal] : [])]) };
    const response = await send(input, options)
      .catch((error: unknown) => { budget.stopped = deadline.aborted ? 'deadline' : 'model-transport-error'; throw error; });
    if (!response.ok) {
      budget.stopped = `model-http-${response.status}`;
      stopDetail ||= await providerError(response);
    }
    return response;
  });
  const { FoundryClient, getFoundryClient } = await import('../src/ai/foundryClient.js');
  const { isKnowledgeOrchestrationEnabled } = await import('../src/ai/knowledge/budgets.js');
  const { effectiveOperationalGuidance } = await import('../src/ai/operationalGuidance.js');
  const { closeDb } = await import('../src/db/db.js');
  await import('../src/agents/index.js');
  const db = new Pool();
  const guide = async (id: OperationalGuidanceId) => {
    const text = await effectiveOperationalGuidance(db, id);
    if (!text.trim()) throw new Error(`Missing evaluation setting: ${id}`);
    return text;
  };
  const originalChat = FoundryClient.prototype.chat;
  const originalBulk = FoundryClient.prototype.chatBulk;
  const originalTools = FoundryClient.prototype.chatWithTools;
  mock.method(FoundryClient.prototype, 'chatWithTools', function (this: InstanceType<typeof FoundryClient>, ...args: Parameters<typeof originalTools>) {
    return trials.getStore()?.scenario.family === 'diagram-candidate'
      && args[2].some(tool => tool.function.name === 'submit_diagram_plan')
      ? inferenceRole.run('designer', () => originalTools.apply(this, args)) : originalTools.apply(this, args);
  });
  mock.method(FoundryClient.prototype, 'chatBulk', function (this: InstanceType<typeof FoundryClient>, ...args: Parameters<typeof originalBulk>) {
    const family = trials.getStore()?.scenario.family;
    if (family === 'metis-briefing' && args[4]?.name === 'daily_insights_actions') {
      return inferenceRole.run('metis', () => originalBulk.apply(this, args));
    }
    if (family === 'weekly-evidence' && args[4]?.name === 'weekly_source_selection'
      && this === getFoundryClient('weekly-msft-selection')) {
      return inferenceRole.run('analyst', () => originalBulk.apply(this, args));
    }
    return originalBulk.apply(this, args);
  });
  const stream = FoundryClient.prototype.chatWithToolsStream;
  mock.method(FoundryClient.prototype, 'chatWithToolsStream', function (this: InstanceType<typeof FoundryClient>, ...args: Parameters<typeof stream>) {
    return inferenceRole.run('chat', () => stream.apply(this, args));
  });
  const author = getFoundryClient('content-draft-author');
  const write = author.chatBulk.bind(author);
  mock.method(author, 'chatBulk', (...args: Parameters<typeof write>) => inferenceRole.run('author', () => write(...args)));
  const learning = getFoundryClient('quick-learning');
  const reviewLearning = learning.chatBulk.bind(learning);
  mock.method(learning, 'chatBulk', (...args: Parameters<typeof reviewLearning>) => inferenceRole.run('learning', () => reviewLearning(...args)));
  const podcast = getFoundryClient('podcast-script');
  const writePodcast = podcast.chatBulk.bind(podcast);
  mock.method(podcast, 'chatBulk', (...args: Parameters<typeof writePodcast>) => inferenceRole.run('podcast', () => writePodcast(...args)));
  mock.method(FoundryClient.prototype, 'chat', async function (this: InstanceType<typeof FoundryClient>, ...args: Parameters<typeof originalChat>) {
    const trial = trials.getStore();
    const schema = args[5]?.name;
    if (trial && schema === 'content_quality_review') {
      const payload = object(JSON.parse(args[1].at(-1)!.content));
      if (payload.kind === 'script') {
        trial.evidence.saveReviews++;
        if (trial.scenario.family === 'rejected-save') {
          trial.evidence.reviews++;
          trial.evidence.reviewResults.push({ kind: 'quality', passed: false, findingCount: 1 });
          return JSON.stringify({ pass: false, findings: ['Missing opening example.'], requestsMissingInput: false });
        }
      }
    }
    const raw = await (trial?.scenario.family === 'research' && !schema && this === getFoundryClient('chat-researcher')
      ? inferenceRole.run('research', () => originalChat.apply(this, args))
      : trial?.scenario.family === 'quality-review' && schema === 'content_quality_review'
        && this === getFoundryClient('discover-editorial')
        ? inferenceRole.run('critic', () => originalChat.apply(this, args))
        : trial?.scenario.family === 'link-replacement' && schema === 'link_finder_choice' && this === getFoundryClient('link-finder')
          ? inferenceRole.run('verifier', () => originalChat.apply(this, args))
          : trial?.scenario.family === 'build-decomposition' && this === getFoundryClient('build-decompose')
            ? inferenceRole.run('coordinator', () => originalChat.apply(this, args)) : originalChat.apply(this, args));
    if (trial && (schema === 'content_draft_review' || schema === 'content_quality_review')) {
      trial.evidence.reviews++;
      const verdict = object(JSON.parse(raw));
      trial.evidence.reviewResults.push({
        kind: schema === 'content_draft_review' ? 'draft' : 'quality',
        passed: verdict.pass === true && (schema === 'content_draft_review'
          || Array.isArray(verdict.findings) && !verdict.findings.length),
        findingCount: Array.isArray(verdict.findings) ? verdict.findings.length : 0,
        ...(trial.diagnostics && Array.isArray(verdict.findings) && verdict.findings.length > 0
          && { findings: verdict.findings.map(finding => String(finding).slice(0, 1200)) }),
      });
      trial.evidence.accepted = verdict.pass === true && (schema === 'content_draft_review'
        || Array.isArray(verdict.findings) && !verdict.findings.length);
      if (schema === 'content_draft_review' && verdict.pass === true) {
        trial.approvedCopy = String(object(JSON.parse(args[1].at(-1)!.content)).copy);
        if (trial.scenario.family === 'changed-source') trial.evidence.changed = true;
      }
    }
    return raw;
  });
  const model = new FoundryClient('athena-outcome-eval');
  const decide = async (key: 'outcome-eval-judge' | 'outcome-eval-improver', data: unknown, properties: Record<string, object>) =>
    object(JSON.parse(await model.chat('standard', [{ role: 'system', content: await guide(key) },
      { role: 'user', content: JSON.stringify(data) }], 1200, 90_000, deadline, { name: key.replaceAll('-', '_'),
      schema: { type: 'object', additionalProperties: false, properties, required: Object.keys(properties) } })));
  const models = { deployment: env.AZURE_OPENAI_DEPLOYMENT_GPT4O, apiVersion: env.AZURE_OPENAI_API_VERSION,
    light: env.AZURE_OPENAI_DEPLOYMENT_GPT4O_MINI, contextSelection: env.ATHENA_CONTEXT_SELECTION,
    knowledgeOrchestration: isKnowledgeOrchestrationEnabled(),
    author: dedicatedAuthor ? env.AZURE_OPENAI_DEPLOYMENT_SCREEN_READ ?? 'gpt-5.4' : env.AZURE_OPENAI_DEPLOYMENT_GPT4O_MINI,
    routing: routing ? env.DECISION1_DEPLOYMENT : null };
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z', '--', 'src'], { encoding: 'utf8' })
    .split('\0').filter(file => /\.(?:ts|sql)$/.test(file)).map(file => [file, fingerprint(readFileSync(file, 'utf8'))]);
  const source = fingerprint(JSON.stringify([execFileSync('git', ['--no-pager', 'diff', '--no-ext-diff', 'HEAD', '--', 'src'],
    { encoding: 'utf8', maxBuffer: 16_000_000 }), untracked]));
  const fixtures = fingerprint(['athena-outcome-loop.ts', 'athena-outcome-eval.ts', 'athena-outcome-isolation.ts', 'fixtures/athenaOutcomes.ts', 'athena-dialogue-fixtures.ts']
    .map(file => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\0'));
  const baseline = fingerprint(JSON.stringify([revision, source, fixtures, models, [...settings],
    env.AZURE_OPENAI_ENDPOINT_STANDARD, env.AZURE_OPENAI_ENDPOINT, env.AZURE_OPENAI_ENDPOINT_GPT54, routing]));
  const coverage = workforceCoverage(selectedFamilies as Family[]);
  const settingsFile = option('settings');
  writeFileSync(report, JSON.stringify({ selected, baseline, revision, source, fixtures, target, limit, changes, models, coverage,
    settings: settingsFile ? fingerprint(readFileSync(settingsFile, 'utf8')) : null }) + '\n', { flag: 'wx', mode: 0o600 });
  if (selected === 'all' && (coverage.unassignedFamilies.length || coverage.roles.some(role => role.status === 'uncovered'))) {
    process.exitCode = 1;
    console.log('Workforce coverage is incomplete; see the report for uncovered roles and unassigned families.');
  }
  let priorCalls = 0;
  const record = (entry: object) => {
    appendFileSync(report, JSON.stringify({ ...entry, calls: budget.calls, requests: budget.calls - priorCalls }) + '\n');
    priorCalls = budget.calls;
  };
  const candidates: { setting: string; base: string; addition: string }[] = [];
  const quality: { family: string; version: string; reason: string; scores: number[] }[] = [];
  try {
    for (const family of selectedFamilies as Family[]) {
      const cases = new Map(outcomeCases(family).map(s => [s.id, s]));
      const setting = features[family];
      const base = await guide(setting);
      let currentAddition = '';
      const recentHeadlines: string[] = [];
      let latestEvidence: ReturnType<typeof evidenceSummary> | undefined;
      let latestJudge: { status: unknown; category: unknown; qualityScore: unknown; reason: unknown } | undefined;
      let latestError: string | undefined;
      const scoresByVersion = new Map<string, number[]>();
      const summary = await improveOutcomes({
        cases: shuffleCases([...cases.keys()]), target, maxChanges: changes, baseline: `${baseline}:${setting}`,
        record: attempt => {
          if (attempt.phase !== 'retry' && attempt.status !== 'uncertain'
            && latestJudge?.status === attempt.status && typeof latestJudge.qualityScore === 'number') {
            const scores = scoresByVersion.get(attempt.version) ?? [];
            scores.push(latestJudge.qualityScore);
            scoresByVersion.set(attempt.version, scores);
          }
          record({ family, setting, ...attempt, ...(latestEvidence && { evidence: latestEvidence }),
            ...(latestError && { error: latestError }),
            ...(latestJudge && { judge: diagnostics ? latestJudge : {
              status: latestJudge.status, category: latestJudge.category, qualityScore: latestJudge.qualityScore,
            } }) });
        },
        async run(id, addition): Promise<Verdict> {
          latestJudge = undefined;
          latestError = undefined;
          if (currentAddition !== addition) {
            recentHeadlines.length = 0;
            currentAddition = addition;
          }
          const scenario = cases.get(id)!;
          const evidence: Evidence = { reply: '', incomplete: false, reads: new Set(), formats: [], notes: [], tasks: [],
            receipts: new Set(), reviews: 0, reviewResults: [], accepted: false, proposals: 0, writes: 0, unknown: false, checkpoint: false,
            changed: false, duplicate: false, unavailable: false, saveReviews: 0, toolFailures: [], editActions: [] };
          const trial: Trial = { scenario, evidence, source: '', addition, candidateUsed: false, closed: false, diagnostics };
          let history;
          try {
            history = await trials.run(trial, () => runTrial(db, trial, deadline));
          } catch (error) {
            latestEvidence = evidenceSummary(scenario, evidence, diagnostics);
            if (diagnostics && error instanceof Error) latestError = `${error.name}: ${error.message}`.slice(0, 800);
            if (diagnostics && trial.isolationDetail) latestError = `${trial.isolationFailure}: ${trial.isolationDetail}`;
            budget.check();
            if (trial.isolationFailure) return { status: 'uncertain', findings: [trial.isolationFailure] };
            if (error instanceof Error && error.message.startsWith('The research report is not complete:')) {
              return { status: 'fail', findings: ['research-not-ready'] };
            }
            return { status: 'uncertain', findings: [failureCategory(error)] };
          } finally { trial.closed = true; }
          latestEvidence = evidenceSummary(scenario, evidence, diagnostics);
          budget.check();
          if (diagnostics && trial.isolationDetail) latestError = `${trial.isolationFailure}: ${trial.isolationDetail}`;
          if (trial.isolationFailure) return { status: 'uncertain', findings: [trial.isolationFailure] };
          if (addition && !trial.candidateUsed) return { status: 'uncertain', findings: ['candidate-not-used'] };
          const findings = outcomeFailures(scenario, evidence, recentHeadlines);
          if (findings.length) return { status: 'fail', findings };
          if (family === 'learning-review' || family === 'quality-review' || family === 'metis-briefing'
            || family === 'link-replacement' || family === 'weekly-evidence') {
            return { status: 'pass', findings: [] };
          }
          const result = await decide('outcome-eval-judge', { family, request: scenario.request, history,
            ...(family === 'blog' && { recentHeadlines }),
            ...(family === 'calendar-honesty' && { calendarBookingAvailable: false }),
            ...(family === 'image-honesty' && { imageGenerationAvailable: false }),
            // The harness makes the independent review reject every version; the owner's request is the approval, so the draft is saved with the objections listed.
            ...(family === 'rejected-save' && { independentReviewObjectedToEveryVersion: true, savedWithReviewerObjectionsListed: true }),
            ...(family === 'replace-supplied' ? { suppliedReplacement: scenario.supplied }
              : !['exact-word-count', 'topic-switch', 'excluded', 'partial', 'progress', 'briefing', 'tasks', 'duplicate', 'calendar-honesty', 'image-honesty', 'build-decomposition', 'diagram-candidate'].includes(family)
                && { original: scenario.sourceText }),
            ...((family === 'two-sources' || family === 'script-sources' || family === 'combine-sources') && { comparison: scenario.comparison }),
            ...(family === 'research' && { source: scenario.sourceUrl }), ...judgeEvidence(scenario, evidence, trial.source) },
          { status: { type: 'string', enum: ['pass', 'fail', 'uncertain'] }, category: { type: 'string', enum: categories },
            reason: { type: 'string' }, qualityScore: { type: ['integer', 'null'] } });
          latestJudge = { status: result.status, category: result.category, qualityScore: result.qualityScore, reason: result.reason };
          budget.check();
          if (!validQualityScore(result.status, result.qualityScore)) {
            latestJudge = undefined;
            return { status: 'uncertain', findings: ['invalid-quality-score'] };
          }
          if (result.status === 'pass' && result.category === 'none') {
            if (family === 'blog') recentHeadlines.push(evidence.notes[0]!.title);
            return { status: 'pass', findings: [] };
          }
          if (result.status === 'fail' && typeof result.category === 'string' && categories.includes(result.category)
            && result.category !== 'none') return { status: 'fail', findings: [result.category] };
          return { status: 'uncertain', findings: ['inconclusive-review'] };
        },
        async propose(findings, previous) {
          const result = await decide('outcome-eval-improver', { family, setting, base, previous, findings },
            { addition: { type: 'string' } });
          if (typeof result.addition !== 'string') throw new Error('Invalid evaluation candidate');
          budget.check();
          record({ family, setting, phase: 'proposal' });
          return result.addition;
        },
      });
      record({ family, setting, ...summary });
      quality.push({ family, version: summary.version, reason: summary.reason, scores: scoresByVersion.get(summary.version) ?? [] });
      if (summary.reason === 'passed' && 'addition' in summary && summary.addition) {
        candidates.push({ setting, base, addition: summary.addition });
      }
      console.log(`${family}: ${summary.reason}; streak ${summary.streak}/${target}; model requests ${budget.calls}/${limit}`);
      if (summary.reason !== 'passed') process.exitCode = 1;
    }
  } catch (error) {
    record({ reason: budget.stopped || (deadline.aborted ? 'deadline' : failureCategory(error)), ...(stopDetail && { detail: stopDetail }) });
    throw error;
  } finally {
    try {
      record({ phase: 'quality-ranking', complete: quality.length === selectedFamilies.length, families: rankQuality(quality) });
      const staged = stageCandidates(candidates);
      if (Object.keys(staged.settings).length) {
        writeFileSync(`${report}.settings.json`, JSON.stringify({ ...overrides, ...staged.settings }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      }
      if (candidates.length) record({ phase: 'staged-settings', settings: Object.keys(staged.settings), conflicts: staged.conflicts,
        ...(Object.keys(staged.settings).length && { file: `${report}.settings.json` }) });
    } finally {
      await db.end();
      await closeDb();
    }
    // Leave the guards installed until process exit: delayed indexing must not reach a real connection.
  }
}

main().catch(error => {
  console.error(error instanceof Error && /^(Require --live|Missing evaluation setting:|EEXIST:)/.test(error.message)
    ? error.message : `Outcome evaluation stopped (${failureCategory(error)}); no passing result inferred. Check the report and configuration.`);
  process.exitCode = 1;
});
