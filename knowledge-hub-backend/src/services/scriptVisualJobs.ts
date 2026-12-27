import type { Pool, PoolClient } from 'pg';
import { getAgentJob, handOff, type AgentJob, type HandOffResult } from '../agents/engine.js';
import type { SpecialistContext, SpecialistResult } from '../agents/registry.js';
import { NotFoundError, ValidationError } from '../types/errors.js';
import { scriptSectionLocked } from '../utils/scriptSections.js';
import { parseNoteContent } from '../utils/noteContent.js';
import { scriptThemeOf, visualSourceBlocks, visualSpokenText, SCRIPT_VISUAL_INSTRUCTION_LIMIT, type ScriptVisualScene, type VisualScriptBlock } from '../utils/scriptVisuals.js';
import { parseScriptVisualJobResult, SCRIPT_VISUAL_MAX_SECTIONS, SCRIPT_VISUAL_SPECIALIST, scriptVisualSnapshot, type ScriptVisualDraft, type ScriptVisualJobResult } from '../utils/scriptVisualJobs.js';
import { designScriptVisuals, scriptVisualGraphContext, type ScriptVisualPriorForm } from './scriptVisualDesigner.js';
import { resolveCanonical } from './knowledge/reader.js';
import { isExcluded } from './knowledge/exclusions.js';
import { failingLayoutSceneIssues, readLayoutReview, requestLayoutReview } from './screenshotClient.js';
import { verticalDeckScene } from '../utils/verticalDeck.js';

interface ScriptVisualSubject { id: string; title: string; url: string; sections: VisualScriptBlock[] }

export async function resolveScriptVisualSubject(db: Pool, noteId: string): Promise<ScriptVisualSubject> {
  const { rows } = await db.query<{ content: string }>(
    "SELECT content FROM notes WHERE id::text=$1 AND status='active'", [noteId]);
  const row = rows[0];
  if (!row) throw new NotFoundError('Script');
  const parsed = parseNoteContent(row.content);
  if (parsed.contentType !== 'script') throw new ValidationError('Visuals belong to Script notes.');
  return { id: noteId, title: parsed.title ?? 'Untitled note', url: `/think?noteId=${encodeURIComponent(noteId)}`,
    sections: (parsed.blocks as VisualScriptBlock[]).filter(block => block.props?.scriptSection === true) };
}

/**
 * The theme set in Script tools applies to the whole script. Slides carry the theme they are shown in, so a section
 * without visuals inherits it from its neighbours; a script with no slides yet uses the theme stored on the script.
 */
function scriptVisualTheme(sections: VisualScriptBlock[]): ScriptVisualScene['theme'] {
  const theme = scriptThemeOf(sections);
  return theme === 'carbon' ? undefined : theme;
}

const SKIPPED_NAME_LIMIT = 200;
const NEIGHBOUR_TEXT_LIMIT = 1_500;

export function parseScriptVisualInput(input: Record<string, unknown>): Record<string, unknown> {
  if (typeof input['instruction'] !== 'string' || (input['theme'] !== 'imagine' && !input['instruction'].trim())
    || input['instruction'].length > SCRIPT_VISUAL_INSTRUCTION_LIMIT || !Array.isArray(input['sections'])
    || !input['sections'].length || input['sections'].length > SCRIPT_VISUAL_MAX_SECTIONS
    || typeof input['openingSectionId'] !== 'string') {
    throw new ValidationError(Array.isArray(input['sections']) && input['sections'].length > SCRIPT_VISUAL_MAX_SECTIONS
      ? `This script has ${input['sections'].length} spoken sections; visuals can be generated for up to ${SCRIPT_VISUAL_MAX_SECTIONS} at once.`
      : 'The visual request is missing its instruction or script sections.');
  }
  let sections: ReturnType<typeof scriptVisualSnapshot>[];
  try { sections = input['sections'].map(scriptVisualSnapshot); }
  catch (error) { throw new ValidationError(error instanceof Error ? error.message : 'The script source could not be captured.'); }
  if (new Set(sections.map(section => section.id)).size !== sections.length) throw new ValidationError('Choose unique script sections.');
  if (input['closingSectionId'] !== undefined && typeof input['closingSectionId'] !== 'string') throw new ValidationError('Invalid closing script section.');
  if (input['theme'] !== undefined && input['theme'] !== 'keynote' && input['theme'] !== 'imagine' && input['theme'] !== 'freeform') throw new ValidationError('Invalid visual theme.');
  const skipped = input['skipped'] ?? [];
  if (!Array.isArray(skipped) || skipped.length > SCRIPT_VISUAL_MAX_SECTIONS
    || skipped.some(name => typeof name !== 'string' || !name || name.length > SKIPPED_NAME_LIMIT)) throw new ValidationError('Invalid skipped script sections.');
  return { instruction: input['instruction'].trim(), sections, openingSectionId: input['openingSectionId'],
    ...(input['closingSectionId'] === undefined ? {} : { closingSectionId: input['closingSectionId'] }),
    ...(input['theme'] === undefined ? {} : { theme: input['theme'] }),
    ...(skipped.length ? { skipped } : {}) };
}

