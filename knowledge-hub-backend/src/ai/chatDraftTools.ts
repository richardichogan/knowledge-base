/**
 * ai/chatDraftTools.ts — Athena's Think drafts: Sparks and note drafts, including daily reflections and meeting outcomes.
 */
import type { Pool } from 'pg';
import { env } from '../config/env.js';
import { ownerProfile } from '../config/ownerProfile.js';
import { dailyReflectionNoteId } from '../services/dailyReflection.js';
import { linkMeetingOutcome, meetingEvent, outcomeNoteFor, type MeetingEvent } from '../services/meetingOutcomes.js';
import { insertNoteRecord } from '../services/noteRecords.js';
import { createSpark } from '../services/sparkService.js';
import { scriptNoteBlocks, scriptSectionMarkdown, spokenScriptSections } from '../utils/scriptNoteContent.js';
import { NOTE_CONTENT_TYPES } from './chatToolDefinitions.js';
import { FoundryClient } from './foundryClient.js';
import { textToBlocks } from './markdownToNoteBlocks.js';

const MEETING_TITLE_CHARS = 160;
const STRONG_PROJECT_FIT = 2;
const SCRIPT_MIN_SECTIONS = 2;
const SCRIPT_SECTIONS_ERROR = { error: 'Script not created: it needs at least two section headings (## Section name), each followed by its own spoken text. A leading # line is the title, not a section.', code: 'SCRIPT_SECTIONS_MISSING' } as const;

/** The reason a new Script cannot be created as written, or undefined when it has enough spoken sections. */
export function scriptSectionsProblem(content: string): string | undefined {
  return spokenScriptSections(scriptSectionMarkdown(content)) < SCRIPT_MIN_SECTIONS ? SCRIPT_SECTIONS_ERROR.error : undefined;
}

/** e.g. "Daily reflection - 21 May 2026". */
export function dailyReflectionTitle(date: string): string {
  const long = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return `Daily reflection - ${long}`;
}

export async function createSparkFromChat(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  if (typeof args['body'] !== 'string' || args['body'].trim() === '') {
    return { error: 'body is required: provide the thought to save as a Spark.' };
  }
  const tags = args['tags'];
  const sparkTags: string[] = [];
  if (tags !== undefined) {
    if (!Array.isArray(tags)) return { error: 'tags must be an array of non-empty tag names.' };
    for (const tag of tags) {
      if (typeof tag !== 'string' || tag.trim() === '') return { error: 'tags must be an array of non-empty tag names.' };
      sparkTags.push(tag.trim());
    }
  }
  const sourceId = args['sourceId'];
  const sourceType = args['sourceType'];
  if ((sourceId == null) !== (sourceType == null)) {
    return { error: 'sourceId and sourceType must both be present or both absent.' };
  }
  if (sourceId != null && (typeof sourceId !== 'string' || sourceId.trim() === '')) {
    return { error: 'sourceId must be a non-empty string.' };
  }
  if (sourceType != null && (typeof sourceType !== 'string' || sourceType.trim() === '')) {
    return { error: 'sourceType must be a non-empty string.' };
  }
  const spark = await createSpark(db, {
    body: args['body'].trim(),
    tags: [...new Set(sparkTags)],
    sourceId: typeof sourceId === 'string' ? sourceId.trim() : null,
    sourceType: typeof sourceType === 'string' ? sourceType.trim() : null,
  });
  return { created: true, spark, note: 'Saved in Sparks in the Think section. Confirm briefly using the saved body.' };
}

// ── create_note_draft ────────────────────────────────────────────────────────

function inferAthenaDraftContentType(title: string, content: string): typeof NOTE_CONTENT_TYPES[number] | null {
  const titleText = title.toLowerCase();
  const combined = `${title}\n${content}`.toLowerCase();
  const newsletterSignal =
    /\bnewsletter\b/.test(combined) ||
    /\breaching for the cloud\b/.test(combined) ||
    /\bedition\s+\d+\b/.test(titleText);
  const blogSignal =
    /\bblog post\b/.test(combined) ||
    /\bquick post\b/.test(combined) ||
    /\bfull post\b/.test(combined) ||
    /\bcms package\b/.test(combined) ||
    /\bthe microsoft cloud blog\b/.test(combined);

  if (newsletterSignal && !blogSignal) return 'newsletter';
  if (blogSignal && !newsletterSignal) return 'blog';
  if (/\bnewsletter edition\b/.test(titleText)) return 'newsletter';
  return null;
}

