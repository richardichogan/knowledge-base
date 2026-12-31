/**
 * ai/noteEdits.ts — edits Athena *proposes* to the Think note that is open
 * alongside the chat. Nothing here changes the saved note: proposals are
 * returned with the reply and applied through the protected live editor.
 * Explicitly requested previews remain manual; ordinary edit requests apply directly.
 */

import { scriptAnnotationRuns } from '../podcasts/scriptAnnotations.js';
import { replaceMatches, tableRowSpan, tableRowSpanOffset } from '../utils/textMatches.js';
import { applyNoteEdits, inlineText as blockText } from '../utils/noteEditApplier.js';
import { JsonNoteEditor } from '../utils/jsonNoteEditor.js';
import { spokenWordCount } from './scriptLength.js';
import { acceptedNoteOffer, acceptsChatOffer, acceptsOffer, complaintAsInstruction, dialogueRequestText, draftRequestedInChat, isEditComplaint, isRetryNudge, offeredDestination, requestsWholePieceRewrite, writingIntentText } from './dialoguePolicy.js';
import type { ConversationMessage } from '../types/aiContext.js';
import { parseScriptVisuals, visualSourceCurrent, type ScriptVisuals } from '../utils/scriptVisuals.js';
import { parseScriptDemo, type ScriptDemo } from '../utils/scriptDemo.js';
import { splitScriptTitle, type ScriptSectionBlock } from '../utils/scriptSections.js';

export type NoteEditAction =
  | 'append'           // add to the end of the note
  | 'prepend'          // add at the top (after the title heading)
  | 'add_to_section'   // add at the end of the section under `heading`
  | 'replace_section'  // replace the content under `heading` (heading kept unless markdown starts with one)
  | 'delete_section'   // remove `heading` and its content
  | 'replace_text'     // replace exact text `find` with `markdown`
  | 'replace_all'
  | 'format_blocks'    // change how existing blocks are styled (heading, list, quote…); never changes wording
  | 'replace_every'    // replace every exact occurrence of `find` with `markdown` throughout the note (title excluded)
  | 'move_section'     // move a heading and its content before another heading (or to the end); never changes wording
  | 'set_script_visuals' | 'set_script_demo' | 'set_script_direction' | 'set_script_storyboard';

export const NOTE_FORMAT_STYLES = ['paragraph', 'h1', 'h2', 'h3', 'bullet', 'numbered', 'checklist', 'quote'] as const;
export type NoteFormatStyle = typeof NOTE_FORMAT_STYLES[number];

export interface NoteBlockFormat { blockId: string; style: NoteFormatStyle; stripMarker?: boolean }

export interface NoteSectionMove { blockId: string; beforeId?: string }

export interface NoteEditProposal {
  /** Set by the server after checking the proposal against saved writing, never by the model. */
  expectedRevision?: number;
  delivery?: 'apply' | 'preview';
  action: NoteEditAction;
  heading?: string;
  find?: string;
  markdown?: string;
  summary: string;
  sectionId?: string;
  visuals?: ScriptVisuals;
  expectedVisuals?: string;
  demo?: ScriptDemo;
  expectedDemo?: string;
  direction?: string;
  expectedDirection?: string;
  pace?: number;
  expectedPace?: number;
  locked?: boolean;
  expectedLocked?: boolean;
  layout?: Array<{ n: number; to?: number; as: NoteFormatStyle; stripMarker?: boolean }>;
  formats?: NoteBlockFormat[];
  move?: { n: number; before?: number };
  moves?: NoteSectionMove[];
  wholeWord?: boolean;
}

const ACTIONS: readonly NoteEditAction[] = ['append', 'prepend', 'add_to_section', 'replace_section', 'delete_section', 'replace_text', 'replace_all', 'format_blocks', 'move_section', 'replace_every'];
const FORMAT_OPERATION_LIMIT = 400;
const FORMAT_RANGE_LIMIT = 400;
const SUMMARY_CHARS = 200;
const LAYOUT_PREVIEW_CHARS = 80;
const SECTION_LABEL_CHARS = 80;
const HEADING_LEVELS = { default: 2, subheading: 3 };
const REPAIR_CONTEXT_CHARS = 24_000;
const REPAIR_MATCH_LIMIT = 12;
const REPAIR_PRECEDING_PARAGRAPHS = 3;
const REPAIR_FOLLOWING_PARAGRAPHS = 6;

