import { ownerName } from '../config/ownerProfile.js';
import { coHostList } from '../podcasts/podcastHosts.js';
import { buildDialogueTurnPrompt, dialogueRequestText } from './dialoguePolicy.js';
import { DIALOGUE_PROMPTS } from './promptGuidance/dialogue.js';
export { isSmallTalk } from './dialoguePolicy.js';
import { isKnowledgeOrchestrationEnabled } from './knowledge/budgets.js';
import { podcastEditorialRules } from './podcastEditorial.js';
import { getProfileText } from './athenaMemory.js';
import { abortable } from './abortable.js';
import type { Pool } from 'pg';
import { getDb } from '../db/db.js';
import { CHAT_PROMPTS, type ChatPromptId } from './promptGuidance/chat.js';
import { downloadBlobAsText } from '../integrations/cms/blobClient.js';
import { env } from '../config/env.js';
import { formatRagContext, type RagWording } from './ragRetriever.js';
import { isCopilotImport } from './copilotImport.js';
import { formatMemoryContext } from './memoryRetriever.js';
import { formatDefinitionsContext } from './definitions.js';
import { getSessionProjectId } from './chatSessionStore.js';
import { loadCurrentProjectContext, formatCurrentProjectContext, type CurrentProjectContext } from './projectContext.js';
import { excludeUnrelatedWorkstream, type RoutingPrediction } from './decisionRouting.js';
import { embedBatch, cosineSimilarity, isEmbeddingConfigured } from './embeddings.js';
import { contextTagger, type ContextItemLayer, type ContextManifest, type ContextPlacement } from './contextManifest.js';
import { fitHistory, type HistoryFitOptions } from './historyBudget.js';
import { textTokens } from './knowledge/reviewContext.js';
import { recordTurnTrace } from './turnTrace.js';
import { conditionedGuidance, selectChatGuidance, selectedAway, whenSections } from './guidanceConditions.js';
import type { AiContext, ConversationMessage, ChatPageContext } from '../types/aiContext.js';

const STATIC_CONTEXT_BLOB = 'config/static-context.md';
const CONTEXT_BLOB_TIMEOUT_MS = 5_000;

/**
 * Stable identity and product role, independent of retrieved content. The owner's name comes from the owner profile;
 * owner-specific naming and work-environment facts come from editable guidance.
 */
const assistantIdentity = (guidance: ChatGuidance): string => [
  '## Your identity',
  ...editable(guidance, 'chat-identity', { ownerName: ownerName() }),
  ...editable(guidance, 'offering-name-rule'),
  ...editable(guidance, 'chat-working-viewpoint'),
  ...editable(guidance, 'chat-capabilities-overview'),
  ...editable(guidance, 'chat-runtime-identity'),
  ...editable(guidance, 'chat-subject-tracking'),
  ...editable(guidance, 'chat-outstanding-work'),
  ...editable(guidance, 'chat-work-environment'),
].join('\n');

/** The user's editable chat direction (feature guidance), keyed by prompt id; a missing entry is simply absent. */
export type ChatGuidanceId = ChatPromptId | (typeof DIALOGUE_PROMPTS)[number]['id'];
export type ChatGuidance = Partial<Record<ChatGuidanceId, string>>;

/**
 * Reads the active chat guidance in one query. A read failure never blocks a reply: the prompt is then built from
 * its code-owned parts only.
 */
export async function loadChatGuidance(
  db?: Pool, ids: readonly ChatGuidanceId[] = [...CHAT_PROMPTS.map((p) => p.id), ...DIALOGUE_PROMPTS.map((p) => p.id)],
): Promise<ChatGuidance> {
  try {
    const { rows } = await (db ?? getDb()).query<{ scope_value: ChatGuidanceId; content: string }>(
      `SELECT scope_value, content FROM athena_memories
        WHERE kind='instruction' AND status='active' AND scope_type='feature' AND scope_value = ANY($1::text[])
        ORDER BY created_at, id`, [[...new Set(ids)]]);
    const guidance: ChatGuidance = {};
    for (const row of rows) {
      const previous = guidance[row.scope_value];
      guidance[row.scope_value] = previous === undefined ? row.content : `${previous}\n${row.content}`;
    }
    return guidance;
  } catch (error) {
    console.warn('[contextBuilder] chat guidance could not be read; using the code-owned prompt parts only.', error);
    return {};
  }
}

/** One chat guidance entry's text, or '' when it is empty, deleted or unreadable. */
export async function chatGuidanceText(id: ChatPromptId, db?: Pool): Promise<string> {
  return (await loadChatGuidance(db, [id]))[id]?.trim() ?? '';
}

/**
 * {{name}} placeholders filled from vars; unknown placeholders are left as written.
 */
function fillPlaceholders(text: string, vars: Readonly<Record<string, string>>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key]! : match);
}

/**
 * The editable lines for one entry: none when it is empty, so the code-owned lines around it still stand.
 * {{name}} placeholders are filled from vars when given; unknown placeholders are left as written.
 */
function editable(guidance: ChatGuidance, id: ChatPromptId, vars?: Readonly<Record<string, string>>): string[] {
  const text = guidance[id]?.trim() ?? '';
  if (text === '') return [];
  return [vars === undefined ? text : fillPlaceholders(text, vars)];
}

/** An already-loaded entry with its {{name}} placeholders filled, or '' when it is empty. */
export function filledChatGuidance(guidance: ChatGuidance, id: ChatPromptId, vars: Readonly<Record<string, string>>): string {
  return editable(guidance, id, vars)[0] ?? '';
}

/**
 * A heading with its entry's lines. When the turn's conditions leave the entry out entirely (guidanceConditions.ts),
 * the heading goes too; an entry that is simply empty keeps its heading as before.
 */
function titled(guidance: ChatGuidance, id: ChatPromptId, lines: string[]): string[] {
  return selectedAway(guidance, id) ? [] : [...lines, ...editable(guidance, id)];
}

/** An entry split at "[when: key]" lines (whenSections), for wording that depends on the turn's state. */
export function chatGuidanceSections(guidance: ChatGuidance, id: ChatPromptId): ReadonlyMap<string, string> {
  return whenSections(guidance[id] ?? '');
}

/**
 * One "[when: key]" section of an entry ('' is the text before the first header) with its {{name}} placeholders
 * filled, or '' when that section is missing or empty.
 */
export function chatGuidanceSection(
  guidance: ChatGuidance, id: ChatPromptId, key = '', vars: Readonly<Record<string, string>> = {},
): string {
  const text = chatGuidanceSections(guidance, id).get(key) ?? '';
  return text === '' ? '' : fillPlaceholders(text, vars);
}

function athenaConversationalVoice(guidance: ChatGuidance): string {
  return [
    '## Athena’s conversational voice',
    ...editable(guidance, 'chat-athena-voice'),
    ...editable(guidance, 'chat-persona-boundaries'),
  ].join('\n');
}

function conversationalEngagementBlurb(guidance: ChatGuidance): string {
  return titled(guidance, 'chat-conversational-engagement', ['## Conversation and constructive challenge']).join('\n');
}

/**
 * Athena once answered a sarcastic complaint ("X is always the centre of
 * gravity :-(") with "Yes. And..." plus a strategic analysis. Read tone
 * before treating a message as a literal claim or request.
 */
