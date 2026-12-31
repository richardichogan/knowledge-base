import { randomUUID } from 'node:crypto';
import { AI_DRAFT_SOURCE_MAX_CHARS } from '../config/constants.js';
import { authorReviewedDraft, createContentDraft, critiqueContentDraft, type DraftBrief } from '../agents/workforce/contentDraft.js';
import { roadmapItemId } from '../integrations/discovery/feedReader.js';
import { ValidationError } from '../types/errors.js';
import type { LlmToolDefinition } from './foundryClient.js';
import { requireRoadmapEvidence } from './sourceReader.js';
import { acceptsOffer, continuesConversation, dialogueRequestText, dialogueTurnMode, isConversationalTurn, isDiscussionOnlyTurn, isSmallTalk, referencesConversation, refusesEdit, requestsComposition, requestsWrittenContent, writingIntentText } from './dialoguePolicy.js';
import { excludedSafeUserContent } from '../services/knowledge/historyScrub.js';
import { extractLinks } from './linkFinder.js';
import type { ConversationMessage } from '../types/aiContext.js';
import { failedToolResult, knowledgePage } from './chatFailures.js';

const formats = ['quick-blog', 'article', 'newsletter', 'linkedin', 'bluesky', 'podcast', 'weekly', 'slack'] as const;
type Format = typeof formats[number];
export const CHAT_DRAFT_TOOL = 'draft_public_content';
export const chatDraftTool = (description = ''): LlmToolDefinition => ({ type: 'function', function: {
  name: CHAT_DRAFT_TOOL,
  description,
  parameters: { type: 'object', additionalProperties: false, properties: {
    format: { type: 'string', enum: formats }, instruction: { type: 'string' },
    sources: { type: 'array', items: { type: 'string' } }, userMaterial: { type: 'string' },
  }, required: ['format', 'instruction', 'sources'] },
} });

/** An explicit link for readers is not source material. An unlabelled URL or one also cited as a source still needs reading. */
export function draftSourceUrls(request: string): string[] {
  const text = dialogueRequestText(request);
  return extractLinks(text, (start, end) => {
    const before = text.slice(0, start).trimEnd().replace(/\[[^\]\n]*\]\($/, '').trimEnd();
    const after = text.slice(end).replace(/^\)/, '');
    if (/^\s+as\s+(?:a |the )?(?:source|evidence)\b/i.test(after)) return true;
    return !/\b(?:(?:add|include|append|end with)\s+(?:(?:a|the|this|my|our)\s+)?(?:(?:sign[- ]?up|registration|download)\s+)?(?:link|url)(?:\s+to)?|(?:CTA|call to action|sign[- ]?up link|registration link|download link)\s*:)\s*[:<]?$/i.test(before)
      && !/^\s+as\s+(?:(?:a|the|our)\s+)?(?:CTA|call to action|(?:sign[- ]?up|registration|download) link)\b/i.test(after);
  }).map(link => link.url);
}

export function publicFormat(text: string): Format | undefined {
  if (/\b(?:podcast|show notes)\b/i.test(text)) return 'podcast';
  if (/\bnewsletters?\b/i.test(text)) return 'newsletter';
  if (/\b(?:quick take|quick (?:blog |opinion )?post)\b/i.test(text)) return 'quick-blog';
  if (/\b(?:bluesky|bsky|tweet)\b/i.test(text)) return 'bluesky';
  if (/\blinkedin\b/i.test(text)) return 'linkedin';
  if (/\bweekly (?:digest|roundup|round-up)\b/i.test(text)) return 'weekly';
  if (/\b(?:blog|articles?|op-ed)\b/i.test(text)) return 'article';
  return undefined;
}

