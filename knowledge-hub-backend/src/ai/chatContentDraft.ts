import { randomUUID } from 'node:crypto';
import { AI_DRAFT_SOURCE_MAX_CHARS } from '../config/constants.js';
import { authorReviewedDraft, createContentDraft, critiqueContentDraft, type DraftBrief } from '../agents/workforce/contentDraft.js';
import { roadmapItemId } from '../integrations/discovery/feedReader.js';
import { ValidationError } from '../types/errors.js';
import type { LlmToolDefinition } from './foundryClient.js';
import { requireRoadmapEvidence } from './sourceReader.js';
import { dialogueRequestText, dialogueTurnMode, isDiscussionOnlyTurn, requestsWrittenContent } from './dialoguePolicy.js';
import { extractLinks } from './linkFinder.js';
import type { ConversationMessage } from '../types/aiContext.js';
import { failedToolResult } from './chatFailures.js';

const formats = ['quick-blog', 'article', 'newsletter', 'linkedin', 'bluesky', 'podcast', 'weekly', 'slack'] as const;
type Format = typeof formats[number];
export const CHAT_DRAFT_TOOL = 'draft_public_content';
export const chatDraftTool: LlmToolDefinition = { type: 'function', function: {
  name: CHAT_DRAFT_TOOL,
  description: 'Ask the specialist to author public copy; returns a turn-local draft reference, not a save. Read the selected item by ID. For a Discover website, then fetch its article URL with fetch_web_page(fullDocument:true) and pass that URL. For a Spark use read_sparks; for other saved sources read a complete version. Use "open" for a supplied episode transcript. For original user ideas quote their actual substantive wording in userMaterial, not the instruction to write. Never pass a composed post or search snippets as evidence.',
  parameters: { type: 'object', additionalProperties: false, properties: {
    format: { type: 'string', enum: formats }, instruction: { type: 'string' },
    sources: { type: 'array', items: { type: 'string' } }, userMaterial: { type: 'string' },
  }, required: ['format', 'instruction', 'sources'] },
} };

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
  if (/\bnewsletter\b/i.test(text)) return 'newsletter';
  if (/\b(?:quick take|quick (?:blog |opinion )?post)\b/i.test(text)) return 'quick-blog';
  if (/\b(?:bluesky|bsky|tweet)\b/i.test(text)) return 'bluesky';
  if (/\blinkedin\b/i.test(text)) return 'linkedin';
  if (/\bweekly (?:digest|roundup|round-up)\b/i.test(text)) return 'weekly';
  if (/\b(?:blog|article|op-ed)\b/i.test(text)) return 'article';
  return undefined;
}

