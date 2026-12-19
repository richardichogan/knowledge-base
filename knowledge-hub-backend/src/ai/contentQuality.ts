import { getFoundryClient, type LlmJsonSchema } from './foundryClient.js';
import { withAiStage } from './aiWorkflow.js';
import { editorialAgent } from '../agents/agentIdentity.js';
import { AiError } from '../types/errors.js';
import type { ConversationMessage } from '../types/aiContext.js';
import { dialogueRequestText } from './dialoguePolicy.js';
import { promptGuidance } from './operationalGuidance.js';
import { getDb } from '../db/db.js';
import { spokenWordCount } from './scriptLength.js';

const REVIEW_TOKENS = 2_500;

/**
 * Content Athena creates (notes, scripts, Outputs, drafts) is reviewed against the user's brief before it is delivered.
 * requestsMissingInput marks a reply that asks for something the piece cannot be written without instead of attempting it.
 * reportsLimitation marks a reply that truthfully reports a requested capability is unavailable or failed this turn.
 */
export interface QualityVerdict { pass: boolean; findings: string[]; requestsMissingInput: boolean; reportsLimitation: boolean }

export interface QualityReviewInput {
  kind: string;
  content: string;
  request: string;
  history: readonly ConversationMessage[];
  /** Replaces the conversation-derived brief, e.g. with only the turns that authorise replacing the note with supplied text. */
  brief?: string[] | undefined;
  /** The content reproduces the user's own pasted text or the draft last shown in chat. */
  replacementSource?: 'user-supplied' | 'approved-chat-draft' | undefined;
  /** The open note as it stood before this edit: the piece the user's request refers to. */
  currentNote?: string | undefined;
  /** The note title the editor keeps above a whole-note replacement, so the reviewer judges the replacement without it. */
  retainedTitle?: string | undefined;
  /** The text the user supplied or approved for a whole-note replacement, so lines kept from the old note can be found. */
  suppliedText?: string | undefined;
  /** Findings on the rejected version this content corrects, so a re-review checks them rather than starting afresh. */
  previousFindings?: readonly string[] | undefined;
  /** The document open on screen when the user asked, so figures taken from it count as supported. */
  documentInView?: { type?: string | undefined; title?: string | undefined; content: string } | undefined;
  /** The content is checked before it is saved, so no save receipt or link can exist yet. */
  stage?: 'before-save' | undefined;
  /** The only text this edit adds to the existing note, when it adds without changing anything already there. */
  addedContent?: string | undefined;
  scriptEdit?: {
    scope: 'full' | 'changed-sections';
    changedContent?: unknown;
    previousSections?: unknown;
    previousFindings: string[];
    /** Counted mechanically, so the reviewer never miscounts sentences or words. */
    sectionStats?: ScriptSectionStats[];
    /** The first sentence the audience hears, so an "open with" requirement is checked against it. */
    openingSentence?: string;
    /** Sections identical to the version last reviewed in this turn. */
    unchangedSections?: string[];
  };
  rules?: string;
  evidence?: string;
  /** The tools Athena could use this turn, so a reported limitation can be checked against what was actually available. */
  availableTools?: readonly string[] | undefined;
  /** Tools a visual request may need that this turn did not have, so a reply saying so is checked as a limitation, not a refusal. */
  requestedButUnavailable?: readonly string[] | undefined;
  signal?: AbortSignal | undefined;
}

const BRIEF_CHARS = 30_000;
const CONTENT_CHARS = 120_000;
const EVIDENCE_CHARS = 40_000;

/** Any written content, however short, is reviewed; only an edit that adds no words (a pure deletion) is not new content. */
export const hasWrittenContent = (text: string): boolean => /\S/.test(text);

export interface ScriptSectionStats { heading: string; sentences: number; words: number }

/** The headed sections of a Script's markdown, below its title. */
function scriptSections(markdown: string): Array<{ heading: string; text: string }> {
  const sections: Array<{ heading: string; text: string }> = [];
  for (const line of markdown.split('\n')) {
    const heading = /^\s*#{2,6}\s+(.+?)\s*$/.exec(line)?.[1];
    if (heading !== undefined) sections.push({ heading, text: '' });
    else if (sections.length && line.trim()) sections.at(-1)!.text += `${line.trim()}\n`;
  }
  return sections;
}