const COMMISSION = /(?:^|[;,:.!?]\s+|\b(?:then|now|just)\s+)(?:(?:yes|ok|okay)[, ]+)?(?:(?:please|can you|could you|would you|will you|i want you to|i need you to)\s+)*(?:write|draft|redraft|re-?write|produce|generate|compose|create|shorten|expand|tighten|rework|rephrase|finish|revise|edit)\b/i;
const NO_DRAFT = /\b(?:don['’]?t|do not|never)\s+(?:write|draft|redraft|re-?write|generate|create|compose|(?:put|pull)(?=[^.!?;]*\btogether\b))\b|^draft (?:failed|failure|status|is|was|has)\b/i;
const QUESTION = /^(?:what|which|when|where|who|why|how|is|are|was|were|has|have|should|does|did|do(?! (?:it|that|this|not)\b)|(?:can|could|would|will)(?! you\b))\b/i;
const EXPLANATION = /^(?:please )?(?:(?:can|could|would|will) you )?(?:please )?(?:explain|compare|tell me|show me|check|see|confirm|find out|clarify)\b/i;
const ACTION = /(?:^|\b(?:and|then)\s+)(?:(?:can|could|would|will) you )?(?:please )?(?:fix|correct|apply|update|save|amend|replace|insert|add|append|integrate|edit|write|rewrite|draft|publish|send|schedule)\b/i;
const commission = (text: string): boolean => COMMISSION.test(writingIntentText(text)) || requestsComposition(text);

/** Don't borrow a verb or destination from a question when a separate instruction follows it. */
function actionRequest(message: string): string | null {
  // "why not, just delete it" is an instruction with an exasperated lead-in, not a question.
  const text = writingIntentText(dialogueRequestText(message).replace(/\n*\(Requested action[^)]*\)\s*$/i, '').trim())
    .replace(/(^|[.!?]\s+)why not\b[\s,!.:;-]*(?=\S)(?![^.!?]*\?)/gi, '$1');
  if (NO_DRAFT.test(text)) return null;
  const sentences = text.split(/[.!?]\s+/);
  const instructions = sentences.filter(sentence => {
    if (/^do you want to\b/i.test(sentence) && requestsComposition(sentence)) return true;
    if (QUESTION.test(sentence) || /^if\b.*\?$/i.test(sentence)) return false;
    if (!EXPLANATION.test(sentence)) return true;
    return ACTION.test(sentence) && !/\b(?:if|whether|what|why|how|which)\b/i.test(sentence);
  });
  if (instructions.length === sentences.length) return text;
  return instructions.some(sentence => ACTION.test(sentence) || commission(sentence)) ? instructions.join('. ') : null;
}

export function requestsPublicDraft(message: string, history: ConversationMessage[], editorialContext: boolean): boolean {
  const text = actionRequest(message);
  if (text === null) return false;
  const previous = history.at(-1);
  if (acceptsOffer(text)) {
    return previous?.role === 'assistant' && /\b(?:shall I|should I|I can|I could|I['’]ll|would you like me to|do you want me to|want me to)\s+(?:go ahead and\s+)?(?:draft|write|rewrite|compose|generate)\b/i.test(previous.content)
      && !!(editorialContext || publicFormat(previous.content));
  }
  if (!commission(text)) return false;
  // Without an original, a platform-only rewrite needs a clarification, not invented copy.
  if (!history.length && !editorialContext && !/[\r\n]|https?:\/\//i.test(text)
    && /^(?:please )?re-?write (?:it |this )?for (?:bsky|bluesky|twitter|linkedin)\b/i.test(text)) return false;
  return editorialContext || !!publicFormat(text) || /\b(?:social (?:post|copy)|blogpost)\b/i.test(text)
    || /\b(?:it|that|this|the draft)\b/i.test(text) && !!previous && !!publicFormat(previous.content);
}

/** A post promoting a video is a different deliverable from its spoken Script. */
export function scriptPromotion(message: string): { format: 'linkedin' | 'bluesky'; example: boolean } | undefined {
  const request = writingIntentText(dialogueRequestText(message).replace(/\s*\(Requested action[^)]*\)\s*$/i, '').trim());
  const platform = /\b(linkedin|bluesky|bsky)\b/i.exec(request)?.[1];
  if (!platform || NO_DRAFT.test(request)
    || /\b(?:add|append|insert|include|incorporate|put|save)\b[^.!?]*\b(?:to|in|into|inside|at the end of) (?:the |my |this |open )*(?:note|script|section)\b/i.test(request)) return;
  const example = /\bwhat would (?:be )?your (?:\w+ )?post (?:be |look like )?(?:for|to)\b/i.test(request);
  if (!example && !commission(request) && !/\b(?:give me|a request for you to draft) (?:a |an )?(?:linkedin|bluesky|bsky)\b/i.test(request)) return;
  if (!/\b(?:post|caption|copy|tweet|for (?:linkedin|bluesky|bsky)|draft (?:a )?(?:linkedin|bluesky|bsky))\b/i.test(request)
    || /\b(?:write|draft|create|rewrite|re-?write|edit|change|update)\s+(?:(?:the|this|a|my)\s+)?(?:\w+\s+){0,2}script\b/i.test(request)) return;
  return { format: platform.toLowerCase() === 'linkedin' ? 'linkedin' : 'bluesky', example };
}

/** An editorial persona or an open article is not itself a request to write. */
export function draftDiscussion(message: string, history: ConversationMessage[]): boolean {
  const text = actionRequest(message);
  if (text === null) return true;
  if (requestsPublicDraft(message, history, true) || /\(Requested action — (?:draft|note):/i.test(message)) return false;
  if (refusesEdit(text)) return true;
  if (acceptsOffer(text)) {
    const previous = history.at(-1);
    return previous?.role === 'assistant' && /\b(?:shall I|I can|would you like me to)\s+(?:re-?)?(?:read|check|inspect|verify|look)\b/i.test(previous.content);
  }
  if (/^do (?:it|that|this)\b/i.test(text) || ACTION.test(text)) return false;
  const mode = dialogueTurnMode(history, message);
  if (isDiscussionOnlyTurn(history, message) || mode === 'explore') return true;
  if (mode === 'deliver' || requestsWrittenContent(message)) return false;
  return /\?\s*$/.test(text);
}

const normalisedText = (text: string): string => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

/** An article pasted under a short framing line is material in full, even where its prose mentions writing. */
function pastedMaterial(turn: string): string | undefined {
  const match = /^([^\n]{0,200})\n\s*\n([\s\S]{400,})$/.exec(dialogueRequestText(turn).trim());
  if (!match) return undefined;
  return commission(match[1]!) ? match[2] : `${match[1]}\n\n${match[2]}`;
}

function quotedMaterial(passage: string, turns: readonly string[]): boolean {
  const quote = normalisedText(passage);
  if (!/\p{L}/u.test(quote.replace(/https?:\/\/\S+/g, ''))) return false;
  if (quote.length >= 40 && turns.some(turn => normalisedText(pastedMaterial(turn) ?? '').includes(quote))) return true;
  if (quote.length <= 400 && commission(quote) || acceptsOffer(quote)
    || isSmallTalk(quote) || isConversationalTurn(quote) || continuesConversation(quote) && !referencesConversation(quote)) return false;
  return turns.some(turn => normalisedText(turn).includes(quote) && (!commission(turn) || turn.split(/(?:\r?\n|[;:!?]|\.(?=\s|$))+/).some(part => {
    if (!commission(part.trim())) return normalisedText(part).includes(quote.replace(/[.!?]$/, ''));
    const subject = /\b(?:about|based on|using (?:this|my) idea)\s+(.+)/i.exec(part)?.[1];
    return !!subject && normalisedText(subject).includes(quote);
  })));
}

interface DraftContext {
  db?: DraftBrief['db'];
  request: string;
  userText: string[];
  guidance: string;
  tokens: number;
  signal?: AbortSignal | undefined;
  selectedSourceId?: string;
  openNoteId?: string;
  /** The note open beside the chat, when it is not the commissioned subject; "open" still names it. */
  openSourceId?: string;
  useConversation?: boolean;
}

/** Only the active topic's original user turns can supply a conversation brief. No model summaries or tool results. */
export function draftUserText(request: string, history: readonly ConversationMessage[]): string[] {
  const prior = history.flatMap(turn => {
    if (turn.role !== 'user') return [];
    const content = excludedSafeUserContent(turn.content);
    return content ? [content] : [];
  });
  const current = excludedSafeUserContent(request);
  return current ? [current, ...prior] : prior;
}

function substantiveStatement(turn: string): boolean {
  const text = turn.trim();
  if (!text || text.endsWith('?') || QUESTION.test(text) || EXPLANATION.test(text) || ACTION.test(writingIntentText(text))
    || NO_DRAFT.test(text) || draftSourceUrls(text).length || !quotedMaterial(text, [turn])) return false;
  return !/^(?:please )?(?:try (?:this |that |it )?again|continue|thanks|thank you|agreed|see if|find|search|check|research)\b/i.test(text);
}

function verifiedMaterial(supplied: unknown, context: DraftContext, hasSources: boolean): string | string[] | undefined {
  const { request, userText } = context;
  // A follow-up can commission the discussion itself. Derive evidence from the speaker, never a generated recap.
  if (context.useConversation && !hasSources && !context.selectedSourceId && !draftSourceUrls(request).length
    && (referencesConversation(request) || acceptsOffer(request))) {
    const statements = userText.filter(turn => turn !== request && substantiveStatement(turn));
    if (statements.length) return statements;
  }
  if (supplied === undefined || supplied === '') return undefined;
  if (typeof supplied === 'string') {
    if (quotedMaterial(supplied, userText)) return supplied;
    const quotes = supplied.split(/\n+/).map(line => line.trim().replace(/^(?:"(.+)"|“(.+)”)$/, '$1$2'));
    if (quotes.every(quote => quotedMaterial(quote, userText))) return quotes;
  }
  // Read sources carry the draft; unverifiable "user material" alongside them is dropped rather than failing the draft.
  if (hasSources) return undefined;
  return typeof supplied === 'string' ? supplied : undefined;
}

interface Source { text: string; url?: string; roadmapItemId?: string; outputVersion?: number; noteUpdatedAt?: string; kind?: 'past-chat-user-passages' }
const PAST_CHAT_REFERENCE = /\b(?:earlier|other|previous|prior|past|another)\s+(?:chats?|conversations?)\b/i;
function pastChatRequests(text: string): string[] {
  return text.replace(/(^|[\s(<])\/chat\?session=/gi, '$1earlier chat session=')
    .split(/[.!?;\n]+|(?:,\s*|\s+(?:but|and)\s+)(?=(?:ignore|skip|exclude|without|not from|never|don['’]?t|do not|use|include|take|combine|read)\b)/i)
    .filter(part => PAST_CHAT_REFERENCE.test(part)
      && !/\b(?:ignore|skip|exclude|without|not from|never use|(?:don['’]?t|do not) (?:use|read|include|refer to))\b[^,]*\b(?:chats?|conversations?)\b/i.test(part));
}

function namedChats(parts: string[]): Set<string> {
  const list = /\bsessions?[= :]+([a-f0-9-]{36}(?:(?:\s*,\s*(?:and )?|\s+and\s+)(?:session[= :]+)?[a-f0-9-]{36})*)/gi;
  return new Set(parts.flatMap(part => [...part.matchAll(list)].flatMap(match =>
    match[1]!.toLowerCase().match(/\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b/g) ?? [])));
}

export function requestsPastChat(request: string, sessionId: unknown): boolean {
  return typeof sessionId === 'string' && namedChats(pastChatRequests(request)).has(sessionId.trim().toLowerCase());
}
const CHAT_REFERENCE_TURNS = 8;
const MIN_PASSAGE_LOCATOR_WORDS = 5;

/** Use quoted text only as a locator. Never pass the writer the model's framing or paraphrases. */
function passageLocators(material: unknown): string[] {
  if (typeof material !== 'string') return [];
  return material.split(/[\n"“”]+|(?:^|[\s:;])['‘]|['’](?=[.,;:\s]|$)|(?<=[.!?])\s+/)
    .map(text => text.trim()).filter(text => text.split(/\s+/).length >= MIN_PASSAGE_LOCATOR_WORDS);
}
const obj = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;

/** Paragraphs, headings, lists, emphasis and links from an HTML article body; other markup is dropped. */
function htmlBodyMarkdown(html: string): string {
  if (!/<\/?(?:p|h[1-6]|ul|ol|li|br|strong|b|em|i|a)\b[^>]*>/i.test(html)) return html.trim();
  return html
    .replace(/<a\s[^>]*href\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    .replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_match, level: string, text: string) => `\n\n${'#'.repeat(Math.max(2, Number(level)))} ${text.trim()}\n\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|ul|ol)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, '\'').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** A blog draft written as a field object is saved as the labelled CMS package a Blog note publishes from. */
export function blogDraftMarkdown(copy: string, quick = false): string {
  let value: unknown;
  try { value = JSON.parse(copy.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
  catch { return copy; }
  const draft = obj(value);
  const text = (key: string): string => {
    const field = draft?.[key];
    return typeof field === 'string' ? field.trim() : '';
  };
  const list = (key: string): string => {
    const field = draft?.[key];
    return Array.isArray(field) ? field.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      .map(item => item.trim()).join(key === 'keyTakeaways' ? '\n\n' : ', ') : text(key);
  };
  if (!draft || !text('content')) return copy;
  const fields: Array<[string, string]> = [
    ['Title', text('title')], ['Slug', text('slug')], ['Content', htmlBodyMarkdown(text('content'))], ['Excerpt', text('excerpt')],
    ['Summary TL;DR', text('summary')], ['Key takeaways', list('keyTakeaways')], ['Categories', list('categories')], ['Tags', list('tags')],
    ['Post type', quick ? 'quick' : ''],
  ];
  return fields.filter(([, field]) => field).map(([label, field]) => `**${label}**\n\n${field}`).join('\n\n');
}

export class DraftSourceError extends ValidationError {
  constructor(readonly key: string | undefined, message = 'The original has not been read in full.') {
    super(message);
  }
}

export type DraftRead = {
  name: 'read_knowledge_record' | 'read_output' | 'read_sparks' | 'fetch_web_page' | 'read_past_chat';
  args: Record<string, unknown>;
};

/** Source handles and draft handles never leave this turn or survive a change of retrieval scope. */
export class ChatContentDrafts {
  private readonly sources = new Map<string, Source>();
  private readonly pastChats = new Map<string, string[]>();
  private readonly articleUrls = new Map<string, string>();
  private readonly pages = new Map<string, { version: string; next: number; total: number; text: string }>();
  private readonly continuations = new Map<string, DraftRead>();
  private readonly attempted = new Set<string>();
  private readonly drafts = new Map<string, { copy: string; format: Format; originals: Map<string, Source> }>();

  // Keep attempted identities for the whole turn: a scope change cannot grant a second automatic attempt.
  clear(): void { this.sources.clear(); this.pastChats.clear(); this.articleUrls.clear(); this.pages.clear(); this.continuations.clear(); this.drafts.clear(); }
  add(key: string, text: string): void { if (text.trim()) this.sources.set(key, { text }); }
  /** Only a user-selected original or the continuation of an actual read can trigger automatic recovery. */
  recoveryRead(key: string, request: string, selected?: { id: string; type: string }): DraftRead | undefined {
    if (requestsPastChat(request, key)) {
      const sessionId = key.trim().toLowerCase();
      return this.attempted.has(`chat:${sessionId}`) ? undefined : { name: 'read_past_chat', args: { sessionId } };
    }
    if (this.sources.has(key)) return undefined;
    const continuation = this.continuations.get(key);
    if (continuation) return continuation;
    const url = this.articleUrls.get(key) ?? key;
    // A failed, truncated or version-mismatched attempt cannot be restarted as a fresh read.
    if (this.sources.has(url) || this.attempted.has(url)) return undefined;
    if ([...this.articleUrls.values()].includes(url) || draftSourceUrls(request).includes(url)) {
      return { name: 'fetch_web_page', args: { url, fullDocument: true } };
    }
    if (!selected || key !== selected.id) return undefined;
    if (selected.type === 'spark') return { name: 'read_sparks', args: { sparkId: key } };
    if (selected.type === 'note' || selected.type === 'discover') {
      return { name: 'read_knowledge_record', args: { id: key, kind: selected.type === 'note' ? 'note' : 'content-item' } };
    }
    return undefined;
  }
  private page(key: string, version: string, text: string, start: number, end: number, total: number, last: boolean, metadata: Omit<Source, 'text'>, length = text.length): void {
    const previous = this.pages.get(key);
    this.sources.delete(key);
    this.pages.delete(key);
    this.continuations.delete(key);
    if (!text || !version.trim() || ![start, end, total].every(Number.isSafeInteger)
      || total > AI_DRAFT_SOURCE_MAX_CHARS || end - start !== length || start < 0 || end > total || last !== (end === total)) return;
    if (start && (!previous || previous.version !== version || previous.next !== start || previous.total !== total)) return;
    const joined = (start ? previous!.text : '') + text;
    if (last) this.sources.set(key, { text: joined, ...metadata });
    else this.pages.set(key, { version, next: end, total, text: joined });
  }
  admit(name: string, args: Record<string, unknown>, value: unknown): void {
    const row = obj(value);
    if (name === 'read_past_chat' && typeof args.sessionId === 'string') {
      const id = args.sessionId.trim().toLowerCase();
      this.attempted.add(`chat:${id}`);
      this.pastChats.delete(id);
      if (!id || !row || failedToolResult(row) || row.partial === true || row.truncated === true
        || typeof row.href !== 'string' || row.href.toLowerCase() !== `/chat?session=${encodeURIComponent(id)}` || !Array.isArray(row.messages)) return;
      const passages = row.messages.flatMap(value => {
        const message = obj(value);
        if (message?.role !== 'user' || message.truncated || typeof message.content !== 'string') return [];
        const text = excludedSafeUserContent(message.content);
        return text && substantiveStatement(text) ? [text] : [];
      });
      if (passages.length) this.pastChats.set(id, passages);
      return;
    }
    const key = name === 'fetch_web_page' ? args.url : name === 'read_knowledge_record' ? args.id
      : name === 'read_output' ? args.output_id : name === 'read_sparks' ? args.sparkId : undefined;
    const discard = (): void => {
      if (typeof key === 'string') { this.sources.delete(key); this.pages.delete(key); this.articleUrls.delete(key); this.continuations.delete(key); }
    };
    if (typeof key === 'string') this.attempted.add(key);
    if (!row || failedToolResult(row) || row.partial === true) { discard(); return; }
    if (name === 'fetch_web_page' && row.success === true && typeof row.url === 'string' && typeof row.content === 'string' && row.content.trim()) {
      if (row.truncated !== false || row.url !== key) { discard(); return; }
      this.sources.set(row.url, { text: row.content, url: row.url, ...(typeof row.roadmapItemId === 'string' && { roadmapItemId: row.roadmapItemId }) });
    } else if (name === 'read_knowledge_record' && (row.status === 'ok' || row.status === 'partial') && typeof args.id === 'string') {
      const record = obj(row.record);
      const ref = obj(record?.ref);
      if (ref && args.kind !== 'graph-node' && !(args.kind === 'content-item' && ref.kind === 'note')
        && (ref.id !== args.id || args.kind !== undefined && ref.kind !== args.kind)) { discard(); return; }
      const sourceUrl = obj(record?.locator)?.externalUrl;
      if (obj(record?.fields)?.source === 'discovered-article' && typeof sourceUrl === 'string') {
        discard();
        this.articleUrls.set(args.id, sourceUrl);
        return;
      }
      const page = knowledgePage(row);
      const previous = this.continuations.get(args.id);
      if (record && page && (!page.startOffset || previous?.name === name && previous.args.kind === args.kind
        && previous.args.cursor === args.cursor && previous.args.outputVersion === args.outputVersion)) {
        const url = obj(record.locator)?.externalUrl;
        const outputVersion = obj(record.fields)?.version;
        this.page(args.id, page.version, page.content, page.startOffset, page.endOffset, page.totalChars, page.nextCursor === null,
          { ...(typeof url === 'string' && { url }), ...(obj(record.ref)?.kind === 'note' && typeof record.updatedAt === 'string' && { noteUpdatedAt: record.updatedAt }),
            ...(obj(record.ref)?.kind === 'output' && typeof outputVersion === 'number' && { outputVersion }) });
        if (this.pages.has(args.id) && typeof record.nextCursor === 'string' && record.nextCursor && record.nextCursor !== args.cursor && typeof args.kind === 'string') {
          this.continuations.set(args.id, { name, args: { kind: args.kind, id: args.id, cursor: record.nextCursor,
            ...(args.outputVersion !== undefined && { outputVersion: args.outputVersion }) } });
        }
      } else discard();
    } else if (name === 'read_output' && typeof row.id === 'string' && row.id === key && typeof row.content === 'string' && typeof row.version === 'number'
      && Number.isSafeInteger(row.version) && row.version > 0 && (args.expected_version === undefined || row.version === args.expected_version)
      && (args.offset === undefined || row.offset === args.offset)
      && typeof row.offset === 'number' && typeof row.totalChars === 'number' && (typeof row.nextOffset === 'number' || row.nextOffset === null)) {
      // PostgreSQL substring/length count code points rather than JS string offsets.
      this.page(row.id, String(row.version), row.content, row.offset, row.nextOffset ?? row.totalChars, row.totalChars, row.nextOffset === null,
        { outputVersion: row.version }, Array.from(row.content).length);
      if (this.pages.has(row.id)) this.continuations.set(row.id, { name, args: { output_id: row.id, offset: row.nextOffset, expected_version: row.version } });
    } else if (name === 'read_sparks' && Array.isArray(row.sparks)) {
      if (typeof key === 'string' && !row.sparks.some(value => obj(value)?.id === key)) { discard(); return; }
      const offset = args.offset ?? 0;
      for (const value of row.sparks) {
        const spark = obj(value);
        if (typeof key === 'string' && spark?.id !== key) continue;
        if (typeof spark?.id !== 'string' || typeof spark.body !== 'string' || typeof spark.version !== 'string'
          || typeof spark.totalChars !== 'number' || typeof offset !== 'number') { discard(); continue; }
        this.attempted.add(spark.id);
        this.page(spark.id, spark.version, spark.body, offset, offset + spark.body.length, spark.totalChars, spark.nextOffset === null, {});
        if (this.pages.has(spark.id) && spark.nextOffset === offset + spark.body.length) {
          this.continuations.set(spark.id, { name, args: { sparkId: spark.id, offset: spark.nextOffset } });
        }
      }
    } else if (name === 'read_podcast_script' || name === 'read_podcast_campaign') {
      if (name === 'read_podcast_script' && typeof row.intro === 'string') this.add('episode-intro', row.intro);
      const parts = name === 'read_podcast_script' ? row.cards : obj(row.plan)?.posts;
      if (Array.isArray(parts)) for (const part of parts) {
        const item = obj(part);
        if (typeof item?.id === 'string') this.add(item.id, JSON.stringify(item));
      }
    } else discard();
  }

  prepare(args: Record<string, unknown>, context: DraftContext): { brief: DraftBrief; originals: Map<string, Source>; format: Format } {
    const format = formats.find(value => value === args.format);
    if (!format || !Array.isArray(args.sources) || typeof args.instruction !== 'string' || !args.instruction.trim()) {
      throw new ValidationError('Specify a public draft format, the commission and source references.');
    }
    const keys = new Set(args.sources.flatMap((raw: unknown) => {
      if (typeof raw !== 'string' || !raw) throw new DraftSourceError(undefined);
      // "note:<id>" or "output:<id>" names the same read source as its bare ID.
      const bare = raw.trim().replace(/^(?:note|output|record|knowledge(?:[-_ ]record)?|spark|source|item)s?\s*[:#]\s*/i, '');
      const known = (value: string): boolean => this.sources.has(value) || this.articleUrls.has(value) || value === context.openNoteId || value === context.openSourceId;
      const key = known(raw) || !known(bare) ? raw : bare;
      if (context.openNoteId && (key === 'open' || key === `note:${context.openNoteId}`)) return [context.openNoteId];
      if (context.openSourceId && !this.sources.has('open') && (key === 'open' || key === `note:${context.openSourceId}`)) return [context.openSourceId];
      // With nothing open, "open" names no source; the other sources still stand.
      if (key === 'open' && !this.sources.has('open')) return [];
      const session = key.replace(/^\/chat\?session=/i, '').toLowerCase();
      if (this.pastChats.has(session)) return [session];
      return [this.articleUrls.get(key) ?? key];
    }));
    if (context.openNoteId) keys.add(context.openNoteId);
    // A chat read supplies individual user messages, not a completed report or the entire conversation.
    const passages: string[] = [];
    const quotes = passageLocators(args.userMaterial);
    const chatRequests = pastChatRequests(context.request);
    const explicitChat = chatRequests.length > 0;
    const linkedChat = explicitChat || !PAST_CHAT_REFERENCE.test(context.request)
      && context.userText.slice(-CHAT_REFERENCE_TURNS).some(text => pastChatRequests(text).length > 0);
    const requestedChats = namedChats(chatRequests);
    const specificChats = requestedChats.size > 0;
    if (linkedChat && context.userText.length) {
      for (const [id, messages] of this.pastChats) {
        if (id === context.openNoteId || specificChats && !requestedChats.has(id)) continue;
        const matched = messages.filter(text => quotes.some(quote => text.includes(quote)));
        if (!matched.length && (!explicitChat || !keys.has(id) && !requestedChats.has(id))) continue;
        keys.delete(id);
        requestedChats.delete(id);
        passages.push(...(matched.length ? matched : messages));
      }
    }
    if (requestedChats.size) throw new DraftSourceError(requestedChats.values().next().value, 'The requested earlier chat has not been verified.');
    const originals = new Map<string, Source>();
    const sources: Source[] = [...keys].map(key => {
      const source = this.sources.get(key);
      if (!source) throw new DraftSourceError(key);
      if (key === context.openNoteId && !source.noteUpdatedAt) throw new DraftSourceError(key);
      requireRoadmapEvidence(source.url ?? null, source.roadmapItemId);
      originals.set(key, source);
      return source;
    });
    if (explicitChat && !passages.length) throw new DraftSourceError(undefined, 'The requested earlier chat has not been verified.');
    const selected = new Set<Source>();
    if (passages.length) sources.push({ kind: 'past-chat-user-passages', text: JSON.stringify([...new Set(passages)]) });
    for (const id of [context.selectedSourceId, context.openNoteId]) {
      if (!id) continue;
      const source = originals.get(this.articleUrls.get(id) ?? id);
      if (!source) throw new DraftSourceError(undefined, 'The selected item is missing from the draft evidence.');
      selected.add(source);
    }
    for (const link of draftSourceUrls(context.request)) {
      const id = roadmapItemId(link);
      const source = sources.find(item => id ? item.roadmapItemId === id : item.url === link);
      if (!source) throw new DraftSourceError(undefined, id ? `The selected roadmap item ${id} is missing.`
        : 'The linked source is missing; a different original is not a substitute.');
      selected.add(source);
    }
    const currentQuotes = quotes.filter(quote => quotedMaterial(quote, context.userText));
    const noteText = context.openNoteId && originals.get(context.openNoteId)?.text;
    // A passage copied out of a verified source is not a quote from the user. Use the source itself.
    const sourceQuote = noteText && quotes.some(quote => noteText.includes(quote));
    const supplied = passages.length || sourceQuote ? (currentQuotes.length ? currentQuotes : undefined)
      : verifiedMaterial(args.userMaterial, context, sources.length > 0);
    if (!sources.length && !supplied) {
      throw new ValidationError('There is no readable source or original user material for the draft.', { userMaterial: 'missing' });
    }
    const materialChars = Array.isArray(supplied) ? supplied.reduce((sum, text) => sum + text.length, 0) : supplied?.length ?? 0;
    if (sources.reduce((total, source) => total + source.text.length, materialChars) > AI_DRAFT_SOURCE_MAX_CHARS) {
      throw new ValidationError('The selected originals exceed the draft context.', { sources: 'too_long' });
    }
    const brief: DraftBrief = { db: context.db, formats: [format], tokens: context.tokens, signal: context.signal,
      requirements: [JSON.stringify({ format }), context.guidance].filter(Boolean).join('\n'),
      evidence: { request: context.request, commission: args.instruction,
        sources: sources.map(source => selected.has(source) ? { ...source, selected: true } : source), userMaterial: supplied } };
    return { brief, originals, format };
  }

  async author(args: Record<string, unknown>, context: DraftContext,
    write = createContentDraft, critique = critiqueContentDraft): Promise<{ draftRef: string; reviewerObjection?: string }> {
    const { brief, originals, format } = this.prepare(args, context);
    let reviewerObjection: string | undefined;
    const reviewed = await authorReviewedDraft(brief, write, critique, reason => { reviewerObjection = reason; });
    const copy = format === 'article' || format === 'quick-blog' ? blogDraftMarkdown(reviewed, format === 'quick-blog') : reviewed;
    const draftRef = `[[draft:${randomUUID()}]]`;
    this.drafts.set(draftRef, { copy, format, originals });
    return reviewerObjection ? { draftRef, reviewerObjection } : { draftRef };
  }

  /** The reviewed draft a value names, when the value is only its draftRef (whitespace, quotes or code marks around it are ignored). */
  private draftOf(value: unknown): { copy: string; format: Format; originals: Map<string, Source> } | undefined {
    if (typeof value !== 'string') return undefined;
    const ref = /^[\s"'`“”‘’*_]*(\[\[draft:[^\]\s]+\]\])[\s"'`“”‘’*_.]*$/.exec(value)?.[1] ?? value.trim();
    return this.drafts.get(ref);
  }
  resolve(ref: string): string | undefined { return this.draftOf(ref)?.copy; }
  /** The reviewed copy when a reply names exactly one draftRef and it is known; words around the ref are dropped, never shown. */
  resolveSole(reply: string): string | undefined {
    const refs = new Set(reply.match(/\[\[draft:[^\]\s]+\]\]/g) ?? []);
    return refs.size === 1 ? this.drafts.get([...refs][0]!)?.copy : undefined;
  }
  /** Several reviewed drafts in one reply, each put where its ref stands; undefined when any ref is unknown. */
  resolveAll(reply: string): string | undefined {
    const refs = new Set(reply.match(/\[\[draft:[^\]\s]+\]\]/g) ?? []);
    if (refs.size < 2 || [...refs].some(ref => !this.drafts.has(ref))) return undefined;
    return reply.replace(/\[\[draft:[^\]\s]+\]\]/g, ref => this.drafts.get(ref)!.copy).trim();
  }
  formatOf(ref: unknown): Format | undefined { return this.draftOf(ref)?.format; }
  ownerOf(args: Record<string, unknown>): 'calliope' | 'echo' {
    const raw = JSON.stringify(args);
    return [...this.drafts].some(([ref, draft]) => draft.format === 'podcast' && raw.includes(ref)) ? 'echo' : 'calliope';
  }
  get size(): number { return this.drafts.size; }
  materialize(name: string, args: Record<string, unknown>, _required: boolean): Record<string, unknown> {
    const replace = (value: unknown): unknown => {
      if (typeof value !== 'string' || !value.trim()) return value;
      const copy = this.resolve(value);
      if (copy !== undefined) return copy;
      return value;
    };
    if (['create_note_draft', 'save_output', 'update_note'].includes(name) && 'content' in args) {
      const content = replace(args.content);
      const draft = this.draftOf(args.content);
      if (draft && name === 'create_note_draft' && ['article', 'quick-blog', 'newsletter', 'linkedin', 'bluesky'].includes(draft.format)) {
        if (args.meetingEventId !== undefined || args.dailyReflectionDate !== undefined) {
          throw new ValidationError('A reviewed public draft cannot be saved as a meeting or daily reflection.');
        }
        const contentType = draft.format === 'article' || draft.format === 'quick-blog' ? 'blog'
          : draft.format === 'newsletter' ? 'newsletter' : 'note';
        return { ...args, content, contentType };
      }
      if (draft && name === 'save_output' && typeof args.output_id === 'string' && args.output_id) {
        const version = draft.originals.get(args.output_id)?.outputVersion;
        if (!version) throw new ValidationError('Read the target Output and include its ID as a source before revising it.');
        return { ...args, content, expected_version: version };
      }
      if (draft && name === 'update_note' && args.mode === 'replace' && typeof args.noteId === 'string') {
        const expected = draft.originals.get(args.noteId)?.noteUpdatedAt;
        if (!expected) throw new ValidationError('Read the target note and include its ID as a source before replacing its content.');
        return { ...args, content, expectedUpdatedAt: expected };
      }
      return { ...args, content };
    }
    if (name === 'propose_note_edit' && Array.isArray(args.edits)) return { ...args, edits: args.edits.map((value: unknown) => {
      const edit = obj(value);
      return edit && typeof edit.markdown === 'string' ? { ...edit, markdown: replace(edit.markdown) } : value;
    }) };
    if (name === 'update_podcast_recording_teaser') return { ...args, copy: replace(args.copy) };
    if (name === 'update_podcast_script') return { ...args, ...('intro' in args && { intro: replace(args.intro) }),
      ...(Array.isArray(args.cards) && { cards: args.cards.map((value: unknown) => {
        const card = obj(value);
        return card ? { ...card, ...('title' in card && { title: replace(card.title) }), ...('synopsis' in card && { synopsis: replace(card.synopsis) }),
          ...(Array.isArray(card.bullets) && { bullets: card.bullets.map(replace) }) } : value;
      }) }) };
    return args;
  }
}