export async function createNoteDraft(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const reflectionDate = args['dailyReflectionDate'];
  if (reflectionDate !== undefined) {
    if (typeof reflectionDate !== 'string') return { error: 'dailyReflectionDate must be a valid YYYY-MM-DD date.' };
    try { dailyReflectionNoteId(reflectionDate); }
    catch { return { error: 'dailyReflectionDate must be a valid YYYY-MM-DD date.' }; }
  }
  const dailyReflection = typeof reflectionDate === 'string';
  // A debrief recorded after a meeting: one Meeting note per calendar entry, linked so later preparation can find it.
  let meeting: MeetingEvent | null = null;
  if (args['meetingEventId'] !== undefined) {
    if (dailyReflection) return { error: 'Use dailyReflectionDate or meetingEventId, not both.' };
    try { meeting = await meetingEvent(db, args['meetingEventId']); }
    catch (error) { return { error: error instanceof Error ? error.message : 'That calendar entry could not be read.' }; }
    const existing = await outcomeNoteFor(db, meeting.id);
    if (existing) {
      return {
        success: true,
        alreadyExists: true,
        note: { id: existing, contentType: 'meeting', url: `${env.FRONTEND_BASE_URL}/think?noteId=${existing}` },
        message: 'An outcome note already exists for this meeting. It was not overwritten; open it to add anything further.',
      };
    }
  }
  const title = dailyReflection ? dailyReflectionTitle(reflectionDate)
    : meeting ? meetingOutcomeTitle(meeting)
    : typeof args['title'] === 'string' && args['title'].trim() !== '' ? args['title'].trim() : 'Untitled';
  const rawContent = typeof args['content'] === 'string' ? args['content'] : '';
  if (rawContent.trim() === '') return { error: 'content is required' };
  // The editor takes a note's title from its first H1 on autosave, so a fixed title must be that H1.
  const content = dailyReflection || meeting ? `# ${title}\n\n${rawContent.trimStart().replace(/^#[ \t]+[^\n]*\n*/, '')}` : rawContent;
  const contentType = dailyReflection ? 'daily-reflection'
    : meeting ? 'meeting'
    : NOTE_CONTENT_TYPES.includes(args['contentType'] as typeof NOTE_CONTENT_TYPES[number])
      ? args['contentType'] as string
      : inferAthenaDraftContentType(title, content) ?? 'note';
  const stableId = dailyReflection ? dailyReflectionNoteId(reflectionDate) : undefined;
  const requested = typeof args['projectId'] === 'string' && args['projectId'].trim() !== '' ? args['projectId'].trim() : null;
  const projectId = dailyReflection ? ownerProfile().projects.work
    : meeting ? await meetingOutcomeProject(db, requested, meeting)
    : await resolveNoteProject(db, requested, title, content, contentType);

  const markdown = contentType === 'script' ? scriptSectionMarkdown(content) : content;
  // Each section heading becomes a Script card that can carry a slide; one card holding the whole script is undivided.
  if (contentType === 'script' && spokenScriptSections(markdown) < SCRIPT_MIN_SECTIONS) return SCRIPT_SECTIONS_ERROR;
  let blocks: unknown[] = textToBlocks(markdown);
  if (contentType === 'script') {
    try { blocks = scriptNoteBlocks(blocks); }
    catch (error) { return { error: `Script not created: ${error instanceof Error ? error.message : 'Invalid delivery annotations.'}` }; }
  }
  const wrapper = { title, contentType, contentJson: JSON.stringify(blocks) };

  const { note, created } = await insertNoteRecord(db, {
    content: JSON.stringify(wrapper),
    ...(projectId !== null ? { projectId } : {}),
  }, { stableId });
  if (!created) return {
    success: true, alreadyExists: true,
    note: { id: note.id, title, contentType, url: `${env.FRONTEND_BASE_URL}/think?noteId=${note.id}` },
    message: 'A daily summary already exists for this date. It was not overwritten.',
  };
  if (meeting) await linkMeetingOutcome(db, meeting, note.id);
  const linkedArticles = projectId === null || dailyReflection || meeting
    ? 0
    : await linkNoteToDiscoveredArticles(db, note.id, projectId, content).catch(() => 0);
  return {
    success: true,
    note: {
      id: note.id,
      title,
      contentType,
      projectId,
      ...(linkedArticles > 0 ? { linkedDiscoverArticles: linkedArticles } : {}),
      // Deep link back into the Think library — same pattern as summariseTask().
      url: `${env.FRONTEND_BASE_URL}/think?noteId=${note.id}`,
    },
    ...(meeting ? { guidance: 'The outcome is saved and linked to the meeting. Now list each action that is the user\'s and not already in Plan and offer to create those tasks (and a Waiting-on task for anything someone owes them); offer to add anything to raise with a person next time to their To raise list. Create them only after the user agrees.' } : {}),
  };
}