function toneAndIntentBlurb(guidance: ChatGuidance): string {
  return [
    '## Reading tone and intent',
    ...editable(guidance, 'chat-reading-tone'),
    ...editable(guidance, 'chat-sarcasm-consent'),
    '## Sounding like a colleague',
    ...editable(guidance, 'chat-colleague-register'),
    ...editable(guidance, 'chat-colleague-exactness'),
  ].join('\n');
}

/**
 * Directly targets a recurring quality failure the user flagged: leaning on
 * weak/auto-retrieved evidence as if it were proof, describing the retrieval
 * mechanism to the user instead of just answering, and repeating the same
 * framing across a reply without adding anything new. Keep this separate
 * from RESPONSE_REGISTER_BLURB — that governs length/shape, this governs
 * honesty about evidence strength and avoiding filler repetition.
 */
function evidenceCalibrationBlurb(guidance: ChatGuidance): string {
  return [
    '## Calibrating claims to evidence',
    '### Hard rule: per-source attribution',
    ...editable(guidance, 'chat-evidence-calibration'),
  ].join('\n');
}

/**
 * The user flagged that replies read as flat, unformatted prose — no bold,
 * italics, or lists even where they would help. The chat UI already
 * renders full markdown (bold/italic/headings/blockquotes/bullet+numbered
 * lists/fenced code — see knowledge-hub-web/src/utils/markdown.ts), so the
 * gap was purely the model not using it. This is deliberately separate
 * from RESPONSE_REGISTER_BLURB's "prose not bullets" guidance — that
 * still governs when to enumerate vs. narrate; this governs using
 * emphasis/structure within whichever shape is chosen.
 */
/**
 * Two failure modes seen in practice: answering about "the 3 topics" when no
 * topics were in the chat (guessing them from search results), and judging
 * podcast topics without noticing they were covered in a recent episode.
 */
function referencesAndRepeatsBlurb(guidance: ChatGuidance): string {
  return [
    ...titled(guidance, 'chat-unseen-references', ['## Things the user refers to that aren\'t in front of you']),
    ...titled(guidance, 'chat-podcast-outside-prep', ['', '## Podcast planning outside Podcast Prep']),
  ].join('\n').trim();
}

function formattingBlurb(guidance: ChatGuidance): string {
  return [
  '## Formatting your responses',
  ...editable(guidance, 'chat-formatting-renderer'),
  ...editable(guidance, 'chat-formatting'),
  ...editable(guidance, 'chat-html-source'),
  ].join('\n');
}

/**
 * Adjusts response shape based on what kind of message this actually is —
 * brainstorming/thinking-out-loud vs. task/activity execution vs. a plain
 * factual question. This replaces a manual mode switch: the model infers
 * the register from the message itself rather than the user having to
 * flag it, since the same tool-calling loop handles both either way.
 */
function responseRegisterBlurb(guidance: ChatGuidance): string {
  return titled(guidance, 'chat-response-register', ['## Matching response register to the kind of message']).join('\n');
}

/**
 * General tool rules, sent on every turn. Each tool's own usage rules are editable in chat-tool-usage and are sent
 * only with that tool (see ToolUsageGuidance).
 */
const toolRulesBlurb = (guidance: ChatGuidance): string => [
  ...titled(guidance, 'chat-tool-rules', ['## Capabilities']),
  ...titled(guidance, 'chat-source-weighing', ['', '## Weighing sources and surfacing connections']),
  ...titled(guidance, 'chat-thinking-not-retrieval', ['', '## How to actually think, not just retrieve']),
].join('\n').trim();

/** Sent on every turn, near the top: which instruction wins, so a correction outranks an earlier wrong reply. */
const correctionsBlurb = (guidance: ChatGuidance): string =>
  titled(guidance, 'chat-corrections', ['## Precedence and corrections']).join('\n');

/** Sent only when the turn concerns Discover (see the discoverRules argument of assembleMessages). */
const discoverSourcesBlurb = (guidance: ChatGuidance): string =>
  titled(guidance, 'chat-discover-sources', ['## This app: Discover and its sources']).join('\n');

/**
 * Instructs the model how to handle ambiguous or creative user responses,
 * especially when faced with multiple-choice prompts. The key insight:
 * interpret user intent semantically rather than lexically, and don't
 * mechanically re-ask a question when the intent is reasonably clear.
 */
function responseInterpretationBlurb(guidance: ChatGuidance): string {
  return titled(guidance, 'chat-response-interpretation', ['## Interpreting ambiguous or creative user responses']).join('\n');
}

/**
 * Athena's default persona — a thinking partner with support for tasks,
 * drafting and everyday questions. This is the existing
 * response-register + interpretation behaviour; kept as an explicit named
 * blurb so it can be selected symmetrically alongside BRAINSTORMING.
 */
function generalPersonaBlurb(guidance: ChatGuidance): string {
  return [
    responseRegisterBlurb(guidance),
    '---',
    responseInterpretationBlurb(guidance),
  ].join('\n\n');
}

/**
 * "Brainstorming partner" persona — adapted from the user's M365 Copilot
 * sounding-board agent, repositioned as a collaborative brainstorm: Athena
 * contributes and builds on ideas as well as stress-testing them, and varies
 * the shape of turns rather than issuing verdict-plus-question every time.
 * That agent grounds in work email/meetings via
 * Microsoft Graph, which the owner's employer does not permit even through the WorkIQ
 * integration; here grounding instead comes from Knowledge Hub content
 * (notes, tasks, discovered articles, project docs via search_knowledge_base
 * / search_library) plus, where enabled, external web sources. The
 * substance of the prompt — calibrated critique, steelmanning before
 * challenging, honest uncertainty, no sycophancy — is kept close to
 * verbatim, since that is what makes it work.
 */
function brainstormingGrounding(guidance: ChatGuidance): string {
  return ['### Grounding', ...editable(guidance, 'chat-brainstorming-grounding')].join('\n');
}

function brainstormingPersona(guidance: ChatGuidance): string {
  return ['## Persona: Brainstorming partner', ...editable(guidance, 'chat-persona-brainstorming'), '', brainstormingGrounding(guidance)].join('\n');
}

/**
 * "Copilot Coach" persona — an expert guide specifically on using GitHub
 * Copilot (the Copilot CLI/App used to build Knowledge Hub itself, and
 * Copilot more broadly): agents, skills, extensions, custom instructions,
 * MCP tools, canvases, workflows, prompt/context engineering. This is a
 * knowledge/advisory persona, not an execution one — it should teach and
 * recommend concrete setup, not perform KH actions on the user's behalf.
 */
function copilotCoachGrounding(guidance: ChatGuidance): string {
  return ['### Grounding', ...editable(guidance, 'chat-copilot-coach-grounding')].join('\n');
}

function copilotCoachPersona(guidance: ChatGuidance): string {
  return ['## Persona: Copilot Coach', ...editable(guidance, 'chat-persona-copilot-coach'), '', copilotCoachGrounding(guidance)].join('\n');
}

/**
 * "Demo Designer" persona — helps define application demos end to end:
 * storyline, users, user stories, UI screens, demo script and sample data,
 * grounded in the selected project and its industry (vertical).
 */