const SENTENCE_BREAK = /(?<=[.!?…]["'”’)]?)\s+(?=["'“‘(]?[\p{Lu}\p{N}])/u;
const spokenSentences = (text: string): string[] => {
  const spoken = text.replace(/\[[^\]]*\]/g, ' ').replace(/[*_`>|]/g, ' ').replace(/\s+/g, ' ').trim();
  return spoken ? spoken.split(SENTENCE_BREAK).filter(part => /[\p{L}\p{N}]/u.test(part)) : [];
};

/** Sentence and word counts per section, the Script's opening sentence, and the sections unchanged since the last review, for a whole-Script review. */
export function scriptReviewFacts(markdown: string, lastReviewed?: string): { sectionStats: ScriptSectionStats[]; openingSentence?: string; unchangedSections?: string[] } {
  const sections = scriptSections(markdown);
  const sectionStats = sections.map(({ heading, text }) => ({ heading, sentences: spokenSentences(text).length, words: spokenWordCount(text) }));
  // The first sentence the audience hears, so "open with" requirements are checked against it rather than a later line.
  const opening = sections.map(({ text }) => spokenSentences(text)[0]).find(sentence => sentence !== undefined)?.replace(/\s+(?=[.,;:!?…])/g, '').trim();
  const openingFact = opening ? { openingSentence: opening } : {};
  if (lastReviewed === undefined) return { sectionStats, ...openingFact };
  const before = new Map(scriptSections(lastReviewed).map(({ heading, text }) => [heading.toLowerCase(), text.replace(/\s+/g, ' ').trim()]));
  const unchangedSections = sections.filter(({ heading, text }) => before.get(heading.toLowerCase()) === text.replace(/\s+/g, ' ').trim())
    .map(({ heading }) => heading);
  return { sectionStats, ...openingFact, unchangedSections };
}

const REPEATED_SENTENCE_MIN_WORDS = 5;
const comparableText = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

export interface ContentReviewFacts {
  repeatedSentences?: string[];
  unchangedFromCurrentNote?: true;
  keptFromCurrentNote?: string[];
  missingSuppliedPassages?: string[];
  retainedNoteTitle?: string;
  additionsOnly?: true;
}

const MISSING_PASSAGES_LIMIT = 20;
const proseLine = (line: string): string => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/[*_`>]/g, ' ').replace(/\s+/g, ' ').trim();
const bodyLines = (text: string): string[] => text.split('\n').filter(line => !/^\s*(?:#|\|)/.test(line)).map(proseLine).filter(Boolean);

/**
 * Repeated sentences and an unchanged note, found mechanically because reviewers pass both when reading by eye. With
 * supplied replacement text, also the content lines taken from the current note that the supplied text does not contain,
 * and the supplied sentences the content no longer contains word for word.
 */
export function contentReviewFacts(content: string, currentNote?: string, supplied?: string): ContentReviewFacts {
  const counts = new Map<string, { sentence: string; count: number }>();
  for (const line of content.split('\n')) {
    if (/^\s*(?:#|\|)/.test(line)) continue;
    const prose = proseLine(line);
    for (const sentence of prose.split(SENTENCE_BREAK)) {
      const key = comparableText(sentence);
      if (key.split(' ').length < REPEATED_SENTENCE_MIN_WORDS) continue;
      const seen = counts.get(key);
      if (seen) seen.count += 1;
      else counts.set(key, { sentence: sentence.trim(), count: 1 });
    }
  }
  const repeatedSentences = [...counts.values()].filter(({ count }) => count > 1).map(({ sentence }) => sentence);
  const unchanged = !!currentNote?.trim() && comparableText(currentNote) === comparableText(content);
  let keptFromCurrentNote: string[] | undefined;
  let missingSuppliedPassages: string[] | undefined;
  if (supplied !== undefined && currentNote?.trim()) {
    const note = comparableText(currentNote);
    // A short line such as a standfirst only counts as kept when it is a whole line of the note, not any matching words.
    const noteLines = new Set(bodyLines(currentNote).map(comparableText));
    const source = comparableText(supplied);
    keptFromCurrentNote = bodyLines(content).filter(line => {
      const key = comparableText(line);
      if (!key || source.includes(key)) return false;
      return key.split(' ').length >= REPEATED_SENTENCE_MIN_WORDS ? note.includes(key) : noteLines.has(key);
    });
  }
  if (supplied !== undefined) {
    const written = comparableText(content);
    const missing = bodyLines(supplied).flatMap(line => line.split(SENTENCE_BREAK)).map(sentence => sentence.trim()).filter(sentence => {
      const key = comparableText(sentence);
      return key.split(' ').length >= REPEATED_SENTENCE_MIN_WORDS && !written.includes(key);
    });
    if (missing.length > 0) missingSuppliedPassages = missing.slice(0, MISSING_PASSAGES_LIMIT);
  }
  return { ...(repeatedSentences.length > 0 && { repeatedSentences }), ...(unchanged && { unchangedFromCurrentNote: true as const }),
    ...(keptFromCurrentNote && { keptFromCurrentNote }), ...(missingSuppliedPassages && { missingSuppliedPassages }) };
}

/** The user's own words in this conversation, newest last: the brief the content is judged against. */
export function conversationBrief(history: readonly ConversationMessage[], request: string): string[] {
  const turns = [...history.filter(message => message.role === 'user').map(message => dialogueRequestText(message.content)), dialogueRequestText(request)]
    .map(text => text.trim()).filter(Boolean);
  const kept: string[] = [];
  let total = 0;
  for (const turn of turns.reverse()) {
    if (total + turn.length > BRIEF_CHARS && kept.length) break;
    kept.unshift(turn.slice(0, BRIEF_CHARS));
    total += turn.length;
  }
  return kept;
}

const SCHEMA: LlmJsonSchema = { name: 'content_quality_review', schema: { type: 'object', additionalProperties: false,
  required: ['pass', 'findings', 'requestsMissingInput', 'reportsLimitation'], properties: {
    pass: { type: 'boolean' }, findings: { type: 'array', items: { type: 'string' } }, requestsMissingInput: { type: 'boolean' },
    reportsLimitation: { type: 'boolean' },
  } } };

/** Reviews the content, retrying once if the reviewer itself fails; throws if no verdict could be obtained. */
export async function reviewContentQuality(input: QualityReviewInput): Promise<QualityVerdict> {
  try {
    return await runQualityReview(input);
  } catch (error) {
    if (input.signal?.aborted) throw error;
    return runQualityReview(input);
  }
}

async function runQualityReview(input: QualityReviewInput): Promise<QualityVerdict> {
  // Empty criteria still leave the brief, rules and evidence to review against.
  const [role, criteria] = await Promise.all([
    promptGuidance(input.scriptEdit ? 'script-edit-quality-reviewer' : 'content-quality-reviewer', {}, getDb()),
    input.scriptEdit ? Promise.resolve('') : promptGuidance('content-quality-review', {}, getDb()),
  ]);
  if (input.scriptEdit && !role.trim()) throw new AiError('Script edit review guidance is unavailable.');
  if (input.scriptEdit && input.content.length > CONTENT_CHARS) throw new AiError('The Script edit exceeds the review limit.');
  const lines = input.content.split('\n');
  const first = lines.findIndex(line => line.trim() !== '');
  const title = input.retainedTitle?.trim();
  const sameLine = (a: string, b: string): boolean => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();
  // The editor keeps the note's title above every body edit and a Script's cards, so the content is judged without it.
  const keptTitle = title !== undefined && title !== '' && sameLine(lines[first] ?? '', title) ? title : undefined;
  const withoutKeptTitle = (text: string): string => {
    const textLines = text.split('\n');
    const start = textLines.findIndex(line => line.trim() !== '');
    return keptTitle !== undefined && start >= 0 && sameLine(textLines[start]!, keptTitle) ? textLines.slice(start + 1).join('\n').trim() : text;
  };
  const content = withoutKeptTitle(input.content);
  const retainedNoteTitle = keptTitle === undefined ? {} : { retainedNoteTitle: keptTitle.replace(/^#+\s*/, '') };
  const added = input.addedContent?.trim() ? input.addedContent.trim() : undefined;
  const facts: ContentReviewFacts = input.scriptEdit ? retainedNoteTitle : {
    ...contentReviewFacts(content.slice(0, CONTENT_CHARS), input.currentNote === undefined ? undefined : withoutKeptTitle(input.currentNote).slice(0, CONTENT_CHARS),
      input.suppliedText?.slice(0, CONTENT_CHARS)),
    ...retainedNoteTitle,
    ...(added !== undefined && { additionsOnly: true as const }),
  };
  const documentInView = input.documentInView?.content.trim() ? {
    ...(input.documentInView.type && { type: input.documentInView.type }),
    ...(input.documentInView.title && { title: input.documentInView.title }),
    content: input.documentInView.content.slice(0, CONTENT_CHARS),
  } : undefined;
  const payload = {
    criteria,
    kind: input.kind,
    ...(input.stage && { stage: input.stage }),
    brief: input.brief?.map(turn => turn.slice(0, BRIEF_CHARS)) ?? conversationBrief(input.history, input.request),
    ...(input.replacementSource && { replacementSource: input.replacementSource }),
    ...(input.currentNote?.trim() && { currentNote: input.currentNote.slice(0, CONTENT_CHARS) }),
    ...(input.currentNote && input.currentNote.length > CONTENT_CHARS && { currentNoteTruncated: true }),
    ...(documentInView && { documentInView }),
    ...(!input.scriptEdit && input.previousFindings?.length ? { previousFindings: input.previousFindings } : {}),
    ...(input.scriptEdit && { scriptEdit: input.scriptEdit }),
    ...(Object.keys(facts).length > 0 && { facts }),
    ...(input.availableTools && { availableTools: input.availableTools }),
    ...(input.requestedButUnavailable?.length && { requestedButUnavailable: input.requestedButUnavailable }),
    rules: input.rules ?? '',
    evidence: (input.evidence ?? '').slice(-EVIDENCE_CHARS),
    ...(added !== undefined && { addedContent: added.slice(0, CONTENT_CHARS) }),
    content: content.slice(0, CONTENT_CHARS),
    ...(content.length > CONTENT_CHARS && { note: 'Content truncated for review; judge only what is supplied.' }),
  };
  return editorialAgent.run('momus', () => withAiStage('momus:content-quality-review', async () => {
    input.signal?.throwIfAborted();
    const raw = await getFoundryClient('discover-editorial').chat('standard', [
      ...(role ? [{ role: 'system' as const, content: role }] : []),
      { role: 'user', content: JSON.stringify(payload) },
    ], REVIEW_TOKENS, undefined, input.signal, SCHEMA);
    let result: unknown;
    try { result = JSON.parse(raw); } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new AiError('The quality reviewer returned an unreadable review.');
    }
    const value = result as { pass?: unknown; findings?: unknown; requestsMissingInput?: unknown; reportsLimitation?: unknown };
    if (typeof value?.pass !== 'boolean' || !Array.isArray(value.findings)) throw new AiError('The quality reviewer returned an incomplete review.');
    if (input.scriptEdit && (typeof value.requestsMissingInput !== 'boolean'
      || value.findings.some(item => typeof item !== 'string' || !item.trim()) || value.requestsMissingInput && value.pass)) {
      throw new AiError('The Script reviewer returned an inconsistent verdict.');
    }
    const findings = value.findings.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map(item => item.trim());
    const pass = value.pass && findings.length === 0;
    return { pass, findings: pass ? [] : findings.length ? findings : ['The reviewer rejected the content without a specific finding; check it against every part of the brief.'],
      requestsMissingInput: value.requestsMissingInput === true, reportsLimitation: !input.scriptEdit && value.reportsLimitation === true };
  }));
}

export function qualityFindingsText(findings: readonly string[]): string {
  return findings.map((finding, index) => `${index + 1}. ${finding}`).join('\n');
}