/**
 * A whole-script request designs every section that has spoken text and names the ones that do not, so one empty
 * section (a bare title, a placeholder) never refuses the rest. The opening title and the end page belong to the
 * first and last sections that are spoken.
 */
export function scriptVisualRequest(all: VisualScriptBlock[], sectionId?: string): {
  sections: VisualScriptBlock[]; skipped: string[]; openingSectionId: string; closingSectionId: string;
} {
  const spoken = all.filter(section => visualSourceBlocks(section).length);
  // Locked sections keep their approved slides; they still anchor the opening title and the end page.
  const sections = sectionId ? all.filter(section => section.id === sectionId) : spoken.filter(section => !scriptSectionLocked(section));
  if (!sectionId && !spoken.length) throw new ValidationError('Add spoken text to the script before generating visuals.');
  if (sectionId && scriptSectionLocked(sections[0])) throw new ValidationError('This section is locked. Unlock it in the Storyboard before redesigning its visuals.');
  if (!sectionId && !sections.length) throw new ValidationError('Every spoken section is locked. Unlock a section in the Storyboard to redesign it.');
  return { sections, openingSectionId: spoken[0]?.id ?? '', closingSectionId: spoken.at(-1)?.id ?? '',
    skipped: sectionId ? [] : all.filter(section => !spoken.includes(section))
      .map(section => (visualSpokenText(section.content).trim() || 'Untitled section').slice(0, SKIPPED_NAME_LIMIT)) };
}

export type ScriptVisualQueueResult = HandOffResult & { jobs?: AgentJob[]; failed?: Array<{ section: string; error: string }> };

/**
 * Each spoken section is its own job, so sections are designed side by side, each one's slides arrive as soon as it
 * is done, and a failure costs only that section. Every job reads the whole script's outline and its neighbours,
 * so the deck still tells one story.
 */
export async function queueScriptVisuals(db: Pool, noteId: string, instruction: string, options: {
  sectionId?: string; conversationId?: string; requestedBy: 'app' | 'chat';
}): Promise<ScriptVisualQueueResult> {
  const subject = await resolveScriptVisualSubject(db, noteId);
  const request = scriptVisualRequest(subject.sections, options.sectionId);
  const theme = scriptVisualTheme(subject.sections);
  const jobs: AgentJob[] = [];
  const failed: Array<{ section: string; error: string }> = [];
  let firstError: unknown;
  let queued = false;
  for (const [index, section] of request.sections.entries()) {
    try {
      const result = await handOff(db, { specialist: SCRIPT_VISUAL_SPECIALIST, subjectId: noteId, requestedBy: options.requestedBy,
        conversationId: options.conversationId ?? null,
        input: parseScriptVisualInput({ instruction, sections: [section], openingSectionId: request.openingSectionId,
          closingSectionId: request.closingSectionId, theme, ...(index === 0 ? { skipped: request.skipped } : {}) }) });
      if (result.status === 'needs_confirmation') return result;
      if (result.status === 'queued') queued = true;
      jobs.push(result.job);
    } catch (error) {
      firstError ??= error;
      failed.push({ section: (visualSpokenText(section.content).trim() || 'Untitled section').slice(0, SKIPPED_NAME_LIMIT),
        error: error instanceof Error ? error.message : 'The section could not be queued.' });
    }
  }
  const first = jobs[0];
  if (!first) throw firstError instanceof Error ? firstError : new ValidationError('No script section could be queued.');
  return queued ? { status: 'queued', job: first, steps: [], jobs, failed } : { status: 'already_running', job: first, jobs, failed };
}