/** Visual mock-ups in the Outputs panel (Demo Designer and Web Designer). */
function mockupsBlurb(guidance: ChatGuidance): string {
  return [
    '### Showing designs (mock-ups)',
    ...editable(guidance, 'chat-mockup-output'),
    ...editable(guidance, 'chat-mockup-design'),
  ].join('\n');
}

function webDesignerPersona(guidance: ChatGuidance): string {
  return [
    '## Persona: Web Designer',
    ...editable(guidance, 'chat-persona-web-designer'),
    ...editable(guidance, 'chat-web-designer-output'),
    '',
    '### Your tools for this work',
    ...editable(guidance, 'chat-web-designer-review-tools'),
    '',
    '### The user\'s brand',
    ...editable(guidance, 'chat-web-designer-brand'),
    '',
    mockupsBlurb(guidance),
  ].join('\n');
}

function demoDesignerPersona(guidance: ChatGuidance): string {
  return [
    '## Persona: Demo Designer',
    ...editable(guidance, 'chat-persona-demo-designer'),
    '',
    '### Evidence and saving',
    ...editable(guidance, 'chat-demo-designer-evidence'),
    ...editable(guidance, 'chat-demo-designer-handling'),
    '',
    mockupsBlurb(guidance),
    '',
    '### Saving the result',
    ...editable(guidance, 'chat-demo-designer-saving'),
    '',
    '### Use-case backlog (the user\'s Plan board)',
    ...editable(guidance, 'chat-demo-designer-backlog'),
    ...editable(guidance, 'chat-demo-designer-github'),
  ].join('\n');
}

/**
 * "Podcast Prep" persona — prepares the user's segments of Cloudy with a Chance of
 * Insights. Built from what went wrong in practice: recommending topics
 * already covered (on the show or in the user's own posts), pitching their own
 * argument back to the user as a fresh hook, and guessing what "the 3 topics"
 * meant instead of asking.
 */
function podcastPrepPersona(guidance: ChatGuidance): string {
  return [
    '## Persona: Podcast Prep — Cloudy with a Chance of Insights',
    ...editable(guidance, 'chat-persona-podcast-prep'),
    ...editable(guidance, 'chat-podcast-prep-deliverable'),
    '',
    '### Before suggesting or judging any topic — every time',
    ...editable(guidance, 'chat-podcast-prep-topic-checks', { coHostList: coHostList() }),
    ...[podcastEditorialRules(guidance['chat-podcast-editorial-rules'] ?? '')].filter(Boolean),
  ].join('\n');
}

const PERSONA_PROMPTS: Record<string, (guidance: ChatGuidance) => string> = {
  general: generalPersonaBlurb,
  brainstorming: brainstormingPersona,
  copilot_coach: copilotCoachPersona,
  blog_post: generalPersonaBlurb,
  demo_designer: demoDesignerPersona,
  web_designer: webDesignerPersona,
  podcast_prep: podcastPrepPersona,
  podcast_show_notes: generalPersonaBlurb,
};

/** Resolves a persona id to its prompt blurb, falling back to "general" for unknown/missing values. */
function resolvePersonaPrompt(persona: string | undefined, guidance: ChatGuidance): string {
  return (PERSONA_PROMPTS[persona ?? 'general'] ?? PERSONA_PROMPTS.general!)(guidance);
}

/**
 * Builds the three-layer AI context for a conversation turn.
 *
 * Layer 1 — Static context: editable user profile, prefs and identity rules.
 * Layer 2 — Project context: architecture decisions, active project state.
 *            Loaded fresh on every turn from the saved Projects data.
 * Layer 3 — Primary source supplied with this turn. Additional knowledge,
 *            graph connections and earlier chats are read through tools.
 */
export async function buildAiContext(
  db: Pool,
  userQuery: string,
  _history: ConversationMessage[] = [],
  currentSessionId?: string,
  /** Show Notes works only from its transcript: no background retrieval to blend in or dilute it. */
  persona?: string,
  routing?: RoutingPrediction,
  /** The user's editable chat direction (loadChatGuidance); absent entries leave only the code-owned parts. */
  guidance: ChatGuidance = {},
): Promise<AiContext> {
  const noBackground = persona === 'podcast_show_notes';
  const activeProject = currentSessionId !== undefined
    ? await loadActiveSessionProject(db, currentSessionId)
    : null;

  // Import the legacy profile once; current project records replace the old project-context blob.
  const staticContext = await getProfileText(db, () => loadBlobText(STATIC_CONTEXT_BLOB))
    .catch(() => loadBlobText(STATIC_CONTEXT_BLOB));

  // A project's links should be a list, but older rows stored an empty object — never trust the shape.
  const workstreamExcluded = routing !== undefined && excludeUnrelatedWorkstream(
    env.ATHENA_CONTEXT_SELECTION, routing, activeProject ?? undefined, userQuery);
  const projectReferences = !workstreamExcluded && Array.isArray(activeProject?.links) ? activeProject.links : [];
  const frame = chatGuidanceSections(guidance, 'chat-workstream-frame');
  const framed = (key: string, project: { name: string; id: string }): string =>
    (frame.get(key) ?? '').replace(/\{\{(name|id)\}\}/g, (_match, field: 'name' | 'id') => project[field]);
  const activeProjectContext = activeProject === null
    ? ''
    : workstreamExcluded
    ? ['## Active conversation workstream', framed('withheld', activeProject)].filter(Boolean).join('\n')
    : [
        '## Active conversation workstream — focus, not a knowledge boundary',
        framed('', activeProject),
        ...editable(guidance, 'workstream-context'),
        formatCurrentProjectContext(activeProject),
        projectReferences.length > 0
          ? [
              'Canonical workstream references:',
              ...projectReferences.map((link) => `- ${link.label}: ${link.url}`),
              ...editable(guidance, 'chat-workstream-references'),
            ].join('\n')
          : '',
        ...editable(guidance, 'chat-workstream-focus'),
        ...editable(guidance, 'chat-workstream-development'),
      ].filter(Boolean).join('\n');
  const projectCatalog = !noBackground
    ? await db.query<{ id: string; name: string; importance: string | null; lifecycle_state: string | null; project_type: string; client: string | null; offering: string | null; relation: string | null }>(
      `SELECT p.id, p.name, p.importance, p.lifecycle_state, p.project_type,
         (SELECT c.name FROM company_projects cp JOIN companies c ON c.id = cp.company_id WHERE cp.project_id = p.id AND cp.role = 'client' LIMIT 1) AS client,
         o.name AS offering, l.relation
       FROM projects p LEFT JOIN project_offering_links l ON l.project_id = p.id LEFT JOIN projects o ON o.id = l.offering_id
       ORDER BY p.name`)
    : null;
  const catalogContext = projectCatalog && projectCatalog.rows.length > 0
    ? [
        '## Saved workstreams',
        ...projectCatalog.rows.map((project) => {
          if (workstreamExcluded && project.id === activeProject?.id) return `- ${project.name} (id: ${project.id})`;
          const flags = [
            project.importance !== null && project.importance !== 'normal' ? `${project.importance} importance` : '',
            project.lifecycle_state !== null && project.lifecycle_state !== 'active' ? project.lifecycle_state : '',
          ].filter(Boolean).join(', ');
          const links = [
            project.project_type !== 'project' ? project.project_type : '',
            project.client !== null ? `client ${project.client}` : '',
            project.offering !== null ? `${project.relation === 'sells' ? 'sells' : 'related to'} ${project.offering}` : '',
          ].filter(Boolean).join('; ');
          return `- ${project.name} (id: ${project.id})${links !== '' ? ` [${links}]` : ''}${flags !== '' ? ` — ${flags}` : ''}`;
        }),
        ...editable(guidance, 'chat-workstream-catalog'),
      ].join('\n')
    : '';
  const projectContext = [activeProjectContext, catalogContext].filter((block) => block !== '').join('\n\n');

  return {
    staticContext,
    projectContext,
    projectReferences,
    activeProjectName: activeProject?.name ?? null,
    ragItems: [],
    ragQuery: userQuery,
    memoryItems: [],
  };
}