function protectsNoteStructure(request: string): boolean {
  return /\b(?:keep|preserve|retain|restore|don['’]t change|do not change|without changing)\b[\s\S]{0,80}\b(?:formatting|format|structure|layout)\b/i.test(request);
}

export function allowsStructuralNoteEdits(message: string): boolean {
  const request = message.replace(/^\s*\[Viewing (?:note|document):[^\n]*\]\s*/i, '');
  if (protectsNoteStructure(request)) return false;
  return allowsFullNoteRewrite(request) || allowsScriptSectionDeletion(request)
    || /\b(?:rewrite|redraft|restructure|reformat|reorgani[sz]e|format|convert)\b|\b(?:add|insert|append|prepend|remove|delete)\b[\s\S]{0,80}\b(?:section|paragraph|heading|table|list|content)\b/i.test(request);
}

const REWRITE_TARGET = String.raw`(?:note|article|newsletter(?:\s+(?:post|issue))?|blog(?:\s+post)?|post|piece|draft|document|script)`;
const REWRITE_TARGET_REF = String.raw`(?:(?:the|this|that|my|our)\s+)?(?:(?:whole|entire|full|complete|existing|current|open)\s+)?` + REWRITE_TARGET;
const REWRITE_BODY = String.raw`(?:text|content|contents|body|copy)`;
const IMPERATIVE = String.raw`(?:^|[,;:]\s*|\b(?:and|then|now|just|please|so|simply|go ahead and|(?:can|could|would|will) you(?:\s+please)?|i (?:want|need) you to|you (?:need|have|must|should) to)\s+)`;
const REPLACEMENT = String.raw`(?:(?:(?:the|this|that|your|my)\s+)?(?:(?:text|draft|version|copy|article|rewrite|one)\s+)?above\b`
  + String.raw`|(?:(?:the|this|that|your|my)\s+)?(?:new|revised|updated|final|rewritten|latest|improved|corrected|full|complete)\s+(?:draft|version|text|copy|article|rewrite|newsletter|post)\b`
  + String.raw`|\w+['’]s\s+(?:(?:new|revised|updated|full)\s+)?(?:version|draft|updates|changes|edits|text|copy|article|rewrite)\b`
  + String.raw`|(?:the|this|that|your)\s+(?:draft|version|rewrite|text|copy)\s+(?:you|i)\s+(?:just\s+)?(?:wrote|gave|produced|showed|pasted|shared|drafted|sent)\b`
  + String.raw`|(?:(?:the|this|that|your)\s+)?(?:draft|version|rewrite|text|copy)\s+(?:(?:above|earlier)\s+)?(?:in|from) (?:the |this )?chat(?:\s+window)?\b`
  + String.raw`|what\s+\w+\s+(?:wrote|came up with|produced|drafted|gave me|suggested)\b)`;
const WHOLE_TEXT_REPLACEMENT = new RegExp(IMPERATIVE + String.raw`(?:replace|overwrite|rewrite)\s+(?:all\s+(?:of\s+)?)?(?:(?:the|this|that|my|our)\s+)?(?:(?:whole|entire|full|complete)\s+` + REWRITE_TARGET
  + String.raw`\b|(?:(?:whole|entire|full|complete|existing|current|open)\s+)?(?:` + REWRITE_TARGET + String.raw`(?:['’]s)?\s+)?` + REWRITE_BODY
  + String.raw`\b)(?!\s*(?:…|["“”'‘’:])|\s+(?:that|which|where|saying|says|reading|containing|about|around|on|for|near|of)\b)`, 'i');
const REPLACE_WITH_DRAFT = new RegExp(IMPERATIVE + String.raw`(?:replace|overwrite|update|fill|swap|refresh|populate)\s+(?:(?:it|this|that)\b|` + REWRITE_TARGET_REF
  + String.raw`(?:['’]s)?(?:\s+` + REWRITE_BODY + String.raw`)?|(?:(?:the|this|that|my|our)\s+)?` + REWRITE_BODY + String.raw`)\s+(?:(?:out\s+)?with|for)\s+` + REPLACEMENT, 'i');
const CLEAR_NOTE = new RegExp(IMPERATIVE + String.raw`(?:(?:delete|remove|clear|wipe|empty|erase)\s+(?:everything|(?:all\s+(?:of\s+)?)?(?:(?:the|this|that|my|our)\s+)?(?:(?:whole|entire|full|complete|existing|current)\s+)?`
  + REWRITE_BODY + String.raw`)\s+(?:of|in|from)\s+` + REWRITE_TARGET_REF + String.raw`|(?:clear|wipe|empty|erase)\s+(?:out\s+)?` + REWRITE_TARGET_REF + String.raw`)\b`, 'i');
const REPLACEMENT_INTENT = /\b(?:replace|update|fill|put|paste|insert|swap|with)\b[\s\S]{0,80}\b(?:draft|version|text|above|rewrite|copy)\b/i;
const EDITORIAL_UPDATE = new RegExp(IMPERATIVE + String.raw`(?:update|revise|amend)\s+` + REWRITE_TARGET_REF
  + String.raw`\s+with\s+(?:the|these|those|your|my)\s+(?:updates|changes|edits|amendments|corrections|version|draft|rewrite|text)\s+(?:from|by|in)\b`, 'i');
const PART_OF_NOTE = /\b(?:section|paragraph|sentence|line|phrase|intro(?:duction)?|outro|opening|ending|closing|conclusion|title|headline|excerpt|summary|heading|chapter|selection|passage|snippet|part|bullet|caption|quote|link)s?\b/i;
const LONG_REQUEST_CHARS = 1500;
const CLOSING_LINE_CHARS = 300;
const LEAD_PARAGRAPHS = 3;
const LEAD_LINE_CHARS = 200;

/** A pasted article is material, not instructions: read the short framing lines before it and a short closing line only. */
function instructionText(request: string): string {
  if (request.length <= LONG_REQUEST_CHARS) return request;
  const paragraphs = request.split(/\n\s*\n/).map(paragraph => paragraph.trim()).filter(Boolean);
  const lead = [(paragraphs[0] ?? '').slice(0, LONG_REQUEST_CHARS)];
  for (const paragraph of paragraphs.slice(1, LEAD_PARAGRAPHS)) {
    if (paragraph.length > LEAD_LINE_CHARS || /^(?:#|[-*+]\s|\d+[.)]\s|\||>|\*\*)/.test(paragraph)) break;
    lead.push(paragraph);
  }
  const last = paragraphs.length > lead.length ? paragraphs.at(-1) ?? '' : '';
  return [...lead, last.length <= CLOSING_LINE_CHARS ? last : ''].filter(Boolean).join('\n\n');
}

const CLEAR_EVERYTHING = new RegExp(String.raw`\b(?:remove|delete|clear|scrap|wipe|drop|bin|ditch|erase|get rid of)\s+(?:out\s+)?(?:everything|(?:all|every)\s+(?:of\s+)?(?:(?:the|this|that|my|our|its|your)\s+)?(?:(?:existing|current|old)\s+)?(?:sections?|content|contents|text|copy|paragraphs|headings|it|that|this)\b|(?:the|this|that|it)\s+(?:whole|entire)\s+(?:thing|lot|note|script|document)\b|(?:the|this)\s+lot\b)`
  + String.raw`(?!\s+(?:in|from|under|within|of|after|before|between)\s+(?!(?:(?:the|this|that|my|our|your)\s+)?(?:(?:whole|entire|full|current|existing)\s+)?(?:note|script|document|page|file)\b))`, 'i');
const START_OVER = /\b(?:start(?:ing)?|begin(?:ning)?)\s+(?:(?:it|this|that|the\s+(?:note|script|document|whole\s+thing))\s+)?(?:again|over|afresh|anew)\b|\bfrom\s+(?:scratch|a\s+blank\s+(?:page|slate)|the\s+(?:top|beginning))\b/i;
const REWRITE_FROM_SCRATCH = /\b(?:re-?write|redo|redraft|write|start)\s+(?:it|this|the\s+(?:whole\s+)?(?:note|script|document|thing|lot))\s+(?:(?:all\s+)?(?:again|over)\s+)?(?:from\s+scratch|afresh|from\s+the\s+(?:top|beginning))\b/i;
const JUST_REWRITE = /^(?:(?:ok(?:ay)?|right|so|then|please|just|now)[,\s]+)*re-?write\s+(?:it|the\s+lot|the\s+whole\s+thing)(?:\s+(?:again|properly|completely|entirely|please))*\s*[.!]*$/i;

/** "Remove all the sections and start again" replaces the whole note, although it names its sections. */
function startsAgain(request: string): boolean {
  return request.split(/(?<=[.!?])\s+|\n+/).map(sentence => sentence.trim()).some(sentence =>
    CLEAR_EVERYTHING.test(sentence) && START_OVER.test(sentence) || REWRITE_FROM_SCRATCH.test(sentence) || JUST_REWRITE.test(sentence));
}

function replacesWholeText(request: string, editorialType?: string): boolean {
  const sentences = request.split(/(?<=[.!?])\s+|\n+/).map(sentence => sentence.trim()).filter(sentence => sentence && !PART_OF_NOTE.test(sentence));
  return sentences.some(sentence => WHOLE_TEXT_REPLACEMENT.test(sentence) || REPLACE_WITH_DRAFT.test(sentence)
    || CLEAR_NOTE.test(sentence) && REPLACEMENT_INTENT.test(request)
    || (editorialType === 'newsletter' || editorialType === 'blog') && EDITORIAL_UPDATE.test(sentence));
}

const OPINION_REQUEST = /\b(?:whether|what (?:do )?you think|your (?:view|opinion|thoughts?))\b/i;
const OPINION_ASK = /\b(?:what (?:do )?you think|your (?:honest )?(?:view|opinion|thoughts?|take|verdict)|an? (?:honest )?(?:opinion|verdict)|(?:thoughts?|views?|opinions?|verdict) (?:on|about) (?:whether|if|it|this|that)\b|(?:do|would) you (?:think|agree|reckon)|whether you (?:think|agree|reckon)|whether (?:it|this|that)(?:['’]s| is| was| reads| looks)? (?:right|correct|good|better|accurate|ok(?:ay)?|any good)\b|(?:tell|let) me (?:\w+\s+){0,3}(?:whether|if) (?:it|this|that|you)\b)/i;
const EDIT_VERB = /\b(?:replac|rewrit|overwrit|updat|fill|swap|refresh|populat|delet|remov|clear|wip|empt|eras|redraft|rework|redo|restructur|convert|turn|put|paste|insert)/i;
const chatFraming = (message: string): string => message.replace(/^\s*\[Viewing (?:note|document):[^\n]*\]\s*/i, '').replace(/\n*\(Requested action[^)]*\)\s*$/i, '').trim();
/** "Tell me afterwards whether you think it is right" asks for an opinion; it does not make the instruction beside it hypothetical. */
function withoutOpinionRequests(request: string): string {
  return request.split(/(?<=[.!?])\s+|\n+/).filter(sentence => !OPINION_REQUEST.test(sentence) || EDIT_VERB.test(sentence)).join('\n');
}

/** The sentences of an edit request that ask for Athena's view, which the reply owes alongside the queued edits. */
export function requestedOpinion(message: string): string[] {
  return instructionText(chatFraming(message)).split(/(?<=[.!?])\s+|\n+/).map(sentence => sentence.trim()).filter(sentence => OPINION_ASK.test(sentence));
}

export function allowsFullNoteRewrite(message: string, editorialType?: string): boolean {
  const request = withoutOpinionRequests(complaintAsInstruction(instructionText(writingIntentText(chatFraming(message)))));
  if (protectsNoteStructure(request) || draftRequestedInChat(request) || /\b(?:read[- ]only|hypothetically|suppose|what if|whether (?:to|you)|how (?:would|could|do) (?:you|i)|(?:don['’]?t|do not) (?:apply|touch|overwrite))\b|(?:^|[.!?]\s+|\n)(?:(?:so|and|but|ok(?:ay)?|well),?\s+)?(?:should|shall) (?:i|we)\b|\bdo you think (?:i|we) should\b/i.test(request)
    || /\b(?:no|not|never|don['’]?t|without|avoid)\s+(?:\w+\s+){0,5}(?:re-?writ|redraft|rework|recreat|regenerat|redo|restructur|reorgani[sz]|convert|turn|replac|start|begin|sav|edit|chang)/i.test(request)) return false;
  if (requestsWholePieceRewrite(request, editorialType) || replacesWholeText(request, editorialType) || startsAgain(request)) return true;
  return /\b(?:rewrite|redraft|recreate|regenerate|redo|restructure|reorgani[sz]e|replace)\s+(?:(?:the|this|my|our)\s+)?(?:(?:whole|entire|full|complete)\s+)?(?:note|script|document)\b(?!['’]s|\s+(?:sections?|headings?|title|intro(?:duction)?|opening|ending|closing|conclusion|paragraphs?|parts?|chapters?|summary|outro)\b)/i.test(request)
    || /\b(?:turn|convert)\s+(?:(?:the|this|my|our)\s+)?(?:(?:whole|entire|full|complete)\s+)?(?:note|script|document)\s+(?:into|to)\b/i.test(request)
    || /\b(?:whole|entire|full|complete)\s+(?:note|script|document)\s+(?:rewrite|redraft|replacement)\b/i.test(request);
}

const WHOLE_OFFER = /\b(?:entire|whole|all of|full|complete)\b|\breplace (?:the|this|your|my) (?:article|note|newsletter|post|piece|draft|text|content|body)\b/i;
const AUTHORITY_LOOKBACK = 8;
const MATCH_LINE_CHARS = 40;
const REPLACEMENT_COVERAGE = 0.8;
const CHAT_DRAFT_MIN_CHARS = 400;

export type ReplacementSource = 'user-supplied' | 'approved-chat-draft';

const comparableText = (text: string): string => text.split('\n')
  .map(line => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/^\s*#+\s*/, '').replace(/^\s*>\s?/, ''))
  .join('\n').replace(/[*_`]+/g, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').toLowerCase();

/** Most of the replacement's lines appear, word for word, in the source text. */
function reproduces(markdown: string, source: string): boolean {
  const lines = comparableText(markdown).split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(line => line.length > MATCH_LINE_CHARS);
  if (!lines.length) return false;
  const haystack = comparableText(source).replace(/\s+/g, ' ');
  return lines.filter(line => haystack.includes(line)).length / lines.length >= REPLACEMENT_COVERAGE;
}

/** The part of a message the replacement reproduces, from its first to its last reproduced line, without the request around it. */
function reproducedSpan(text: string, markdown: string): string {
  const keyOf = (line: string): string => comparableText(line).replace(/\s+/g, ' ').trim();
  const haystack = comparableText(markdown).replace(/\s+/g, ' ');
  const markdownLines = new Set(markdown.split('\n').map(keyOf).filter(Boolean));
  const reproduced = (line: string): boolean => {
    const key = keyOf(line);
    return key.length > MATCH_LINE_CHARS ? haystack.includes(key) : key !== '' && markdownLines.has(key);
  };
  const lines = text.split('\n');
  const first = lines.findIndex(reproduced);
  if (first < 0) return text;
  let last = lines.length - 1;
  while (last > first && !reproduced(lines[last] ?? '')) last--;
  return lines.slice(first, last + 1).join('\n').trim();
}

/** Where a whole-note replacement's text came from: the user's own pasted text, or the draft last shown in chat. */
export function replacementSourceOf(markdown: string, history: readonly ConversationMessage[], message: string): { source: ReplacementSource; text: string } | undefined {
  const recent = history.slice(-AUTHORITY_LOOKBACK);
  for (const turn of [message, ...recent.filter(item => item.role === 'user').map(item => item.content).reverse()]) {
    if (reproduces(markdown, turn)) return { source: 'user-supplied', text: reproducedSpan(dialogueRequestText(turn), markdown) };
  }
  const draft = [...recent].reverse().find(item => item.role === 'assistant' && item.content.length >= CHAT_DRAFT_MIN_CHARS);
  return draft && reproduces(markdown, draft.content) ? { source: 'approved-chat-draft', text: draft.content } : undefined;
}

const DERIVED_SHARE = 0.4;
const DERIVED_LINE_SHARE = 0.5;
const DERIVED_MIN_TRIGRAMS = 20;

const trigramsOf = (text: string): Set<string> => {
  const words = comparableText(text).split(/[^\p{L}\p{N}%]+/u).filter(Boolean);
  const grams = new Set<string>();
  for (let i = 0; i + 2 < words.length; i++) grams.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  return grams;
};

const sharedShare = (grams: Set<string>, against: Set<string>): number => {
  let shared = 0;
  for (const gram of grams) if (against.has(gram)) shared++;
  return grams.size === 0 ? 0 : shared / grams.size;
};

/** The lines of a message a reworded replacement draws on, from the first to the last, without the request around them. */
function derivedSpan(text: string, markdown: string, markdownGrams: Set<string>): string {
  const keyOf = (line: string): string => comparableText(line).replace(/\s+/g, ' ').trim();
  const markdownLines = new Set(markdown.split('\n').map(keyOf).filter(Boolean));
  const drawnOn = (line: string): boolean => {
    const key = keyOf(line);
    return key !== '' && (markdownLines.has(key) || sharedShare(trigramsOf(line), markdownGrams) >= DERIVED_LINE_SHARE);
  };
  const lines = text.split('\n');
  const first = lines.findIndex(drawnOn);
  if (first < 0) return '';
  let last = lines.length - 1;
  while (last > first && !drawnOn(lines[last] ?? '')) last--;
  return lines.slice(first, last + 1).join('\n').trim();
}

/**
 * The supplied text a whole-note replacement reworded instead of reproducing: the user's pasted text, or the draft last
 * shown in chat, most of whose three-word runs the replacement still contains. Lets the review compare the two.
 */
export function derivedReplacementSourceOf(markdown: string, history: readonly ConversationMessage[], message: string): { source: ReplacementSource; text: string } | undefined {
  const grams = trigramsOf(markdown);
  if (grams.size === 0) return undefined;
  const sourceShare = (text: string): number => {
    const source = trigramsOf(text);
    return source.size < DERIVED_MIN_TRIGRAMS ? 0 : sharedShare(source, grams);
  };
  const recent = history.slice(-AUTHORITY_LOOKBACK);
  for (const turn of [message, ...recent.filter(item => item.role === 'user').map(item => item.content).reverse()]) {
    const span = derivedSpan(dialogueRequestText(turn), markdown, grams);
    if (span && sourceShare(span) >= DERIVED_SHARE) return { source: 'user-supplied', text: span };
  }
  const draft = [...recent].reverse().find(item => item.role === 'assistant' && item.content.length >= CHAT_DRAFT_MIN_CHARS);
  return draft && sourceShare(draft.content) >= DERIVED_SHARE ? { source: 'approved-chat-draft', text: draft.content } : undefined;
}

/**
 * The whole-note instruction a short follow-up stands on: an accepted offer to replace the note,
 * or a complaint or nudge that repeats the user's last whole-note request for this note.
 */
export function fullRewriteAuthority(history: ConversationMessage[], message: string, noteId: string, editorialType?: string): string | undefined {
  const sameNote = (text: string): boolean => text.startsWith('[Viewing note: "') && text.split('\n', 1)[0]?.endsWith(`(id:${noteId})]`) === true;
  if (message.startsWith('[Viewing ') && !sameNote(message) || acceptsChatOffer(history, message)) return undefined;
  const offer = acceptedNoteOffer(history, message);
  if (offer) return WHOLE_OFFER.test(offer) ? `${offer}\n${dialogueRequestText(message)}` : undefined;
  const previous = history.at(-1);
  // "You didn't fix the title" complains about one part; it does not repeat a whole-note request.
  const complaints = dialogueRequestText(message).split(/(?<=[.!?])\s+|\n+/).filter(sentence => isEditComplaint(sentence));
  const wholeComplaint = complaints.length > 0 && !complaints.every(sentence => PART_OF_NOTE.test(sentence));
  const followUp = wholeComplaint || (acceptsOffer(message) || isRetryNudge(message)) && previous?.role === 'assistant'
    && (!!previous.incompleteDraft || offeredDestination(previous.content) === 'note');
  if (!followUp) return undefined;
  for (const turn of history.slice(-AUTHORITY_LOOKBACK).reverse()) {
    if (turn.role !== 'user') continue;
    if (!sameNote(turn.content)) return undefined;
    if (isEditComplaint(turn.content) && !allowsFullNoteRewrite(turn.content, editorialType) || acceptsOffer(turn.content) || isRetryNudge(turn.content)) continue;
    return allowsFullNoteRewrite(turn.content, editorialType) ? dialogueRequestText(turn.content) : undefined;
  }
  return undefined;
}

export function allowsScriptSectionDeletion(message: string): boolean {
  const request = message.replace(/^\s*\[Viewing (?:note|document):[^\n]*\]\s*/i, '');
  if (protectsNoteStructure(request) || /\b(?:not|never|don['’]t|without|avoid)\s+(?:\w+\s+){0,3}(?:remov|delet|drop|cut)/i.test(request)) return false;
  const [, target] = /\b(?:remove|delete|drop|cut)\s+([^.!?\n]{0,60}?)\b(?:sections?|chapters?|parts?)\b(?!['’]s|\s+(?:heading|title|intro|opening|ending|paragraph|text|line|reference)\b)/i.exec(request) ?? [];
  return (target !== undefined && !/\b(?:from|in|within|of|words?|sentences?|paragraphs?|lines?|references?)\b/i.test(target))
    || /\b(?:section|chapter|part)(?:\s+\d+)?\s+(?:(?:should|must|can)\s+be\s+)?(?:removed|deleted|dropped|cut)\b/i.test(request);
}

export function isNoteEditRepairRequest(message: string, recentText: string): boolean {
  return /\b(?:do|fix|correct|repair)\s+(?:it|this|that)\s+(?:properly|correctly)|\b(?:restore|preserve|keep)\s+(?:the\s+)?(?:original|existing|previous)\s+(?:formatting|format|title)\b/i.test(message)
    && /\b(?:note|formatting|rewrite|preview|title|Apply)\b/i.test(recentText);
}

/** Validates the model's proposed edits; returns cleaned edits plus any problems to report back. */
export function validateNoteEdits(raw: unknown): { edits: NoteEditProposal[]; problems: string[] } {
  const list = Array.isArray(raw) ? raw : [];
  const edits: NoteEditProposal[] = [];
  const problems: string[] = [];
  list.forEach((item, i) => {
    const e = (item ?? {}) as Record<string, unknown>;
    const action = ACTIONS.find((a) => a === e['action']);
    const str = (k: string): string | undefined => (typeof e[k] === 'string' && e[k].trim() !== '' ? e[k] : undefined);
    const heading = str('heading');
    const find = str('find');
    const markdown = str('markdown');
    const sectionId = str('sectionId');
    const summary = (str('summary') ?? action ?? 'Edit').slice(0, SUMMARY_CHARS);
    if (action === undefined) { problems.push(`edit ${String(i + 1)}: unknown action`); return; }
    const sectionActions = new Set<NoteEditAction>(['add_to_section', 'replace_section', 'delete_section', 'replace_text']);
    if (sectionId !== undefined && !sectionActions.has(action)) {
      problems.push(`edit ${String(i + 1)}: sectionId is supported only for section-targeted text edits`); return;
    }
    if ((action === 'add_to_section' || action === 'replace_section' || action === 'delete_section') && heading === undefined && sectionId === undefined) {
      problems.push(`edit ${String(i + 1)}: "${action}" needs the exact heading text`); return;
    }
    if (action === 'replace_text' && (find === undefined || markdown === undefined)) {
      problems.push(`edit ${String(i + 1)}: replace_text needs "find" (exact existing text) and "markdown" (replacement). To add new content instead, use action "append" (end of note) or "add_to_section" with just "markdown"`); return;
    }
    if (action === 'format_blocks') {
      const items: unknown[] = Array.isArray(e['layout']) ? e['layout'] : [];
      const layout = items.flatMap((raw: unknown) => {
        const op = (raw ?? {}) as Record<string, unknown>;
        const style = NOTE_FORMAT_STYLES.find(candidate => candidate === op['as']);
        const n = typeof op['n'] === 'number' && Number.isSafeInteger(op['n']) ? op['n'] : -1;
        const to = op['to'] ?? n;
        if (typeof to !== 'number' || !Number.isSafeInteger(to)) return [];
        return style && n >= 0 && to >= n && to - n < FORMAT_RANGE_LIMIT
          ? [{ n, to, as: style, ...(op['stripMarker'] === true && { stripMarker: true }) }] : [];
      });
      if (layout.length === 0 || layout.length !== items.length || layout.length > FORMAT_OPERATION_LIMIT) {
        problems.push(`edit ${String(i + 1)}: format_blocks needs 1-${String(FORMAT_OPERATION_LIMIT)} "layout" items like {"n": 12, "as": "h2"} using block numbers from read_note_layout (as: ${NOTE_FORMAT_STYLES.join(', ')}; "to" optional inclusive end of a range of at most ${String(FORMAT_RANGE_LIMIT)} blocks)`);
        return;
      }
      edits.push({ action, summary, layout });
      return;
    }
    if (action === 'replace_every') {
      const replacement = typeof e['markdown'] === 'string' ? e['markdown'] : undefined;
      if (find === undefined || replacement === undefined || find === replacement) {
        problems.push(`edit ${String(i + 1)}: replace_every needs "find" (the exact text to change everywhere) and "markdown" (the plain replacement text, different from find)`); return;
      }
      if (/[\r\n]/.test(find) || /[\r\n]/.test(replacement)) {
        problems.push(`edit ${String(i + 1)}: replace_every works on text within a single paragraph; "find" and "markdown" cannot contain line breaks`); return;
      }
      edits.push({ action, summary, find, markdown: replacement, ...(e['wholeWord'] === true && { wholeWord: true }) });
      return;
    }
    if (action === 'move_section') {
      const n = typeof e['n'] === 'number' && Number.isInteger(e['n']) ? e['n'] : -1;
      const before = typeof e['before'] === 'number' && Number.isInteger(e['before']) ? e['before'] : undefined;
      if (n < 0 || (e['before'] !== undefined && e['before'] !== null && before === undefined)) {
        problems.push(`edit ${String(i + 1)}: move_section needs "n" (heading block number from read_note_layout) and optionally "before" (the heading block number to place it in front of; omit to move it to the end of the note)`);
        return;
      }
      edits.push({ action, summary, move: { n, ...(before !== undefined && { before }) } });
      return;
    }
    if (action !== 'delete_section' && action !== 'replace_text' && markdown === undefined) {
      problems.push(`edit ${String(i + 1)}: "${action}" needs "markdown" content`); return;
    }
    edits.push({
      action,
      summary,
      ...(heading !== undefined && { heading: heading.trim() }),
      ...(sectionId !== undefined && { sectionId: sectionId.trim() }),
      ...(find !== undefined && { find }),
      ...(markdown !== undefined && { markdown }),
    });
  });
  return { edits, problems };
}

// ── Checking proposals against the note as saved ─────────────────────────────
// Mirrors the matching in the web app's noteEditApplier, so anything that
// passes here can be applied when the user clicks Apply.

interface NoteBlock { id?: string; type?: string; props?: { level?: number; scriptSection?: boolean }; content?: unknown; children?: NoteBlock[] }

function norm(s: string): string {
  return s.toLowerCase().replace(/^#+\s*/, '').replace(/[“”"'’:.\-–—*_`]/g, '').replace(/\s+/g, ' ').trim();
}

function flattenBlocks(blocks: NoteBlock[]): NoteBlock[] {
  return blocks.flatMap((b) => [b, ...flattenBlocks(Array.isArray(b.children) ? b.children : [])]);
}

/** Text of every table cell: tables hold their text outside `content` arrays, so find/replace must look here too. */
function tableCellTexts(blocks: NoteBlock[]): string[] {
  return flattenBlocks(blocks).flatMap((b) => {
    const content = b.content as { type?: string; rows?: Array<{ cells?: unknown[] }> } | undefined;
    if (!content || Array.isArray(content) || content.type !== 'tableContent' || !Array.isArray(content.rows)) return [];
    return content.rows.flatMap((row) => (row.cells ?? []).map((cell) =>
      blockText({ content: Array.isArray(cell) ? cell : (cell as { content?: unknown }).content })));
  });
}

/** Every text unit a find/replace edit can match: block text first (indices match flattenBlocks), then table cells. */
function searchableTexts(blocks: NoteBlock[]): string[] {
  return [...flattenBlocks(blocks).map(block => blockText(block)), ...tableCellTexts(blocks)];
}

/** Each table row as indices of its cells in searchableTexts, so edits across adjacent cells can be checked in order. */
function tableRowIndices(blocks: NoteBlock[]): number[][] {
  const flat = flattenBlocks(blocks);
  let next = flat.length;
  return flat.flatMap((b) => {
    const content = b.content as { type?: string; rows?: Array<{ cells?: unknown[] }> } | undefined;
    if (!content || Array.isArray(content) || content.type !== 'tableContent' || !Array.isArray(content.rows)) return [];
    return content.rows.map(row => (row.cells ?? []).map(() => next++));
  });
}

/**
 * The text units (and table rows, numbered from `start`) that queued markdown adds, read as the editor will read them
 * once the shared applier has parsed it: list markers and ** emphasis are structure and styling, not matchable text.
 */
function parsedAddition(markdown: string, start: number): { texts: string[]; rows: number[][] } {
  const editor = new JsonNoteEditor([]);
  applyNoteEdits(editor, [{ action: 'append', markdown, summary: '' }]);
  const blocks = editor.document as NoteBlock[];
  return { texts: searchableTexts(blocks), rows: tableRowIndices(blocks).map(row => row.map(index => index + start)) };
}

/** Saved blocks as the live editor loads them: plain-string content and untyped text runs become text items. */
function editorBlocks(blocks: unknown[]): unknown[] {
  const items = (content: unknown): unknown => typeof content === 'string'
    ? content === '' ? [] : [{ type: 'text', text: content, styles: {} }]
    : Array.isArray(content) ? content.map((item: unknown) => !item || typeof item !== 'object' ? item
      : !('type' in item) && 'text' in item && typeof item.text === 'string' ? { type: 'text', styles: {}, ...item }
      : 'type' in item && item.type === 'link' && 'content' in item ? { ...item, content: items(item.content) } : item) : content;
  return blocks.map(block => {
    if (!block || typeof block !== 'object') return block;
    const record = block as Record<string, unknown>;
    return { ...record, ...('content' in record && { content: items(record['content']) }),
      ...(Array.isArray(record['children']) && { children: editorBlocks(record['children'] as unknown[]) }) };
  });
}

/** The note after a full rewrite as the shared applier leaves it (its title kept), or null when the applier refuses it. */
function rewrittenNote(blocks: NoteBlock[], markdown: string): NoteBlock[] | null {
  try {
    const editor = new JsonNoteEditor(blocks);
    return applyNoteEdits(editor, [{ action: 'replace_all', markdown, summary: '' }]).applied === 1 ? editor.document as NoteBlock[] : null;
  } catch { return null; }
}

/** A table as markdown rows; its cells sit outside `content` arrays, so a plain text projection would show nothing. */
function tableMarkdown(block: NoteBlock): string {
  const content = block.content as { type?: string; headerRows?: number; rows?: Array<{ cells?: unknown[] }> } | undefined;
  if (!content || Array.isArray(content) || content.type !== 'tableContent' || !Array.isArray(content.rows)) return '';
  const rows = content.rows.map(row => (row.cells ?? []).map(cell =>
    blockText({ content: Array.isArray(cell) ? cell : (cell as { content?: unknown }).content }).replace(/\s*\n\s*/g, ' ')));
  const width = Math.max(0, ...rows.map(cells => cells.length));
  if (width === 0) return '';
  const row = (cells: string[]): string => `| ${[...cells, ...Array<string>(width - cells.length).fill('')].join(' | ')} |`;
  const header = Math.min(content.headerRows ?? 0, rows.length);
  return [...rows.slice(0, header).map(row), ...header > 0 ? [row(Array<string>(width).fill('---'))] : [], ...rows.slice(header).map(row)].join('\n');
}

const FORMATTABLE_TYPES = new Set(['paragraph', 'heading', 'bulletListItem', 'numberedListItem', 'checkListItem', 'quote']);
const LAYOUT_CODES: Record<string, string> = { paragraph: 'p', bulletListItem: 'ul', numberedListItem: 'ol', checkListItem: 'chk', quote: 'q' };
const STYLE_OF_TYPE = (block: NoteBlock): NoteFormatStyle | null => {
  switch (block.type) {
    case 'paragraph': return 'paragraph';
    case 'heading': return block.props?.level === 1 ? 'h1' : block.props?.level === HEADING_LEVELS.subheading ? 'h3' : 'h2';
    case 'bulletListItem': return 'bullet';
    case 'numberedListItem': return 'numbered';
    case 'checkListItem': return 'checklist';
    case 'quote': return 'quote';
    default: return null;
  }
};

/** A bounded page of the note's blocks with stable numbers, for formatting-only edits. */
export function noteLayoutPage(blocks: NoteBlock[], offset: number, limit: number, headingsOnly = false): {
  total: number; blocks: string[]; nextOffset: number | null;
} {
  const flat = flattenBlocks(blocks);
  const rows: string[] = [];
  let next: number | null = null;
  for (let n = Math.max(0, offset); n < flat.length; n++) {
    const block = flat[n]!;
    const text = blockText(block).trim();
    if (!text || (headingsOnly && block.type !== 'heading')) continue;
    if (rows.length >= limit) { next = n; break; }
    const type = block.type === 'heading' ? `h${String(block.props?.level ?? 1)}` : LAYOUT_CODES[block.type ?? ''] ?? block.type ?? '?';
    rows.push(`${String(n)}|${type}|${String(text.length)}|${text.replace(/\s+/g, ' ').slice(0, LAYOUT_PREVIEW_CHARS)}`);
  }
  return { total: flat.length, blocks: rows, nextOffset: next };
}

/** Resolves block numbers to block ids. Formatting never changes wording, so these edits need no content review. */
export function resolveFormatEdits(edits: NoteEditProposal[], blocks: NoteBlock[]): { edits: NoteEditProposal[]; problems: string[] } {
  const flat = flattenBlocks(blocks);
  const title = blocks.find(block => block.type === 'heading' && blockText(block).trim());
  const problems: string[] = [];
  const resolved = edits.map((edit, index) => {
    if (edit.action !== 'format_blocks') return edit;
    const formats = new Map<string, NoteBlockFormat>();
    for (const op of edit.layout ?? []) {
      for (let n = op.n; n <= (op.to ?? op.n); n++) {
        const block = flat[n];
        if (!block) { problems.push(`edit ${String(index + 1)}: there is no block number ${String(n)}`); break; }
        if (!blockText(block).trim()) continue;
        if (block === title || !block.id || !FORMATTABLE_TYPES.has(block.type ?? '') || block.props?.scriptSection) continue;
        if (STYLE_OF_TYPE(block) === op.as && !op.stripMarker) continue;
        formats.set(block.id, { blockId: block.id, style: op.as, ...(op.stripMarker && { stripMarker: true }) });
      }
    }
    const result = { ...edit, formats: [...formats.values()] };
    delete result.layout;
    return result;
  });
  if (problems.length === 0 && resolved.every(edit => edit.action === 'format_blocks' && edit.formats?.length === 0)) {
    problems.push('every block in that layout already has the requested style, so there is nothing to change');
  }
  return { edits: resolved.filter(edit => edit.action !== 'format_blocks' || (edit.formats?.length ?? 0) > 0), problems };
}

/**
 * Resolves heading block numbers to block ids for move_section. Reordering never changes wording,
 * so these edits need no content review. Numbers refer to the saved note, ids are what the editor uses.
 */
export function resolveMoveEdits(edits: NoteEditProposal[], blocks: NoteBlock[]): { edits: NoteEditProposal[]; problems: string[] } {
  const flat = flattenBlocks(blocks);
  const title = blocks.find(block => block.type === 'heading' && blockText(block).trim());
  const problems: string[] = [];
  const topHeading = (n: number, index: number, what: string): NoteBlock | undefined => {
    const block = flat[n];
    if (!block) { problems.push(`edit ${String(index + 1)}: there is no block number ${String(n)}`); return undefined; }
    if (block.type !== 'heading' || !block.id || !blocks.includes(block) || block.props?.scriptSection) {
      problems.push(`edit ${String(index + 1)}: block ${String(n)} is not a top-level heading, so it cannot be ${what}. Use heading numbers from read_note_layout with headingsOnly`);
      return undefined;
    }
    return block;
  };
  const resolved = edits.map((edit, index) => {
    if (edit.action !== 'move_section' || !edit.move) return edit;
    const head = topHeading(edit.move.n, index, 'moved');
    const target = edit.move.before === undefined ? undefined : topHeading(edit.move.before, index, 'a destination');
    if (!head || (edit.move.before !== undefined && !target)) return edit;
    if (head === title) { problems.push(`edit ${String(index + 1)}: the note title cannot be moved`); return edit; }
    if (target === title) { problems.push(`edit ${String(index + 1)}: nothing can be placed before the note title`); return edit; }
    const start = blocks.indexOf(head);
    const level = head.props?.level ?? 1;
    let end = start + 1;
    while (end < blocks.length && !(blocks[end]!.type === 'heading' && (blocks[end]!.props?.level ?? 1) <= level)) end++;
    const targetAt = target ? blocks.indexOf(target) : -1;
    if (targetAt >= start && targetAt < end) { problems.push(`edit ${String(index + 1)}: a section cannot be moved into itself`); return edit; }
    const result = { ...edit, moves: [{ blockId: head.id ?? '', ...(target?.id && { beforeId: target.id }) }] };
    delete result.move;
    return result;
  });
  return { edits: resolved, problems };
}

/** The note's top-level headings, as the applier sees them. */
export function noteHeadings(blocks: NoteBlock[]): string[] {
  return blocks.filter((b) => b.type === 'heading').map(block =>
    `${blockText(block)}${block.props?.scriptSection && block.id ? ` [sectionId: ${block.id}]` : ''}`)
    .filter((t) => t.trim() !== '');
}

const RECEIPT_CHANGES_SHOWN = 3;

/** What the user reads after an edit turn: Athena's own descriptions of the changes, never the replacement text or tool terms. */
export function noteEditReceiptText(edits: readonly Pick<NoteEditProposal, 'summary' | 'delivery'>[]): string {
  const changes = [...new Set(edits.map(edit => edit.summary.trim().replace(/[.!?…]+$/, '')).filter(Boolean))];
  const more = changes.length - RECEIPT_CHANGES_SHOWN;
  const listed = [...changes.slice(0, RECEIPT_CHANGES_SHOWN), ...(more > 0 ? [`and ${String(more)} more ${more === 1 ? 'change' : 'changes'}`] : [])].join('; ');
  if (edits.some(edit => edit.delivery === 'preview')) return `Preview ready${listed ? `: ${listed}` : ''}. Nothing has been saved.`;
  return `Updating the note${listed ? `: ${listed}` : ''}.`;
}

/** Link labels the page context adds for reading ("[Linked company: Acme (company id …)]") are not note text. */
export function withoutLinkLabels(text: string): string {
  return text.replace(/\[Linked (\w+): (.+?) \(\1 id [^)\s]+\)\]/g, (_label, _kind: string, title: string) => title);
}

/** Keep both grouped and flat Script bodies in scope until the next card. */
function targetedBlocks(blocks: NoteBlock[], edits: NoteEditProposal[], originalIds?: ReadonlySet<string>): NoteBlock[] {
  if (!edits.length || edits.some(edit => !edit.sectionId)) return blocks;
  const ids = new Set(edits.map(edit => edit.sectionId));
  let selected = false;
  return blocks.filter(block => {
    if (block.type === 'heading' && block.props?.scriptSection) {
      selected = ids.has(block.id) || (originalIds !== undefined && !!block.id && !originalIds.has(block.id));
    }
    return selected;
  });
}

export function noteEditRepairContext(blocks: NoteBlock[], edits: NoteEditProposal[]): { paragraphs: string[]; partial: boolean } {
  const texts = searchableTexts(targetedBlocks(blocks, edits)).filter(text => text.trim());
  if (texts.reduce((sum, text) => sum + text.length, 0) <= REPAIR_CONTEXT_CHARS) return { paragraphs: texts, partial: false };
  const terms = edits.flatMap(edit => (edit.find ?? edit.heading ?? '').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
  const ranked = texts.map((text, index) => ({ index, score: terms.reduce((sum, term) => sum + Number(text.toLowerCase().includes(term)), 0) }))
    .filter(row => row.score > 0).sort((a, b) => b.score - a.score || a.index - b.index).slice(0, REPAIR_MATCH_LIMIT);
  const indices = new Set<number>();
  for (const row of ranked) for (let index = Math.max(0, row.index - REPAIR_PRECEDING_PARAGRAPHS);
    index <= Math.min(texts.length - 1, row.index + REPAIR_FOLLOWING_PARAGRAPHS); index++) indices.add(index);
  const selected = indices.size ? [...indices].sort((a, b) => a - b).map(index => texts[index]!) : texts;
  const paragraphs: string[] = [];
  let chars = 0;
  for (const text of selected) {
    if (chars + text.length > REPAIR_CONTEXT_CHARS) break;
    paragraphs.push(text);
    chars += text.length;
  }
  return { paragraphs, partial: paragraphs.length !== texts.length };
}

export function scriptSectionReviewContext(blocks: NoteBlock[]): {
  headings: string[];
  sections: Array<{ heading: string; content: string }>;
  partial: boolean;
} {
  const headings: string[] = [];
  const sections: Array<{ heading: string; content: string }> = [];
  let current: { heading: string; content: string } | undefined;
  let remaining = REPAIR_CONTEXT_CHARS;
  let partial = false;
  for (const block of flattenBlocks(blocks)) {
    if (block.type === 'heading' && block.props?.scriptSection) {
      const heading = blockText(block).trim();
      headings.push(heading);
      current = { heading, content: '' };
      if (!partial) sections.push(current);
      continue;
    }
    if (!current || partial) continue;
    const text = blockText(block);
    if (!text.trim()) continue;
    const line = current.content ? `\n${text}` : text;
    partial = line.length > remaining;
    const included = line.slice(0, remaining);
    current.content += included;
    remaining -= included.length;
  }
  return { headings, sections, partial };
}

/**
 * Problems with proposed edits against the note's current blocks: section
 * headings that aren't in the note, and "find" text that isn't in it.
 */
/** Headings written in a block of markdown ("## Title" lines), in order. */
function markdownHeadings(markdown: string | undefined): string[] {
  return (markdown ?? '').split('\n').map((l) => /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(l)?.[1]).filter((h): h is string => h !== undefined).map((h) => norm(h));
}

/**
 * The heading that body edits must not change: a note's first heading is its title. In a script with section cards
 * only a standalone Script title counts, so its first section can be edited like the rest.
 */
function titleHeading(blocks: NoteBlock[], script: boolean): NoteBlock | undefined {
  if (script && blocks.some(block => block.props?.scriptSection)) return splitScriptTitle(blocks as ScriptSectionBlock[]).title[0];
  return blocks.find(block => block.type === 'heading' && blockText(block).trim());
}

/** The title line the editor keeps above a Script's cards or a whole-note replacement, written as projected markdown writes it. */
export function noteTitleLine(blocks: NoteBlock[], script: boolean): string | undefined {
  const title = titleHeading(blocks, script);
  return title ? `${'#'.repeat(title.props?.level ?? HEADING_LEVELS.default)} ${blockText(title)}` : undefined;
}


/** Typographic variants and spacing differences that make a quoted passage miss the note even though the words are the same. */
function looseChars(text: string): { loose: string; at: number[] } {
  let loose = '';
  const at: number[] = [];
  let space = false;
  [...text].forEach((char, index) => {
    const c = char.replace(/[\u2018\u2019\u201B]/, "'").replace(/[\u201C\u201D]/, '"').replace(/[\u2010-\u2015\u2212]/, '-');
    if (/\s/.test(c)) { space = loose !== ''; return; }
    if (space) { loose += ' '; at.push(index); space = false; }
    loose += c.toLowerCase();
    at.push(index);
  });
  return { loose, at };
}

const SNAP_FIND_MIN_CHARS = 8;
const SHORT_WORD_CHARS = 2;
const HEADING_MATCH_MIN_SCORE = 0.5;

/** The one passage in the note that matches `find` once spacing, quote style, dash style and case are ignored. */
function snapFind(texts: string[], find: string): string | undefined {
  const wanted = looseChars(find).loose.trim();
  if (wanted.length < SNAP_FIND_MIN_CHARS) return undefined;
  const hits: string[] = [];
  for (const text of texts) {
    const { loose, at } = looseChars(text);
    let from = loose.indexOf(wanted);
    while (from !== -1) {
      const start = at[from] ?? 0;
      const end = (at[from + wanted.length - 1] ?? text.length - 1) + 1;
      hits.push(text.slice(start, end));
      from = loose.indexOf(wanted, from + 1);
    }
  }
  return hits.length === 1 ? hits[0] : undefined;
}

const words = (value: string): Set<string> => new Set(norm(value).split(/[^\p{L}\p{N}]+/u).filter(word => word.length > SHORT_WORD_CHARS));

/** The one note heading that shares most of its words with the requested one; none when it is unclear which was meant. */
function closestHeading(blocks: NoteBlock[], wanted: string): string | undefined {
  const target = words(wanted);
  if (!target.size) return undefined;
  const scored = blocks.filter(block => block.type === 'heading').map(block => {
    const text = blockText(block);
    const shared = [...words(text)].filter(word => target.has(word)).length;
    return { text, score: shared / Math.max(target.size, words(text).size || 1) };
  }).filter(item => item.score >= HEADING_MATCH_MIN_SCORE).sort((a, b) => b.score - a.score);
  return scored.length && (scored.length === 1 || scored[0]!.score > scored[1]!.score) ? scored[0]!.text : undefined;
}

/**
 * Problems with proposed edits against the note's current blocks: section headings that aren't in
 * the note, and "find" text that isn't in it. Edits apply in order, so each is checked against the
 * note as the EARLIER edits will have left it — a section renamed or added by edit 1 can be the
 * target of edit 2, and one removed by edit 1 can't.
 */
export function checkEditsAgainstNote(edits: NoteEditProposal[], blocks: NoteBlock[], alreadyProposed = 0, script = false): string[] {
  if (edits.some(edit => edit.sectionId !== undefined && !edit.action.startsWith('set_script_'))) {
    if (!script) return ['Stable section IDs are supported only for Script sections.'];
    return projectScriptEdits(edits, blocks).failed;
  }
  let headings = blocks.filter(block => block.type === 'heading').map(block => norm(blockText(block))).filter(Boolean);
  let texts = searchableTexts(blocks);
  let rows = tableRowIndices(blocks);
  const problems: string[] = [];
  const title = titleHeading(blocks, script);
  let titleIndex = title === undefined ? -1 : flattenBlocks(blocks).indexOf(title);
  // `alreadyProposed` edits (earlier calls this turn) shape the headings but aren't reported on again; numbering restarts after them.
  const label = (i: number): string => String(i - alreadyProposed + 1);
  const hasHeading = (target: string): boolean => headings.some((h) => h === target || h.includes(target) || (target.includes(h) && h !== ''));
  edits.forEach((e, i) => {
    if (e.action === 'format_blocks' || e.action === 'move_section') return;
    if (e.action === 'replace_every') {
      let found = 0;
      texts = texts.map((text, index) => {
        if (index === titleIndex) return text;
        const result = replaceMatches(text, e.find ?? '', e.markdown ?? '', e.wholeWord === true);
        found += result.count;
        return result.text;
      });
      if (found === 0 && i >= alreadyProposed) problems.push(`edit ${label(i)}: "${e.find ?? ''}" does not appear in the note${e.wholeWord ? ' as a whole word' : ''} (matching is exact and case-sensitive)`);
      return;
    }
    if (e.action === 'set_script_visuals') {
      const section = blocks.find(block => block.id === e.sectionId && block.props?.scriptSection);
      if (!script || !section || !e.visuals) {
        problems.push(`edit ${label(i)}: the visual source section is unavailable`);
      } else {
        try { parseScriptVisuals(e.visuals, visualSourceCurrent(e.visuals.source, section) ? section : undefined); }
        catch (error) { problems.push(error instanceof Error ? error.message : 'Invalid visuals'); }
      }
      return;
    }
    if (e.action === 'set_script_demo') {
      const section = blocks.find(block => block.id === e.sectionId && block.props?.scriptSection);
      if (!script || !section || !e.demo) problems.push(`edit ${label(i)}: the demo source section is unavailable`);
      else {
        try { parseScriptDemo(e.demo, section); }
        catch (error) { problems.push(error instanceof Error ? error.message : 'Invalid demo cues'); }
      }
      return;
    }
    const markdown = script && e.markdown !== undefined
      ? scriptAnnotationRuns(e.markdown).map(run => run.cue ? `[${run.cue}]` : run.text).join('') : e.markdown;
    const n = label(i);
    const reported = i >= alreadyProposed;
    const wanted = e.heading !== undefined ? norm(e.heading) : '';
    if (reported && title !== undefined
      && (e.action === 'replace_text' && e.find !== undefined && blockText(title).includes(e.find)
        || ['replace_section', 'delete_section'].includes(e.action) && wanted === norm(blockText(title)))) {
      problems.push(`edit ${n}: body edits must preserve the title heading; edit the note title directly to rename it`);
    }
    if (reported && e.action === 'replace_text' && /[\r\n]/.test(e.markdown ?? '')) {
      problems.push(`edit ${n}: replace_text must contain plain replacement text within the existing paragraph, not multiple paragraphs. To add new paragraphs, lists or sections use add_to_section (with the exact heading) or append instead`);
    }
    const isLabel = e.action === 'add_to_section' && texts.some(t => t.length <= SECTION_LABEL_CHARS && norm(t) === wanted);
    if (reported && wanted !== '' && ['add_to_section', 'replace_section', 'delete_section'].includes(e.action) && !hasHeading(wanted) && !isLabel) {
      const near = closestHeading(blocks, wanted);
      if (near) { e.heading = near; headings = headings.includes(norm(near)) ? headings : [...headings, norm(near)]; }
    }
    if (reported && wanted !== '' && (e.action === 'add_to_section' || e.action === 'replace_section' || e.action === 'delete_section') && !hasHeading(wanted) && !isLabel) {
      problems.push(`edit ${n}: there is no heading "${e.heading ?? ''}" in the note${i > 0 ? ' (as it will be after the edits before this one)' : ''}`);
    }
    if (e.action === 'replace_text' && e.find !== undefined) {
      if (!texts.some(t => t.includes(e.find ?? ''))) e.find = snapFind(texts, e.find) ?? e.find;
      const find = e.find;
      const matches = texts.filter(t => t.includes(find));
      const span = matches.length === 0 ? tableRowSpan(rows.map(row => row.map(index => texts[index] ?? '')), find, markdown ?? '') : null;
      if (span) {
        rows[span.row]?.forEach((index, c) => {
          const part = c - span.cell;
          const from = span.find[part];
          const to = span.replace[part];
          const text = texts[index];
          if (from === undefined || to === undefined || text === undefined) return;
          const at = tableRowSpanOffset(text, from, part);
          texts[index] = text.slice(0, at) + to + text.slice(at + from.length);
        });
      } else if (matches.length !== 1 || matches[0]?.indexOf(find) !== matches[0]?.lastIndexOf(find)) {
        if (reported) problems.push(`edit ${n}: "find" must match exactly once in a single paragraph, list item or table cell; table cells are matched one at a time, so never include the | separators. Copy a unique passage from the note`);
      } else {
        texts = texts.map(text => text.includes(find) ? text.replace(find, () => markdown ?? '') : text);
      }
    }
    // Carry this edit's effect on the headings forward.
    const written = markdownHeadings(e.markdown);
    if (e.action === 'replace_all') {
      headings = written;
      // Queued text is matched as the editor will hold it once parsed; script annotations keep the line view.
      const rewritten = script ? null : rewrittenNote(blocks, markdown ?? '');
      if (rewritten) {
        texts = searchableTexts(rewritten);
        rows = tableRowIndices(rewritten);
        const kept = titleHeading(rewritten, false);
        titleIndex = kept === undefined ? -1 : flattenBlocks(rewritten).indexOf(kept);
      } else {
        texts = (markdown ?? '').split('\n').filter((l) => l.trim() !== '');
        rows = [];
      }
    } else if (e.action === 'replace_section' && wanted !== '') {
      const at = headings.findIndex((h) => h === wanted || h.includes(wanted) || (wanted.includes(h) && h !== ''));
      // A replacement that brings its own heading replaces the heading too; otherwise the heading stays.
      if (at >= 0 && written.length > 0 && !written.includes(wanted)) headings.splice(at, 1, ...written);
      else if (written.length > 0) headings.push(...written.filter((h) => !headings.includes(h)));
    } else if (e.action === 'delete_section' && wanted !== '') {
      headings = headings.filter((h) => !(h === wanted || h.includes(wanted)));
    } else if (written.length > 0) {
      headings.push(...written);
    }
    if (e.action !== 'replace_all' && e.action !== 'replace_text' && markdown !== undefined) {
      const added = script ? null : parsedAddition(markdown, texts.length);
      texts = [...texts, ...(added?.texts ?? markdown.split('\n').filter((l) => l.trim() !== ''))];
      if (added) rows = [...rows, ...added.rows];
    }
  });
  return problems;
}

/**
 * Edits the shared applier would skip, run on a copy of the saved note and numbered like checkEditsAgainstNote. The
 * checks above approximate the editor; this catches what they miss, so a batch that would only half-apply is not queued.
 */
export function editorRejections(edits: NoteEditProposal[], blocks: NoteBlock[], alreadyProposed = 0): string[] {
  let outcomes: ReturnType<typeof applyNoteEdits>['outcomes'];
  try { outcomes = applyNoteEdits(new JsonNoteEditor(editorBlocks(blocks)), edits).outcomes; }
  catch { return []; }
  return outcomes.flatMap((outcome, i) => i >= alreadyProposed && outcome.outcome === 'skipped' && edits[i]?.action !== 'replace_every'
    ? [`edit ${String(i - alreadyProposed + 1)}: ${outcome.reason ?? outcome.summary}`] : []);
}

const BLOCK_PREFIX = /^(?:#{1,6}\s+|>\s*|\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/;
const FOLD_TARGETS: ReadonlySet<NoteEditAction> = new Set(['append', 'prepend', 'add_to_section', 'replace_section', 'replace_all']);
const FOLD_BARRIERS: ReadonlySet<NoteEditAction> = new Set(['replace_all', 'replace_section', 'delete_section', 'replace_every']);

/**
 * Corrections a batch makes to text queued earlier in the same turn, made in the queued markdown itself. A "find"
 * copied from queued markdown ("- result was **15%**") can never match the editor's parsed text ("result was 15%"),
 * so the queued addition is corrected instead. A correction to a queued single-line replacement ("Pending result" →
 * "43% reduction", then "43% reduction" → "43%") becomes one replacement. Folds only an unambiguous single-line
 * passage: once in one queued edit, nowhere in the saved note or any other edit, and with no structural change.
 * Null when nothing folds.
 */
export function foldQueuedCorrections(prior: NoteEditProposal[], edits: NoteEditProposal[], blocks: NoteBlock[]):
  { prior: NoteEditProposal[]; edits: NoteEditProposal[]; folded: number } | null {
  const all = [...prior, ...edits].map(edit => ({ ...edit }));
  const dropped = new Set<number>();
  const saved = searchableTexts(blocks);
  const savedTitle = titleHeading(blocks, false);
  const titleText = savedTitle === undefined ? '' : blockText(savedTitle);
  const parsed = (markdown: string): string[] => {
    try { return parsedAddition(markdown, 0).texts; } catch { return []; }
  };
  // An emphasis or code marker left open would restyle the rest of the queued line once parsed.
  const unbalanced = (text: string): boolean => {
    const body = text.replace(BLOCK_PREFIX, '');
    return ['**', '__', '~~', '`'].some(mark => (body.split(mark).length - 1) % 2 === 1)
      || (body.replace(/\*\*/g, '').split('*').length - 1) % 2 === 1;
  };
  const prefixKey = (prefix: string): string => prefix.replace(/\d+/g, '1').replace(/\s+/g, ' ').trim();
  const chainable = (edit: NoteEditProposal): boolean => edit.action === 'replace_text' && edit.sectionId === undefined
    && !!edit.find?.trim() && !/[\r\n]/.test(edit.find) && edit.markdown !== undefined && !/[\r\n]/.test(edit.markdown);
  let folded = 0;
  for (let c = prior.length; c < all.length; c++) {
    const fix = all[c];
    if (!fix || fix.action !== 'replace_text' || fix.sectionId !== undefined) continue;
    const find = fix.find ?? '';
    const replacement = fix.markdown ?? '';
    if (!find.trim() || /[\r\n]/.test(find) || /[\r\n]/.test(replacement) || unbalanced(find) || unbalanced(replacement)) continue;
    const variants = [...new Set([find, ...parsed(find)])].filter(text => text.trim() !== '');
    const contains = (text: string): boolean => variants.some(variant => text.includes(variant));
    const live = all.flatMap((edit, i) => i < c && !dropped.has(i) ? [{ edit, i }] : []);
    const lastRewrite = live.reduce((at, { edit, i }) => edit.action === 'replace_all' ? i : at, -1);
    if (contains(titleText) || lastRewrite < 0 && saved.some(contains)) continue;
    const targets = live.filter(({ edit, i }) => i >= lastRewrite && edit.markdown !== undefined && (FOLD_TARGETS.has(edit.action) || chainable(edit)));
    const hits = targets.filter(({ edit }) => (edit.markdown ?? '').includes(find));
    const target = hits.length === 1 ? hits[0] : undefined;
    const markdown = target?.edit.markdown ?? '';
    if (!target || markdown.indexOf(find) !== markdown.lastIndexOf(find)) continue;
    if (all.some((edit, i) => i !== c && i !== target.i && !dropped.has(i) && (edit.action === 'replace_text' || edit.action === 'replace_every')
      && (contains(edit.find ?? '') || contains(edit.markdown ?? '')))) continue;
    if (targets.some(({ edit, i }) => i !== target.i && (contains(edit.markdown ?? '') || parsed(edit.markdown ?? '').some(contains)))) continue;
    if (live.some(({ edit, i }) => i > target.i && (FOLD_BARRIERS.has(edit.action)
      || edit.action === 'replace_text' && edit.find !== undefined && markdown.includes(edit.find)))) continue;
    const at = markdown.indexOf(find);
    const lineStart = markdown.lastIndexOf('\n', at - 1) + 1;
    const linePrefix = BLOCK_PREFIX.exec(markdown.slice(lineStart))?.[0] ?? '';
    // A find that starts inside a list marker or heading hashes would change the block, not its words.
    if (at > lineStart && at < lineStart + linePrefix.length) continue;
    let text = replacement;
    if (at === lineStart) {
      const findPrefix = BLOCK_PREFIX.exec(find)?.[0] ?? '';
      const replacementPrefix = BLOCK_PREFIX.exec(replacement)?.[0] ?? '';
      if (replacementPrefix !== '' && prefixKey(replacementPrefix) !== prefixKey(findPrefix)) continue;
      if (findPrefix !== '' && replacementPrefix === '') text = findPrefix + replacement;
    }
    const next = markdown.replace(find, () => text);
    // A chain that restores the original text is not a correction to fold.
    if (target.edit.action === 'replace_text' && next === target.edit.find) continue;
    all[target.i] = { ...target.edit, markdown: next };
    dropped.add(c);
    folded++;
  }
  if (folded === 0) return null;
  return { prior: all.slice(0, prior.length), edits: all.slice(prior.length).filter((_, i) => !dropped.has(i + prior.length)), folded };
}

const QUEUED_ADDITIONS: ReadonlySet<NoteEditAction> = new Set(['append', 'prepend', 'add_to_section']);
const SECTION_FOLD_BARRIERS: ReadonlySet<NoteEditAction> = new Set(['replace_all', 'replace_every', 'move_section', 'format_blocks']);

/**
 * A section added earlier in this turn and then deleted or replaced is changed in the queued addition itself, so the
 * batch adds the final section once instead of adding, deleting and re-adding it. Folds only a heading that is absent
 * from the saved note and appears exactly once across the queued markdown. Prior edits emptied by the fold are
 * removed, so the result's prior list may be shorter. Null when nothing folds.
 */
export function foldQueuedSectionEdits(prior: NoteEditProposal[], edits: NoteEditProposal[], blocks: NoteBlock[]):
  { prior: NoteEditProposal[]; edits: NoteEditProposal[]; folded: number } | null {
  const all: Array<NoteEditProposal | null> = [...prior, ...edits].map(edit => ({ ...edit }));
  const savedHeadings = new Set(flattenBlocks(blocks).filter(block => block.type === 'heading').map(block => norm(blockText(block))));
  const level = (line: string): number => /^(#{1,6})\s/.exec(line)?.[1]?.length ?? 0;
  const headingOf = (line: string): string | undefined => {
    const text = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)?.[1];
    return text === undefined ? undefined : norm(text);
  };
  let folded = 0;
  for (let c = 0; c < all.length; c++) {
    const fix = all[c];
    if (!fix || fix.action !== 'delete_section' && fix.action !== 'replace_section' || fix.sectionId !== undefined) continue;
    const heading = norm(fix.heading ?? '');
    if (!heading || savedHeadings.has(heading)) continue;
    const live = all.flatMap((edit, i) => i < c && edit ? [{ edit, i }] : []);
    if (live.some(({ edit }) => SECTION_FOLD_BARRIERS.has(edit.action)
      || edit.action === 'replace_text' && norm(`${edit.find ?? ''} ${edit.markdown ?? ''}`).includes(heading))) continue;
    // The heading must come from exactly one queued addition, and no other earlier edit may also target it.
    const carriers = live.filter(({ edit }) => markdownHeadings(edit.markdown).includes(heading));
    const target = carriers.length === 1 && QUEUED_ADDITIONS.has(carriers[0]?.edit.action ?? 'append') ? carriers[0] : undefined;
    if (!target || markdownHeadings(target.edit.markdown).filter(found => found === heading).length !== 1) continue;
    if (live.some(({ edit, i }) => i !== target.i && norm(edit.heading ?? '') === heading)) continue;
    const lines = (target.edit.markdown ?? '').split('\n');
    const start = lines.findIndex(line => headingOf(line) === heading);
    const depth = level(lines[start] ?? '');
    const next = lines.findIndex((line, i) => i > start && level(line) > 0 && level(line) <= depth);
    const end = next < 0 ? lines.length : next;
    let replacement: string[] = [];
    if (fix.action === 'replace_section') {
      const added = (fix.markdown ?? '').trim().split('\n');
      const first = added.find(line => line.trim());
      // Like the editor, a replacement that does not start with a heading keeps the section's own heading.
      replacement = first !== undefined && level(first) > 0 ? added : [lines[start] ?? '', '', ...added];
    }
    const markdown = [...lines.slice(0, start), ...replacement, '', ...lines.slice(end)].join('\n').replace(/\n{3,}/g, '\n\n').trim();
    all[target.i] = markdown ? { ...target.edit, markdown } : null;
    all[c] = null;
    folded++;
  }
  if (folded === 0) return null;
  return { prior: all.slice(0, prior.length).filter((edit): edit is NoteEditProposal => edit !== null),
    edits: all.slice(prior.length).filter((edit): edit is NoteEditProposal => edit !== null), folded };
}

/** How many places each replace_every edit will change, applying the edits in order. */
export function countReplaceEvery(edits: NoteEditProposal[], blocks: NoteBlock[], script = false): Array<{ find: string; count: number }> {
  const title = titleHeading(blocks, script);
  let texts = [...flattenBlocks(blocks).filter(block => block !== title).map(block => blockText(block)), ...tableCellTexts(blocks)];
  const counts: Array<{ find: string; count: number }> = [];
  for (const edit of edits) {
    if (edit.action !== 'replace_every') continue;
    let count = 0;
    texts = texts.map(text => {
      const result = replaceMatches(text, edit.find ?? '', edit.markdown ?? '', edit.wholeWord === true);
      count += result.count;
      return result.text;
    });
    counts.push({ find: edit.find ?? '', count });
  }
  return counts;
}

/** Project on a copy so review and timing see the same ordered changes as the editor, including repeated headings. */
export function projectScriptEdits(edits: NoteEditProposal[], blocks: NoteBlock[], targeted = false): { markdown: string; words: number; failed: string[] } {
  const editor = new JsonNoteEditor(blocks);
  const originalIds = targeted ? new Set(editor.document.map(block => block.id)) : undefined;
  const { failed } = applyNoteEdits(editor, edits, { script: true });
  if (failed.length) return { markdown: '', words: 0, failed };
  const words = flattenBlocks(editor.document).filter(block => block.type !== 'heading')
    .reduce((sum, block) => sum + spokenWordCount(blockText(block)), 0);
  const reviewBlocks = targeted ? targetedBlocks(editor.document, edits, originalIds) : editor.document;
  return { markdown: projectedNoteMarkdown([], reviewBlocks), words, failed };
}

/** Approximate markdown of the whole note once these edits apply, so the finished piece can be reviewed as a reader sees it. */
export function projectedNoteMarkdown(edits: NoteEditProposal[], blocks: NoteBlock[]): string {
  const heading = (line: string): number => /^(#{1,6})\s/.exec(line)?.[1]?.length ?? 0;
  const title = titleHeading(blocks, blocks.some(block => block.props?.scriptSection));
  const titleLine = title ? `${'#'.repeat(title.props?.level ?? HEADING_LEVELS.default)} ${blockText(title)}` : undefined;
  let lines = flattenBlocks(blocks).map(block => block.type === 'heading'
    ? `${'#'.repeat(block.props?.level ?? HEADING_LEVELS.default)} ${blockText(block)}`
    : block.type === 'table' ? tableMarkdown(block) : blockText(block)).filter(line => line.trim());
  const section = (title: string | undefined): [number, number] | null => {
    if (!title) return null;
    const start = lines.findIndex(line => heading(line) > 0 && norm(line) === norm(title));
    if (start < 0) return null;
    const level = heading(lines[start] ?? '');
    const next = lines.findIndex((line, index) => index > start && heading(line) > 0 && heading(line) <= level);
    return [start, next < 0 ? lines.length : next];
  };
  for (const edit of edits) {
    const added = (edit.markdown ?? '').split('\n').filter(line => line.trim());
    const range = section(edit.heading);
    // A full redraft replaces the body; the editor keeps the note's title above it and drops a repeat of it.
    if (edit.action === 'replace_all') lines = titleLine === undefined ? added
      : [titleLine, ...(norm(added[0] ?? '') === norm(titleLine) ? added.slice(1) : added)];
    else if (edit.action === 'append') lines.push(...added);
    else if (edit.action === 'prepend') lines.unshift(...added);
    else if (edit.action === 'add_to_section') lines.splice(range ? range[1] : lines.length, 0, ...added);
    else if (edit.action === 'replace_section') {
      if (range) lines.splice(range[0] + (heading(added[0] ?? '') ? 0 : 1), range[1] - range[0] - (heading(added[0] ?? '') ? 0 : 1), ...added);
      else lines.push(...added);
    } else if (edit.action === 'delete_section' && range) lines.splice(range[0], range[1] - range[0]);
    else if (edit.action === 'replace_every' && edit.find) {
      const titleIndex = titleLine === undefined ? -1 : lines.indexOf(titleLine);
      const find = edit.find;
      lines = lines.map((line, index) => index === titleIndex ? line
        : replaceMatches(line, find, edit.markdown ?? '', edit.wholeWord === true).text);
    } else if (edit.action === 'replace_text' && edit.find) {
      // Like the editor, change only the one paragraph, item or table cell holding the text.
      const find = edit.find;
      const at = lines.findIndex(line => line.includes(find));
      if (at >= 0) lines[at] = lines[at]!.replace(find, () => edit.markdown ?? '');
    }
  }
  const tableRow = (line: string | undefined): boolean => /^\s*\|/.test(line ?? '');
  return lines.reduce((text, line, index) => index === 0 ? line
    : `${text}${tableRow(line) && tableRow(lines[index - 1]) ? '\n' : '\n\n'}${line}`, '');
}