const COMMISSION = /(?:^|[;,:.!?]\s+|\b(?:then|now|just)\s+)(?:(?:yes|ok|okay)[, ]+)?(?:(?:please|can you|could you|would you|will you|i want you to|i need you to)\s+)*(?:write|draft|redraft|rewrite|produce|generate|compose|create|shorten|expand|tighten|rework|rephrase|finish|revise|edit)\b/i;
const NO_DRAFT = /\b(?:don['’]?t|do not|never)\s+(?:write|draft|redraft|rewrite|generate|create|compose)\b|^draft (?:failed|failure|status|is|was|has)\b/i;
const QUESTION = /^(?:what|which|when|where|who|why|how|is|are|was|were|has|have|should|does|did|do(?! (?:it|that|this|not)\b)|(?:can|could|would|will)(?! you\b))\b/i;
const EXPLANATION = /^(?:please )?(?:(?:can|could|would|will) you )?(?:please )?(?:explain|compare|tell me|show me|check|see|confirm|find out|clarify)\b/i;
const ACTION = /(?:^|\b(?:and|then)\s+)(?:(?:can|could|would|will) you )?(?:please )?(?:fix|correct|apply|update|save|amend|replace|insert|add|append|integrate|edit|write|rewrite|draft|publish|send|schedule)\b/i;

/** Don't borrow a verb or destination from a question when a separate instruction follows it. */
function actionRequest(message: string): string | null {
  const text = dialogueRequestText(message).replace(/\n*\(Requested action[^)]*\)\s*$/i, '').trim();
  if (NO_DRAFT.test(text)) return null;
  const sentences = text.split(/[.!?]\s+/);
  const instructions = sentences.filter(sentence => {
    if (QUESTION.test(sentence) || /^if\b.*\?$/i.test(sentence)) return false;
    if (!EXPLANATION.test(sentence)) return true;
    return ACTION.test(sentence) && !/\b(?:if|whether|what|why|how|which)\b/i.test(sentence);
  });
  if (instructions.length === sentences.length) return text;
  return instructions.some(sentence => ACTION.test(sentence) || COMMISSION.test(sentence)) ? instructions.join('. ') : null;
}

export function requestsPublicDraft(message: string, history: ConversationMessage[], editorialContext: boolean): boolean {
  const text = actionRequest(message);
  if (text === null) return false;
  const previous = history.at(-1);
  if (/^(?:yes|yep|ok|okay|do it|go ahead)(?:,? please)?[.!\s]*$/i.test(text)) {
    return previous?.role === 'assistant' && /\b(?:shall I|I can|would you like me to)\s+(?:draft|write|rewrite|compose|generate)\b/i.test(previous.content)
      && !!(editorialContext || publicFormat(previous.content));
  }
  if (!COMMISSION.test(text)) return false;
  return editorialContext || !!publicFormat(text) || /\b(?:social (?:post|copy)|blogpost)\b/i.test(text)
    || /\b(?:it|that|this|the draft)\b/i.test(text) && !!previous && !!publicFormat(previous.content);
}

/** An editorial persona or an open article is not itself a request to write. */
export function draftDiscussion(message: string, history: ConversationMessage[]): boolean {
  const text = actionRequest(message);
  if (text === null) return true;
  if (requestsPublicDraft(message, history, true) || /\(Requested action — (?:draft|note):/i.test(message)) return false;
  if (/\b(?:don['’]?t|do not|never)\s+(?:edit|change|update|save|overwrite)\b/i.test(text)) return true;
  if (/^(?:yes|yep|ok|okay|do it|go ahead)(?:,? please)?[.!\s]*$/i.test(text)) {
    const previous = history.at(-1);
    return previous?.role === 'assistant' && /\b(?:shall I|I can|would you like me to)\s+(?:re-?)?(?:read|check|inspect|verify|look)\b/i.test(previous.content);
  }
  if (/^do (?:it|that|this)\b/i.test(text) || ACTION.test(text)) return false;
  const mode = dialogueTurnMode(history, message);
  if (isDiscussionOnlyTurn(history, message) || mode === 'explore') return true;
  if (mode === 'deliver' || requestsWrittenContent(message)) return false;
  return /\?\s*$/.test(text);
}

function quotedMaterial(passage: string, turns: readonly string[]): boolean {
  const quote = passage.trim();
  if (!/\p{L}/u.test(quote.replace(/https?:\/\/\S+/g, '')) || COMMISSION.test(quote)) return false;
  return turns.some(turn => turn.includes(quote) && (!COMMISSION.test(turn) || turn.split(/(?:\r?\n|[;:!?]|\.(?=\s|$))+/).some(part => {
    if (!COMMISSION.test(part.trim())) return part.includes(quote.replace(/[.!?]$/, ''));
    const subject = /\b(?:about|based on|using (?:this|my) idea)\s+(.+)/i.exec(part)?.[1];
    return !!subject && subject.includes(quote);
  })));
}

interface Source { text: string; url?: string; roadmapItemId?: string; outputVersion?: number; noteUpdatedAt?: string }
const obj = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;

export class DraftSourceError extends ValidationError {
  constructor(readonly key: string | undefined, message = 'The original has not been read in full.') {
    super(message);
  }
}

export type DraftRead = {
  name: 'read_knowledge_record' | 'read_output' | 'read_sparks' | 'fetch_web_page';
  args: Record<string, unknown>;
};

/** Source handles and draft handles never leave this turn or survive a change of retrieval scope. */
export class ChatContentDrafts {
  private readonly sources = new Map<string, Source>();
  private readonly articleUrls = new Map<string, string>();
  private readonly pages = new Map<string, { version: string; next: number; total: number; text: string }>();
  private readonly continuations = new Map<string, DraftRead>();
  private readonly attempted = new Set<string>();
  private readonly drafts = new Map<string, { copy: string; format: Format; originals: Map<string, Source> }>();

  // Keep attempted identities for the whole turn: a scope change cannot grant a second automatic attempt.
  clear(): void { this.sources.clear(); this.articleUrls.clear(); this.pages.clear(); this.continuations.clear(); this.drafts.clear(); }
  add(key: string, text: string): void { if (text.trim()) this.sources.set(key, { text }); }
  /** Only a user-selected original or the continuation of an actual read can trigger automatic recovery. */
  recoveryRead(key: string, request: string, selected?: { id: string; type: string }): DraftRead | undefined {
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
      if (record?.extractionState === 'complete' && Array.isArray(row.issues) && !row.issues.length && typeof record.version === 'string'
        && typeof record.content === 'string' && typeof record.startOffset === 'number' && typeof record.endOffset === 'number' && typeof record.totalChars === 'number') {
        const url = obj(record.locator)?.externalUrl;
        const outputVersion = obj(record.fields)?.version;
        this.page(args.id, record.version, record.content, record.startOffset, record.endOffset, record.totalChars, record.nextCursor === null,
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

  async author(args: Record<string, unknown>, context: { request: string; userText: string[]; guidance: string; tokens: number; signal?: AbortSignal | undefined; selectedSourceId?: string },
    write = createContentDraft, critique = critiqueContentDraft): Promise<{ draftRef: string }> {
    const format = formats.find(value => value === args.format);
    if (!format || !Array.isArray(args.sources) || typeof args.instruction !== 'string' || !args.instruction.trim()) {
      throw new ValidationError('Specify a public draft format, the commission and source references.');
    }
    const keys = args.sources.map((key: unknown) => {
      if (typeof key !== 'string' || !key) throw new DraftSourceError(undefined);
      return this.articleUrls.get(key) ?? key;
    });
    const originals = new Map<string, Source>();
    const sources: Source[] = keys.map(key => {
      const source = this.sources.get(key);
      if (!source) throw new DraftSourceError(key);
      requireRoadmapEvidence(source.url ?? null, source.roadmapItemId);
      originals.set(key, source);
      return source;
    });
    const supplied = args.userMaterial;
    if (supplied !== undefined && supplied !== '' && (typeof supplied !== 'string' || !quotedMaterial(supplied, context.userText))) {
      throw new ValidationError('Quote the user’s substantive source material, not the writing instruction.');
    }
    if (!sources.length && !(typeof supplied === 'string' && supplied.replace(/https?:\/\/\S+/g, '').trim())) {
      throw new ValidationError('There is no readable source or original user material for the draft.');
    }
    const selected = new Set<Source>();
    if (context.selectedSourceId) {
      const required = this.articleUrls.get(context.selectedSourceId) ?? context.selectedSourceId;
      const source = sources[keys.indexOf(required)];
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
    if (sources.reduce((total, source) => total + source.text.length, typeof supplied === 'string' ? supplied.length : 0) > AI_DRAFT_SOURCE_MAX_CHARS) {
      throw new ValidationError('The selected originals exceed the draft context.', { sources: 'too_long' });
    }
    const brief: DraftBrief = { formats: [format], tokens: context.tokens, signal: context.signal,
      requirements: [JSON.stringify({ format }), context.guidance].filter(Boolean).join('\n'),
      evidence: { request: context.request, commission: args.instruction,
        sources: sources.map(source => selected.has(source) ? { ...source, selected: true } : source), userMaterial: supplied } };
    const copy = await authorReviewedDraft(brief, write, critique);
    const draftRef = `[[draft:${randomUUID()}]]`;
    this.drafts.set(draftRef, { copy, format, originals });
    return { draftRef };
  }

  resolve(ref: string): string | undefined { return this.drafts.get(ref.trim())?.copy; }
  ownerOf(args: Record<string, unknown>): 'calliope' | 'echo' {
    const raw = JSON.stringify(args);
    return [...this.drafts].some(([ref, draft]) => draft.format === 'podcast' && raw.includes(ref)) ? 'echo' : 'calliope';
  }
  get size(): number { return this.drafts.size; }
  materialize(name: string, args: Record<string, unknown>, required: boolean): Record<string, unknown> {
    const replace = (value: unknown): unknown => {
      if (typeof value !== 'string' || !value.trim()) return value;
      const copy = this.resolve(value);
      if (copy !== undefined) return copy;
      if (required || value.includes('[[draft:')) throw new ValidationError('Use the exact draftRef from draft_public_content, not rewritten or unreviewed copy.');
      return value;
    };
    if (['create_note_draft', 'save_output', 'update_note'].includes(name) && 'content' in args) {
      const content = replace(args.content);
      const draft = typeof args.content === 'string' ? this.drafts.get(args.content.trim()) : undefined;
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