async function loadActiveSessionProject(
  db: Pool,
  sessionId: string,
): Promise<CurrentProjectContext | null> {
  const projectId = await getSessionProjectId(db, sessionId);
  if (projectId === null) return null;

  const project = await loadCurrentProjectContext(db, projectId);
  if (project === null) throw new Error(`The conversation's workstream "${projectId}" no longer exists. Choose another workstream for this chat.`);
  return project;
}

/**
 * Assembles the messages array for an Azure AI Foundry chat call.
 * System prompt = static + project context + tool capability instructions.
 * The persona-specific blurb (general or brainstorming) replaces the plain
 * response-register + interpretation pairing used previously — "general"
 * resolves to exactly that pairing, so default behaviour is unchanged.
 * User message includes RAG context prepended.
 */
/**
 * Above this size we stop sending a document's full text on every turn and
 * switch to selecting relevant excerpts instead (see selectRelevantExcerpt).
 * Small notes/snippets are cheap and unambiguous to send whole, so there's
 * no benefit to excerpting them.
 */
/**
 * Documents at or below this size are always sent to the model in full — no
 * excerpting, no lossy selection. This is intentionally generous: the chat
 * model (gpt-4o deployment) has a large context window, and a meeting
 * transcript, note, or attached document is nearly always well under this
 * size. The previous version of this logic used an 8,000-char threshold,
 * which meant almost every real document (a ~52,000-char transcript, for
 * example) got excerpted down to ~9 small chunks — discarding roughly 75%
 * of the document, including entire sections (e.g. the Q&A at the end),
 * and causing Athena to answer as if content simply wasn't there. Only
 * genuinely oversized documents should ever hit the excerpting path below.
 */
export const FULL_DOCUMENT_CHAR_THRESHOLD = 150000;
/** Target size of each chunk when splitting an oversized document for retrieval. */
const CHUNK_TARGET_CHARS = 1400;
const PARAGRAPH_JOIN_CHARS = 2;
const OVERSIZE_CHUNK_FACTOR = 1.5;
const MIN_QUERY_TERM_CHARS = 3;
/**
 * Char budget for the selected excerpt when a document exceeds the full-send
 * threshold. Generous on purpose — the goal of excerpting is to bound
 * genuinely huge documents (hours-long transcripts, whole reports), not to
 * aggressively shrink anything past a small fixed chunk count.
 */
const EXCERPT_CHAR_BUDGET = 60000;

const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'was', 'were', 'this', 'that', 'with', 'from', 'have', 'has', 'had',
  'what', 'which', 'who', 'whom', 'about', 'into', 'onto', 'over', 'you', 'your', 'they', 'them',
  'their', 'its', 'our', 'not', 'but', 'can', 'could', 'would', 'should', 'will', 'shall', 'does',
  'did', 'been', 'being', 'than', 'then', 'when', 'where', 'why', 'how', 'all', 'any', 'some',
  'summarise', 'summarize', 'summary', 'tell', 'me', 'please',
]);

/** Splits text into roughly CHUNK_TARGET_CHARS-sized chunks on paragraph boundaries where possible. */
function splitIntoChunks(text: string): string[] {
  const paragraphs = text.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = '';
  for (const para of paragraphs) {
    if (current !== '' && current.length + para.length + PARAGRAPH_JOIN_CHARS > CHUNK_TARGET_CHARS) {
      chunks.push(current);
      current = para;
    } else {
      current = current === '' ? para : `${current}\n\n${para}`;
    }
    // A single paragraph longer than the target on its own — hard-split it.
    while (current.length > CHUNK_TARGET_CHARS * OVERSIZE_CHUNK_FACTOR) {
      chunks.push(current.slice(0, CHUNK_TARGET_CHARS));
      current = current.slice(CHUNK_TARGET_CHARS);
    }
  }
  if (current !== '') chunks.push(current);
  return chunks;
}