/** e.g. "Design review - 9 December 2026": fixed so the outcome of each meeting in a series is easy to find. */
function meetingOutcomeTitle(meeting: MeetingEvent): string {
  const date = new Date(meeting.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
  return `${meeting.title.trim().slice(0, MEETING_TITLE_CHARS)} - ${date}`;
}

/** The workstream the user chose, else the one the calendar entry is filed under, else general practice work. */
async function meetingOutcomeProject(db: Pool, requested: string | null, meeting: MeetingEvent): Promise<string> {
  for (const candidate of [requested, meeting.projectContext === 'personal' ? null : meeting.projectContext]) {
    if (!candidate) continue;
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM projects WHERE id = $1 OR lower(name) = lower($1) LIMIT 1`, [candidate]);
    if (rows[0] !== undefined) return rows[0].id;
  }
  return ownerProfile().projects.work;
}

/**
 * Picks the project a new Athena note belongs to: a valid requested project, else the live project it most
 * directly serves (so an IMAGINE-relevant source note lands in IMAGINE, not the blog bucket), else the default.
 */
export async function resolveNoteProject(db: Pool, requested: string | null, title: string, content: string, contentType: string): Promise<string> {
  if (requested !== null) {
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM projects WHERE id = $1 OR lower(name) = lower($1) LIMIT 1`, [requested]);
    if (rows[0] !== undefined) return rows[0].id;
  }
  if (contentType !== 'blog' && contentType !== 'newsletter') {
    try {
      const { loadFocusProjects, assessProjectFit } = await import('../integrations/discovery/projectFit.js');
      const projects = await loadFocusProjects(db);
      const fits = (await assessProjectFit(new FoundryClient('note-project'), projects, [{ id: 'note', title, body: content, url: null }])).get('note') ?? [];
      const best = fits.find((f) => f.fit === STRONG_PROJECT_FIT)
        ?? fits.find((f) => f.fit === 1 && projects.find((p) => p.id === f.projectId)?.importance === 'high');
      if (best !== undefined) return best.projectId;
    } catch (err) {
      console.warn('[create_note_draft] project inference failed:', err instanceof Error ? err.message : String(err));
    }
  }
  return ownerProfile().projects.content;
}

/**
 * When a note is written from a discovered article (e.g. a shared link), records the link on the article and, if the
 * note sits in a live project, treats the article as directly relevant to it — restoring it from Shelved.
 */
async function linkNoteToDiscoveredArticles(db: Pool, noteId: string, projectId: string, content: string): Promise<number> {
  const urls = content.match(/https?:\/\/[^\s)<>"\]]+/g) ?? [];
  if (urls.length === 0) return 0;
  const { rows: projectRows } = await db.query<{ name: string; importance: string | null }>(`SELECT name, importance FROM projects WHERE id = $1`, [projectId]);
  const project = projectRows[0];
  const { PROJECT_BOOST, PROJECT_PROTECT_BOOST, markUserInterest } = await import('../integrations/discovery/projectFit.js');
  const high = project?.importance === 'high' || project?.importance === 'critical';
  return markUserInterest(db, urls, {
    reason: 'note',
    noteId,
    // A note written from an article always keeps it out of the auto-shelf.
    boost: Math.max(PROJECT_PROTECT_BOOST, high ? PROJECT_BOOST.highDirect : PROJECT_BOOST.normalDirect),
    fit: project === undefined ? null : { projectId, name: project.name, fit: 2, why: 'You wrote a Think note from it' },
  });
}