export async function readScriptVisualJob(db: Pool, jobId: string, noteId: string, ownerId?: string): Promise<ScriptVisualJobResult> {
  const job = await getAgentJob(db, jobId, ownerId);
  if (job.specialist !== SCRIPT_VISUAL_SPECIALIST || job.subjectId !== noteId || job.status !== 'done') {
    throw new ValidationError('Choose a completed Ariadne visual result for this script.');
  }
  return parseScriptVisualJobResult(job.result, noteId);
}

export async function runScriptVisualJob(context: SpecialistContext): Promise<SpecialistResult> {
  const job = await context.db.query<{ requested_by: 'app' | 'chat'; conversation_id: string | null; session_exists: boolean }>(
    `SELECT j.requested_by, j.conversation_id, s.id IS NOT NULL AS session_exists
       FROM agent_jobs j LEFT JOIN ai_chat_sessions s ON s.id::text=j.conversation_id WHERE j.id=$1`, [context.jobId]);
  const origin = job.rows[0];
  if (!origin || origin.requested_by === 'chat' && (!origin.conversation_id || !origin.session_exists)) {
    throw new ValidationError('The originating chat is unavailable; its source exclusions cannot be checked.');
  }
  const exclusions = async (client: Pool | PoolClient = context.db, lock = false): Promise<Set<string>> => {
    if (origin.requested_by !== 'chat' || !origin.conversation_id) return new Set();
    const result = await client.query<{ excluded_sources: Array<{ id: string }> | null }>(
      `SELECT excluded_sources FROM ai_chat_sessions WHERE id=$1${lock ? ' FOR SHARE' : ''}`, [origin.conversation_id]);
    if (!result.rows[0]) throw new ValidationError('The originating chat is unavailable; its source exclusions cannot be checked.');
    return new Set((result.rows[0].excluded_sources ?? []).map(source => source.id));
  };
  const initialExcluded = await exclusions();
  const script = initialExcluded.size ? await resolveCanonical(context.db, 'note', context.subjectId) : null;
  if (isExcluded(script?.aliases ?? [context.subjectId], initialExcluded)) {
    throw new ValidationError('The script is excluded from this conversation. Use it again before generating visuals.');
  }
  const assertUnchanged = async (client: Pool | PoolClient = context.db, lock = false): Promise<void> => {
    const current = await exclusions(client, lock);
    if ([...current].some(id => !initialExcluded.has(id))) {
      throw new ValidationError('The conversation has a new source exclusion. Retry the visual job under the current restrictions.');
    }
  };
  const input = parseScriptVisualInput(context.input);
  const snapshots = (input['sections'] as unknown[]).map(scriptVisualSnapshot);
  const skipped = (input['skipped'] as string[] | undefined) ?? [];
  const skippedNote = skipped.length
    ? `Not designed, no spoken text: ${skipped.map(name => `"${name}"`).join(', ')}.` : '';
  const drafts: ScriptVisualDraft[] = [];
  if (skippedNote) context.progress(skippedNote);
  context.progress('Reading the script\'s knowledge-graph relationships.');
  const graphNeighbours = await scriptVisualGraphContext(context.db, context.subjectId, initialExcluded);
  const priorDeckForms: ScriptVisualPriorForm[] = [];
  const current = (await resolveScriptVisualSubject(context.db, context.subjectId)).sections;
  const outline = current.map(section => visualSpokenText(section.content).trim()).filter(Boolean);
  const spoken = current.filter(section => visualSourceBlocks(section).length);
  const neighbour = (section: VisualScriptBlock | undefined): { title: string; spokenText: string } | null => section
    ? { title: visualSpokenText(section.content).trim(), spokenText: visualSourceBlocks(section).map(block => block.text).join(' ').slice(0, NEIGHBOUR_TEXT_LIMIT) } : null;
  for (const [index, section] of snapshots.entries()) {
    context.signal.throwIfAborted();
    context.progress(snapshots.length > 1 ? `Designing section ${index + 1} of ${snapshots.length}.` : `Designing "${visualSpokenText(section.content).trim() || 'Untitled section'}".`);
    const position = spoken.findIndex(item => item.id === section.id);
    const neighbours = {
      previous: position > 0 ? neighbour(spoken[position - 1]) : null,
      next: position >= 0 ? neighbour(spoken[position + 1]) : null,
    };
    const design = (target: VisualScriptBlock, renderedIssues?: Array<{ sceneId: string; issue: string }>): ReturnType<typeof designScriptVisuals> =>
      designScriptVisuals(target, String(input['instruction']), context.signal,
        section.id === input['openingSectionId'], graphNeighbours, section.id === input['closingSectionId'], priorDeckForms,
        context.db, initialExcluded, input['theme'] as ScriptVisualScene['theme'], new Map(), outline, neighbours, renderedIssues);
    const visuals = await design(section);
    await assertUnchanged();
    for (const scene of visuals.scenes) {
      if (scene.html || scene.svg) priorDeckForms.push({ sectionTitle: visualSpokenText(section.content).trim(), sceneTitle: scene.title,
        patternType: scene.visualSummary ?? (scene.theme === 'imagine' ? 'Imagine HTML composition' : 'Freeform drawing') });
      const deck = scene.composition?.deck;
      if (deck) priorDeckForms.push({ sectionTitle: String(section.content ?? ''), sceneTitle: scene.title, patternType: `deck:${deck.layout}` });
      const pattern = scene.composition?.pattern;
      if (pattern) {
        const focusSubject = pattern.subjects.find(subject => subject.id === pattern.focus);
        priorDeckForms.push({
          sectionTitle: String(section.content ?? ''),
          sceneTitle: scene.title,
          patternType: pattern.type,
          kind: pattern.kind,
          focusLabel: focusSubject?.label,
          focusAsset: focusSubject?.asset,
        });
      }
    }
    context.progress(`Checking rendered text fit and stage alignment on ${visuals.scenes.length} ${visuals.scenes.length === 1 ? 'slide' : 'slides'}.`);
    let laidOut = visuals;
    let measured = await requestLayoutReview(laidOut.scenes, context.signal);
    const issues = failingLayoutSceneIssues(measured);
    if (issues.length) {
      const imagineHtmlIssues = issues.filter(issue => visuals.scenes.some(scene =>
        scene.id === issue.sceneId && scene.theme === 'imagine' && !!scene.html));
      if (imagineHtmlIssues.length) {
        context.progress(`Repairing ${imagineHtmlIssues.length === 1 ? '1 Imagine slide' : `${imagineHtmlIssues.length} Imagine slides`} from the rendered review.`);
        const repairSection = { ...section, props: { ...section.props, scriptVisuals: JSON.stringify(visuals) } };
        laidOut = await design(repairSection, imagineHtmlIssues);
      }
      const structuredIssues = new Set(issues.filter(issue => !imagineHtmlIssues.some(htmlIssue => htmlIssue.sceneId === issue.sceneId))
        .map(issue => issue.sceneId));
      if (structuredIssues.size) {
        laidOut = { ...laidOut, scenes: laidOut.scenes.map(scene => structuredIssues.has(scene.id) ? verticalDeckScene(scene) : scene) };
      }
      measured = await requestLayoutReview(laidOut.scenes, context.signal);
    }
    const layoutReview = readLayoutReview(measured, laidOut.scenes);
    drafts.push({ section, visuals: laidOut, layoutReview, expectedVisuals: typeof section.props?.scriptVisuals === 'string' ? section.props.scriptVisuals : '' });
  }
  context.signal.throwIfAborted();
  await assertUnchanged();
  let result: ReturnType<typeof parseScriptVisualJobResult>;
  try { result = parseScriptVisualJobResult({ noteId: context.subjectId, sections: drafts, skipped }, context.subjectId); }
  catch (error) { throw new ValidationError(error instanceof Error ? error.message : 'The pending visual result could not be validated.'); }
  const checked = drafts.reduce((sum, draft) => sum + draft.visuals.scenes.length, 0);
  return { data: { ...result, url: `/think?noteId=${encodeURIComponent(context.subjectId)}&visualJobId=${encodeURIComponent(context.jobId)}` },
    summary: `Slides are ready. Rendered layout checked on ${checked} ${checked === 1 ? 'slide' : 'slides'}. They go into the presentation when the script is open in Think; Review visuals keeps every result.${skippedNote ? ` ${skippedNote}` : ''}`,
    beforeCommit: client => assertUnchanged(client, true) };
}