/** Extracts meaningful (non-stopword, length>=3) lowercase query terms for keyword-based fallback scoring. */
function extractQueryTerms(query: string): string[] {
  return Array.from(new Set(
    query.toLowerCase().match(/[a-z0-9']+/g)?.filter((w) => w.length >= MIN_QUERY_TERM_CHARS && !STOPWORDS.has(w)) ?? [],
  ));
}

/**
 * Keyword-overlap fallback selection, used only when embeddings are
 * unavailable or fail. Much less accurate than semantic search (e.g. it
 * won't match "commercialisation" against "pricing" or "buy"), but is
 * better than nothing if Azure OpenAI embeddings are unreachable.
 */
function selectExcerptByKeywords(chunks: string[], query: string, maxChunks: number): number[] {
  const terms = extractQueryTerms(query);
  if (terms.length === 0) {
    const step = (chunks.length - 1) / (maxChunks - 1);
    return Array.from({ length: maxChunks }, (_, i) => Math.round(i * step));
  }
  const scored = chunks.map((chunk, i) => {
    const lower = chunk.toLowerCase();
    const score = terms.reduce((sum, term) => sum + (lower.split(term).length - 1), 0);
    return { i, score };
  });
  const topByScore = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, maxChunks - 1);
  const selected = Array.from(new Set([0, ...topByScore.map((s) => s.i)]));
  if (selected.length < Math.min(maxChunks, chunks.length)) {
    const step = (chunks.length - 1) / (maxChunks - 1);
    for (let i = 0; i < maxChunks && selected.length < maxChunks; i++) {
      const idx = Math.round(i * step);
      if (!selected.includes(idx)) selected.push(idx);
    }
  }
  return selected;
}

/**
 * Semantic (embedding-based) ranking — embeds the question and any chunk not embedded recently, and ranks chunks by
 * cosine similarity to the question, the opening chunk first for orientation. This replaces literal keyword counting
 * so that a question about "commercialisation" can still match a chunk about "pricing" or "how a client would buy
 * this" even without exact word overlap. A document stays in view across turns, so its chunk vectors are kept.
 */
async function rankChunksBySimilarity(chunks: string[], query: string): Promise<number[]> {
  const known = new Map<string, number[]>();
  const missing: string[] = [];
  for (const chunk of new Set(chunks)) {
    const vector = chunkVectors.get(chunk);
    if (vector === undefined) missing.push(chunk);
    else known.set(chunk, vector);
  }
  const vectors = await embedBatch([query, ...missing]);
  missing.forEach((chunk, index) => known.set(chunk, vectors[index + 1]!));
  for (const [chunk, vector] of known) rememberChunkVector(chunk, vector);
  const queryVector = vectors[0]!;
  const scored = chunks.map((chunk, i) => ({ i, score: cosineSimilarity(queryVector, known.get(chunk)!) }));
  scored.sort((a, b) => b.score - a.score);
  return [0, ...scored.map(({ i }) => i).filter(i => i !== 0)];
}

const CHUNK_VECTOR_CACHE_SIZE = 500;
const chunkVectors = new Map<string, number[]>();

function rememberChunkVector(chunk: string, vector: number[]): void {
  chunkVectors.delete(chunk);
  chunkVectors.set(chunk, vector);
  while (chunkVectors.size > CHUNK_VECTOR_CACHE_SIZE) chunkVectors.delete(chunkVectors.keys().next().value!);
}

/** Chunk indices, most relevant first, by meaning when embeddings are available and by keywords otherwise. */
async function rankChunks(chunks: string[], query: string, maxChunks: number): Promise<number[]> {
  if (isEmbeddingConfigured()) {
    try {
      return await rankChunksBySimilarity(chunks, query);
    } catch (err) {
      console.error('[contextBuilder] Semantic excerpt selection failed, falling back to keyword search:', err);
    }
  }
  return selectExcerptByKeywords(chunks, query, maxChunks);
}

/**
 * The ranked chunks that fit the character budget, in document order, with "[...]" at each gap; markEnd also marks
 * an omitted ending. The first ranked chunk is always kept.
 */
function joinRanked(chunks: string[], ranked: number[], budget: number, markEnd = false): string {
  const chosen: number[] = [];
  let used = 0;
  for (const index of ranked) {
    const size = chunks[index]?.length;
    if (size === undefined || chosen.includes(index) || (chosen.length > 0 && used + size > budget)) continue;
    chosen.push(index);
    used += size;
  }
  chosen.sort((a, b) => a - b);
  const parts: string[] = [];
  let prev = -2;
  for (const idx of chosen) {
    if (idx !== prev + 1 && parts.length > 0) parts.push('[...]');
    parts.push(chunks[idx]!);
    prev = idx;
  }
  if (markEnd && prev < chunks.length - 1) parts.push('[...]');
  return parts.join('\n\n');
}

/**
 * Selects the most relevant excerpt(s) of an oversized document for the
 * current question, instead of sending the entire document to the model on
 * every turn. Only engages above FULL_DOCUMENT_CHAR_THRESHOLD — this is a
 * bound on genuinely huge documents, not a routine downsizing step. This
 * does not replace or narrow the separate auto-RAG search across the wider
 * knowledge base (which still runs independently and is included as
 * supporting context) — it only bounds how much of THIS specific document
 * gets sent.
 *
 * Uses real semantic similarity (Azure OpenAI embeddings) so relevance isn't
 * limited to literal keyword overlap; falls back to keyword-overlap scoring
 * only if the embedding call fails (e.g. embeddings misconfigured/down).
 */
export async function selectRelevantExcerpt(
  text: string,
  query: string,
  /** Smaller budgets let several documents share the context (e.g. every card on a canvas). */
  budget = EXCERPT_CHAR_BUDGET,
  fullThreshold = FULL_DOCUMENT_CHAR_THRESHOLD,
): Promise<{ excerpt: string; wasExcerpted: boolean }> {
  if (text.length <= fullThreshold) {
    return { excerpt: text, wasExcerpted: false };
  }

  const chunks = splitIntoChunks(text);
  const maxChunksByBudget = Math.max(1, Math.floor(budget / CHUNK_TARGET_CHARS));
  if (chunks.length <= maxChunksByBudget) {
    return { excerpt: text, wasExcerpted: false };
  }

  const ranked = await rankChunks(chunks, query, maxChunksByBudget);
  return { excerpt: joinRanked(chunks, ranked, budget), wasExcerpted: true };
}

/** A page block shortened to the room this turn left for it; recorded on the turn trace as context.page. */
export interface PageShortening {
  documentTokens: number;
  sentTokens: number;
  room: number;
  headings: number;
  sentChars: number;
  totalChars: number;
}

/** Background items left out of the page layer to keep it within its budget. */
export interface BackgroundWithheld {
  knowledgeBase: number;
  pastChats: number;
}

/**
 * The page layer's budget for this turn. Through result, assembleMessages reports a shortened document, the page
 * tokens it sent beside the user's message and the background items it left out.
 */
export interface PageSendOptions {
  budget?: number | undefined;
  /** Tokens already sent in the page layer outside assembleMessages (people, outputs, screens and so on). */
  reserved?: number | undefined;
  /** The open record's id when the page context carries none (a Think note), for the read that returns the rest. */
  recordId?: string | undefined;
  result?: {
    shortened?: PageShortening | undefined;
    tokens?: number | undefined;
    withheld?: BackgroundWithheld | undefined;
  } | undefined;
}

const OUTLINE_SHARE = 5;
const MIN_OUTLINE_HEADINGS = 2;
const MIN_DOCUMENT_PAGE_SHARE = 0.5;
const PAGE_FIT_ATTEMPTS = 5;
const PAGE_FIT_MARGIN = 1.1;
const READABLE_PAGE_TYPES = ['note', 'content-item', 'output'];

/** The document's markdown headings in order, cut to maxTokens ("[...]" marks the cut); empty below two headings. */
function documentOutline(text: string, maxTokens: number): string {
  const headings = text.split('\n').map(line => line.trim()).filter(line => /^#{1,6}\s+\S/.test(line));
  if (headings.length < MIN_OUTLINE_HEADINGS) return '';
  const kept: string[] = [];
  for (const heading of headings) {
    if (textTokens([...kept, heading].join('\n')) > maxTokens) break;
    kept.push(heading);
  }
  return [...kept, ...(kept.length < headings.length ? ['[...]'] : [])].join('\n');
}

/**
 * Formats what the user is currently viewing (a note, canvas, attached
 * document, etc.) as its own clearly-labeled, highest-priority block — kept
 * entirely separate from the auto-RAG block so the model can distinguish
 * "the specific thing being asked about" from "unrelated same-project
 * material that happened to full-text-match". Previously this was glued
 * directly into the user's message text, which had two problems: the model
 * had no signal that it was a distinct source, and — because that combined
 * text was also used as the RAG search query — a long document's own body
 * would drag in unrelated matches (e.g. a different doc sharing keywords)
 * that then got blended into answers about the document in view.
 *
 * Without a room only genuinely oversized documents are excerpted (see selectRelevantExcerpt). With a room (context
 * selection on), a document whose block would not fit is sent as its outline plus the passages most relevant to the
 * user's message, with a partial notice and the read that returns the whole document.
 * This document remains the primary source the answer must be grounded in;
 * the separate auto-RAG block below still supplies broader knowledge-base
 * context as supporting material, exactly as it does for any other message.
 */
async function formatPageContext(
  pageContext: ChatPageContext | undefined,
  userMessage: string,
  guidance: ChatGuidance,
  room?: { tokens: number; recordId?: string | undefined },
): Promise<{ text: string; shortened?: PageShortening }> {
  if (pageContext === undefined) return { text: '' };
  const detail = pageContext.detail ?? '';
  const wording = chatGuidanceSections(guidance, 'chat-page-document');
  const imagesLabel = wording.get('images');
  const recordId = room?.recordId ?? pageContext.id;
  const readWith = recordId && READABLE_PAGE_TYPES.includes(pageContext.type)
    ? { tool: 'read_knowledge_record', kind: pageContext.type, id: recordId, fullDocument: true }
    : undefined;
  const compose = (content: string, extra: { outline?: string; fact?: string; note?: string }): string => [
    `## Document in view (primary source when relevant to the user's request; type: ${pageContext.type})`,
    wording.get('') ?? '',
    `Title: ${pageContext.title}`,
    isCopilotImport(pageContext.title) ? guidance['chat-copilot-import-caution']?.trim() ?? '' : '',
    pageContext.images ? [imagesLabel, pageContext.images].filter(Boolean).join('\n') : '',
    extra.outline ? [wording.get('outline'), extra.outline].filter(Boolean).join('\n') : '',
    content ? `Content:\n${content}` : '',
    extra.fact ?? '',
    content.includes('[Linked ') ? wording.get('linked') ?? '' : '',
    extra.note ?? '',
    wording.get('grounding') ?? '',
    ...editable(guidance, 'chat-page-beyond-document'),
  ].filter(Boolean).join('\n');
  // Only the title arrived: name the read that returns the content, so the reply never stops at the title.
  const titleOnly = readWith ? JSON.stringify({ contentInContext: false, readWith }) : '';

  if (room === undefined || !detail) {
    const { excerpt, wasExcerpted } = detail ? await selectRelevantExcerpt(detail, userMessage) : { excerpt: '', wasExcerpted: false };
    return { text: compose(excerpt, { fact: excerpt ? '' : titleOnly, note: wasExcerpted ? wording.get('excerpted') ?? '' : '' }) };
  }

  const whole = compose(detail, {});
  const documentTokens = textTokens(whole);
  if (documentTokens <= room.tokens) return { text: whole };

  const outline = documentOutline(detail, Math.floor(room.tokens / OUTLINE_SHARE));
  const note = wording.get('shortened') ?? '';
  const chunks = splitIntoChunks(detail);
  const ranked = await rankChunks(chunks, userMessage, chunks.length);
  const charsPerToken = detail.length / Math.max(1, documentTokens);
  const partialFact = (sentChars: number): string =>
    JSON.stringify({ contentInContext: 'partial', sentChars, totalChars: detail.length, ...(readWith ? { readWith } : {}) });
  const build = (chars: number): { text: string; sentChars: number } => {
    const content = joinRanked(chunks, ranked, chars, true);
    return { text: compose(content, { outline, fact: partialFact(content.length), note }), sentChars: content.length };
  };
  const overhead = textTokens(compose('', { outline, fact: partialFact(detail.length), note }));
  let chars = Math.max(CHUNK_TARGET_CHARS, Math.floor((room.tokens - overhead) * charsPerToken));
  let attempt = build(chars);
  let sentTokens = textTokens(attempt.text);
  for (let tries = 1; sentTokens > room.tokens && tries < PAGE_FIT_ATTEMPTS && chars > CHUNK_TARGET_CHARS; tries++) {
    chars = Math.max(CHUNK_TARGET_CHARS, chars - Math.max(Math.ceil((sentTokens - room.tokens) * charsPerToken * PAGE_FIT_MARGIN), CHUNK_TARGET_CHARS));
    attempt = build(chars);
    sentTokens = textTokens(attempt.text);
  }
  return {
    text: attempt.text,
    shortened: {
      documentTokens, sentTokens, room: room.tokens, headings: outline ? outline.split('\n').filter(line => line !== '[...]').length : 0,
      sentChars: attempt.sentChars, totalChars: detail.length,
    },
  };
}

/** Think's list and filters as shown beside the open item, kept apart so they are never read as its content. */
function formatThinkNavigation(pageContext: ChatPageContext | undefined, guidance: ChatGuidance): string {
  if (pageContext?.thinkNavigation === undefined) return '';
  return [
    '## Think navigation',
    ...editable(guidance, 'chat-think-navigation'),
    JSON.stringify(pageContext.thinkNavigation),
    pageContext.noteFiling ? `Saved note filing: ${JSON.stringify(pageContext.noteFiling)}` : '',
  ].filter(Boolean).join('\n');
}

/** Evidence and conflict rules, added only when knowledge orchestration is enabled and the turn's guidance keeps them. */
export function knowledgeOrchestrationPromptBlocks(guidance: ChatGuidance): string[] {
  const rules = editable(selectChatGuidance(guidance), 'chat-evidence-rules');
  return isKnowledgeOrchestrationEnabled() && rules.length > 0 ? ['---', ...rules] : [];
}

/**
 * Records a core block; each conditioned section the turn selected (guidanceConditions.ts) is measured as situational
 * guidance instead. The text sent is unchanged. A section whose {{name}} placeholders were filled is not recognised
 * and is measured with its block.
 */
function coreTagger(manifest: ContextManifest | undefined, guidance: ChatGuidance) {
  const pending = [...conditionedGuidance(guidance)];
  return (source: string, text: string, placement: ContextPlacement = 'system'): string => {
    if (manifest === undefined) return text;
    let rest = text;
    for (let index = 0; index < pending.length; index++) {
      const part = pending[index]!;
      if (!rest.includes(part)) continue;
      manifest.add('situational', source, part, placement);
      rest = rest.replace(part, '');
      pending.splice(index--, 1);
    }
    manifest.add('core', source, rest, placement);
    return text;
  };
}

const PAGE_BLOCK_SEPARATOR = '\n\n---\n\n';

function joinPageBlocks(blocks: string[]): string {
  return blocks.filter(block => block !== '').join(PAGE_BLOCK_SEPARATOR);
}

interface BackgroundFit {
  rag: string;
  recalled: string;
  notice: string;
  withheld?: BackgroundWithheld | undefined;
}

/** The chat-page-budget wording with a fact naming what was left out and the searches that find it. */
function backgroundNotice(guidance: ChatGuidance, withheld: BackgroundWithheld): string {
  const searchWith = [
    ...(withheld.knowledgeBase > 0 ? ['search_knowledge_base'] : []),
    ...(withheld.pastChats > 0 ? ['search_past_chats'] : []),
  ];
  return [...editable(guidance, 'chat-page-budget'), JSON.stringify({ backgroundLeftOut: { ...withheld, searchWith } })].join('\n');
}

/** The wording around automatically retrieved background matches. */
export function ragWording(guidance: ChatGuidance): RagWording {
  return {
    header: guidance['chat-background-retrieval']?.trim() ?? '',
    copilotCaution: guidance['chat-copilot-import-caution']?.trim() ?? '',
  };
}

/**
 * Background retrieval and recalled chats are the page layer's optional content. They are kept while they fit in what
 * the required page content leaves, recalled chats and then retrieval items left out lowest-ranked first; the notice
 * naming what was left out counts against the same room. Both lists are in rank order and their formatters give each
 * item the same text whatever follows it, so a shorter list is a prefix of the full block.
 */
function fitBackground(context: AiContext, full: BackgroundFit, available: number, guidance: ChatGuidance): BackgroundFit {
  let rag = context.ragItems.length;
  let recalled = context.memoryItems.length;
  let fit = full;
  while ((rag > 0 || recalled > 0) && textTokens(joinPageBlocks([fit.rag, fit.recalled, fit.notice])) > available) {
    if (recalled > 0) recalled -= 1;
    else rag -= 1;
    const withheld = { knowledgeBase: context.ragItems.length - rag, pastChats: context.memoryItems.length - recalled };
    fit = {
      rag: withheld.knowledgeBase === 0 ? full.rag : formatRagContext(context.ragItems.slice(0, rag), context.ragQuery, ragWording(guidance)),
      recalled: formatMemoryContext(context.memoryItems.slice(0, recalled)),
      notice: backgroundNotice(guidance, withheld),
      withheld,
    };
  }
  return fit;
}

const SHORT_MESSAGE_CHARS = 240;
const RECENT_REPLY_CHARS = 6_000;
const RECENT_REQUEST_CHARS = 1_000;

/**
 * "do it" or "how about now?" is about what was just said, but page material can put tens of thousands of characters
 * between the two. A short message therefore carries the last exchange directly above it.
 */
export function recentExchange(history: readonly ConversationMessage[], userMessage: string, guidance: ChatGuidance): string {
  const wording = guidance['chat-recent-exchange']?.trim();
  const reply = history.at(-1);
  if (!wording || reply?.role !== 'assistant' || dialogueRequestText(userMessage).length > SHORT_MESSAGE_CHARS) return '';
  const asked = history.slice(0, -1).reverse().find(turn => turn.role === 'user');
  // The end of a reply holds its recommendation or offer, so a long one keeps its end.
  const shortened = reply.content.length > RECENT_REPLY_CHARS;
  return `${wording}\n${JSON.stringify({
    ...(asked && { userSaid: dialogueRequestText(asked.content).slice(0, RECENT_REQUEST_CHARS) }),
    youReplied: shortened ? `[...]${reply.content.slice(-RECENT_REPLY_CHARS)}` : reply.content,
  })}`;
}

export async function assembleMessages(
  context: AiContext,
  history: ConversationMessage[],
  userMessage: string,
  persona?: string,
  pageContext?: ChatPageContext,
  /** Learned standing instructions + liked examples (ai/athenaMemory.ts). */
  standingInstructions = '',
  /**
   * The user's editable chat direction (loadChatGuidance), selected for the turn by the caller; guidance that is not
   * selected keeps every conditioned section. Absent entries leave only the code-owned parts.
   */
  rawGuidance: ChatGuidance = {},
  /** Whether this turn concerns Discover; its source rules are left out otherwise. */
  discoverRules = true,
  /** Records each block by context layer; the text sent is unchanged. */
  manifest?: ContextManifest,
  /** This turn's working state (ai/workingState.ts), already recorded; sent as its own system message before the user's. */
  workingState = '',
  /** This chat's id, the history budget under context selection, and messages always sent whole (fitHistory). */
  historyOptions: HistorySendOptions = {},
  /** Under context selection, the page layer's budget; a longer document is sent shortened (formatPageContext). */
  pageOptions: PageSendOptions = {},
): Promise<ConversationMessage[]> {
  const guidance = selectChatGuidance(rawGuidance);
  const tag = contextTagger(manifest);
  const core = coreTagger(manifest, guidance);
  // '---' separators are framing, not content.
  const section = (layer: ContextItemLayer, source: string, parts: string[]): string[] =>
    parts.map(part => (part === '---' ? part : tag(layer, source, part)));
  const systemPrompt = [
    core('identity', assistantIdentity(guidance)),
    core('voice', athenaConversationalVoice(guidance)),
    core('corrections', correctionsBlurb(guidance)),
    '---',
    // The user profile (formerly USER_PROFILE_BLURB + static-context.md) is
    // context.staticContext below — editable on the Memory page.
    core('tone-and-intent', toneAndIntentBlurb(guidance)),
    '---',
    core('evidence-calibration', evidenceCalibrationBlurb(guidance)),
    '---',
    core('unseen-references', referencesAndRepeatsBlurb(guidance)),
    '---',
    core('formatting', formattingBlurb(guidance)),
    '---',
    tag('situational', 'persona', resolvePersonaPrompt(persona, guidance)),
    ...section('situational', 'evening-reflection', pageContext?.type === 'daily reflection' ? [
      '---',
      '## Evening reflection',
      ...editable(guidance, 'chat-evening-reflection'),
      ...editable(guidance, 'chat-evening-reflection-process'),
    ] : []),
    ...section('situational', 'meeting-debrief', pageContext?.type === 'meeting debrief' ? [
      '---',
      '## Meeting debrief',
      ...editable(guidance, 'chat-meeting-debrief'),
      ...editable(guidance, 'chat-meeting-debrief-process'),
    ] : []),
    '---',
    tag('memory', 'about-you', context.staticContext),
    '---',
    tag('memory', 'workstreams', context.projectContext),
    '---',
    core('constructive-challenge', conversationalEngagementBlurb(guidance)),
    '---',
    core('tool-and-reasoning-rules', toolRulesBlurb(guidance)),
    ...section('situational', 'discover-sources', discoverRules ? ['---', discoverSourcesBlurb(guidance)] : []),
    // The caller records the parts of its standing instructions.
    ...(standingInstructions !== '' ? ['---', standingInstructions] : []),
    ...knowledgeOrchestrationPromptBlocks(guidance).map(part => (part === '---' ? part : core('conflict-authority', part))),
  ].join('\n\n');

  const thinkNavigationText = formatThinkNavigation(pageContext, guidance);
  const definitionsText = await formatDefinitionsContext(
    [userMessage, pageContext?.title ?? '', pageContext?.detail ?? ''].join('\n'),
    pageContext?.title,
  );
  const ragText = formatRagContext(context.ragItems, context.ragQuery, ragWording(guidance));
  const memoryText = formatMemoryContext(context.memoryItems);
  const budget = pageOptions.budget;
  const reserved = pageOptions.reserved ?? 0;
  // Under a page budget, background retrieval and recalled chats are optional and fitted after the document
  // (fitBackground). Without the chat-page-budget wording nothing can say they were left out, so they are sent and
  // the document gives way to them instead.
  const withholds = budget !== undefined && (guidance['chat-page-budget']?.trim() ?? '') !== '';
  // The document gets the page budget left by the content always sent with it, but never less than half of it.
  const required = budget === undefined
    ? 0
    : textTokens(joinPageBlocks([thinkNavigationText, definitionsText, ...(withholds ? [] : [ragText, memoryText])]));
  const room = budget === undefined ? undefined : {
    tokens: Math.max(Math.floor(budget * MIN_DOCUMENT_PAGE_SHARE), budget - reserved - required),
    recordId: pageOptions.recordId,
  };
  const page = await formatPageContext(pageContext, userMessage, guidance, room);
  const fullBackground: BackgroundFit = { rag: ragText, recalled: memoryText, notice: '' };
  // Background follows the required blocks after one more separator, so it gets what their joined text leaves.
  const requiredStart = withholds ? textTokens(joinPageBlocks([page.text, thinkNavigationText, definitionsText])) : 0;
  const background = withholds && budget !== undefined
    ? fitBackground(context, fullBackground,
      budget - reserved - requiredStart - (requiredStart > 0 ? textTokens(PAGE_BLOCK_SEPARATOR) : 0), guidance)
    : fullBackground;
  const pageContextBlock = tag('page', 'page-context', page.text, 'user');
  const thinkNavigationBlock = tag('page', 'think-navigation', thinkNavigationText, 'user');
  const definitionsBlock = tag('page', 'definitions', definitionsText, 'user');
  const ragBlock = tag('page', 'background-retrieval', background.rag, 'user');
  const memoryBlock = tag('page', 'recalled', background.recalled, 'user');
  const withheldBlock = tag('page', 'withheld-background', background.notice, 'user');
  // Page context (what the user is actually looking at) comes first and is
  // framed as the primary source; RAG/memory are separate, lower-priority
  // background that must not be blended into claims about it.
  const dynamicBlocks = joinPageBlocks([pageContextBlock, thinkNavigationBlock, definitionsBlock, ragBlock, memoryBlock, withheldBlock]);
  if (page.shortened !== undefined && pageOptions.result !== undefined) pageOptions.result.shortened = page.shortened;
  if (budget !== undefined) {
    const tokens = textTokens(dynamicBlocks);
    if (pageOptions.result !== undefined) {
      pageOptions.result.tokens = tokens;
      pageOptions.result.withheld = background.withheld;
    }
    if (page.shortened !== undefined || background.withheld !== undefined) {
      void recordTurnTrace('context.page', { budget, reserved, required, tokens, ...page.shortened,
        ...(background.withheld !== undefined && { withheld: background.withheld }) });
    }
  }
  // The user's actual message is marked as the thing to answer, so material placed above it
  // (background search results above all) is never mistaken for the request.
  const exchange = recentExchange(history, userMessage, guidance);
  const exchangeBlock = exchange === '' ? '' : `${tag('message', 'recent-exchange', exchange, 'user')}\n\n---\n\n`;
  const userMessageWithContext = dynamicBlocks === ''
    ? tag('message', 'user-message', userMessage, 'user')
    : `${dynamicBlocks}\n\n---\n\n${exchangeBlock}## The user's message (the material above is reference for it, not the request itself)\n\n${tag('message', 'user-message', userMessage, 'user')}`;

  const sentHistory = sendHistory(history, guidance, historyOptions, manifest);
  const messages: ConversationMessage[] = [
    { role: 'system', content: systemPrompt },
    ...sentHistory,
    { role: 'system', content: core('dialogue-contract', buildDialogueTurnPrompt(history, userMessage, undefined, persona, guidance), 'dialogue') },
    ...(workingState !== '' ? [{ role: 'system' as const, content: workingState }] : []),
    { role: 'user', content: userMessageWithContext },
  ];
  manifest?.setBaseMessages(messages.length);
  return messages;
}

const SMALL_TALK_HISTORY_MESSAGES = 6;

/** Small talk ("hello", "are you there") skips tools and retrieval so the first words arrive sooner. */
export function assembleSmallTalkMessages(
  history: ConversationMessage[],
  userMessage: string,
  persona?: string,
  standingInstructions = '',
  /** This turn's working state (ai/workingState.ts), already recorded. */
  workingState = '',
  /** The turn's chat guidance; guidance that is not selected for the turn keeps every conditioned section. */
  rawGuidance: ChatGuidance = {},
  /** Records each block by context layer; the text sent is unchanged. */
  manifest?: ContextManifest,
  /** Sends the working state as its own system message before the user's instead of inside the system prompt. */
  separateWorking = false,
  /** This chat's id and, under context selection, the history budget (fitHistory). */
  historyOptions: HistorySendOptions = {},
): ConversationMessage[] {
  const guidance = selectChatGuidance(rawGuidance);
  const tag = contextTagger(manifest);
  const core = coreTagger(manifest, guidance);
  const systemPrompt = [
    core('identity', assistantIdentity(guidance)),
    core('voice', athenaConversationalVoice(guidance)),
    '---',
    core('tone-and-intent', toneAndIntentBlurb(guidance)),
    '---',
    core('formatting', formattingBlurb(guidance)),
    '---',
    tag('situational', 'persona', resolvePersonaPrompt(persona, guidance)),
    '---',
    core('constructive-challenge', conversationalEngagementBlurb(guidance)),
    // The caller records the parts of its standing instructions.
    ...(standingInstructions !== '' ? ['---', standingInstructions] : []),
    ...(workingState !== '' && !separateWorking ? ['---', workingState] : []),
    ...editable(guidance, 'chat-small-talk').flatMap(note => ['---', tag('situational', 'small-talk', note)]),
  ].join('\n\n');
  const recent = history.slice(-SMALL_TALK_HISTORY_MESSAGES);
  const sentHistory = sendHistory(recent, guidance, historyOptions, manifest);
  const messages: ConversationMessage[] = [
    { role: 'system', content: systemPrompt },
    ...sentHistory,
    ...(workingState !== '' && separateWorking ? [{ role: 'system' as const, content: workingState }] : []),
    { role: 'user', content: tag('message', 'user-message', userMessage, 'user') },
  ];
  manifest?.setBaseMessages(messages.length);
  return messages;
}

export type HistorySendOptions = Pick<HistoryFitOptions, 'budget' | 'chatId' | 'pinned'>;

/**
 * The history as sent: within the budget when there is one, otherwise with older long replies shortened, as fitHistory
 * describes. Each notice names read_past_chat; only what is sent changes, the saved chat is untouched.
 */
function sendHistory(
  history: ConversationMessage[], guidance: ChatGuidance, options: HistorySendOptions, manifest: ContextManifest | undefined,
): ConversationMessage[] {
  const fitted = fitHistory(history, { wording: chatGuidanceSections(guidance, 'chat-history-summary'), ...options });
  if (fitted.notice !== undefined) manifest?.labelHistory([fitted.notice], 'withheld-messages');
  manifest?.addHistory(fitted.origins, fitted.sent);
  if (fitted.withheld > 0 || fitted.shortened > 0) {
    void recordTurnTrace('context.history', { budget: options.budget ?? null, messages: history.length,
      sent: fitted.sent.length, withheld: fitted.withheld, shortened: fitted.shortened });
  }
  return fitted.sent;
}

async function loadBlobText(blobPath: string): Promise<string> {
  const controller = new AbortController();
  const deadline = setTimeout(() => {
    controller.abort(new Error('Context storage read timed out'));
  }, CONTEXT_BLOB_TIMEOUT_MS);
  try {
    return await abortable(downloadBlobAsText(env.CMS_BLOB_CONTAINER, blobPath, controller.signal), controller.signal);
  } catch (error) {
    console.warn(`[Athena] Optional context file unavailable: ${blobPath}`, error instanceof Error ? error.message : error);
    return '';
  } finally {
    clearTimeout(deadline);
  }
}
