import { randomUUID } from 'node:crypto';
import { createContentDraft, reviewContentDraft, type DraftBrief } from '../agents/workforce/contentDraft.js';
import { roadmapItemId } from '../integrations/discovery/feedReader.js';
import { ValidationError } from '../types/errors.js';
import type { LlmToolDefinition } from './foundryClient.js';
import { requireRoadmapEvidence } from './sourceReader.js';
import { dialogueRequestText } from './dialoguePolicy.js';
import { extractLinks } from './linkFinder.js';
import type { ConversationMessage } from '../types/aiContext.js';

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
export function requestsPublicDraft(message: string, history: ConversationMessage[], editorialContext: boolean): boolean {
  const text = dialogueRequestText(message).replace(/\n*\(Requested action[^)]*\)\s*$/i, '').trim();
  const previous = history.at(-1);
  if (/^draft (?:failed|failure|status|is|was|has)\b/i.test(text)) return false;
  if (/^(?:yes|yep|ok|okay|do it|go ahead)(?:,? please)?[.!\s]*$/i.test(text)) {
    return previous?.role === 'assistant' && /\b(?:shall I|I can|would you like me to)\s+(?:draft|write|rewrite|compose|generate)\b/i.test(previous.content)
      && !!(editorialContext || publicFormat(previous.content));
  }
  if (!COMMISSION.test(text) || /\b(?:don['’]t|do not|never)\s+(?:write|draft|rewrite|generate|create)\b/i.test(text)) return false;
  return editorialContext || !!publicFormat(text) || /\b(?:social (?:post|copy)|blogpost)\b/i.test(text)
    || /\b(?:it|that|this|the draft)\b/i.test(text) && !!previous && !!publicFormat(previous.content);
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
const MAX_SOURCE_CHARS = 120_000;
const obj = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;

/** Source handles and draft handles never leave this turn or survive a change of retrieval scope. */
export class ChatContentDrafts {
  private readonly sources = new Map<string, Source>();
  private readonly articleUrls = new Map<string, string>();
  private readonly pages = new Map<string, { version: string; next: number; total: number; text: string }>();
  private readonly drafts = new Map<string, { copy: string; format: Format; originals: Map<string, Source> }>();

  clear(): void { this.sources.clear(); this.articleUrls.clear(); this.pages.clear(); this.drafts.clear(); }
  add(key: string, text: string): void { if (text.trim()) this.sources.set(key, { text }); }
  private page(key: string, version: string, text: string, start: number, end: number, total: number, last: boolean, metadata: Omit<Source, 'text'>): void {
    const previous = this.pages.get(key);
    this.sources.delete(key);
    this.pages.delete(key);
    if (!text || total > MAX_SOURCE_CHARS || end - start !== text.length || start < 0 || end > total || last !== (end === total)) return;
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
      if (typeof key === 'string') { this.sources.delete(key); this.pages.delete(key); this.articleUrls.delete(key); }
    };
    if (!row || row.error || row.partial === true) { discard(); return; }
    if (name === 'fetch_web_page' && row.success === true && typeof row.url === 'string' && typeof row.content === 'string' && row.content.trim()) {
      if (row.truncated !== false) { discard(); return; }
      this.sources.set(row.url, { text: row.content, url: row.url, ...(typeof row.roadmapItemId === 'string' && { roadmapItemId: row.roadmapItemId }) });
    } else if (name === 'read_knowledge_record' && (row.status === 'ok' || row.status === 'partial') && typeof args.id === 'string') {
      const record = obj(row.record);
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
      } else discard();
    } else if (name === 'read_output' && typeof row.id === 'string' && typeof row.content === 'string' && typeof row.version === 'number'
      && typeof row.offset === 'number' && typeof row.totalChars === 'number' && (typeof row.nextOffset === 'number' || row.nextOffset === null)) {
      this.page(row.id, String(row.version), row.content, row.offset, row.nextOffset ?? row.totalChars, row.totalChars, row.nextOffset === null, { outputVersion: row.version });
    } else if (name === 'read_sparks' && Array.isArray(row.sparks)) {
      if (typeof key === 'string' && !row.sparks.some(value => obj(value)?.id === key)) discard();
      const offset = args.offset ?? 0;
      for (const value of row.sparks) {
        const spark = obj(value);
        if (typeof spark?.id !== 'string' || typeof spark.body !== 'string' || typeof spark.version !== 'string'
          || typeof spark.totalChars !== 'number' || typeof offset !== 'number') continue;
        this.page(spark.id, spark.version, spark.body, offset, offset + spark.body.length, spark.totalChars, spark.nextOffset === null, {});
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
    write = createContentDraft, review = reviewContentDraft): Promise<{ draftRef: string }> {
    const format = formats.find(value => value === args.format);
    if (!format || !Array.isArray(args.sources) || typeof args.instruction !== 'string' || !args.instruction.trim()) {
      throw new ValidationError('Specify a public draft format, the commission and source references.');
    }
    const sources: Source[] = args.sources.map((key: unknown) => {
      const source = typeof key === 'string' ? this.sources.get(key) : undefined;
      if (!source) throw new ValidationError('A selected source has not been read in full in this scope. Read the original before drafting.');
      requireRoadmapEvidence(source.url ?? null, source.roadmapItemId);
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
      const source = sources[args.sources.indexOf(required)];
      if (!source) throw new ValidationError('Read the selected item by ID and include its original text or identified article URL before drafting.');
      selected.add(source);
    }
    for (const link of draftSourceUrls(context.request)) {
      const id = roadmapItemId(link);
      const source = sources.find(item => id ? item.roadmapItemId === id : item.url === link);
      if (!source) throw new ValidationError(id ? `Read the selected roadmap item ${id} before authoring.`
        : 'Read the linked source before drafting; a different original is not a substitute.');
      selected.add(source);
    }
    if (sources.reduce((total, source) => total + source.text.length, typeof supplied === 'string' ? supplied.length : 0) > MAX_SOURCE_CHARS) {
      throw new ValidationError('The selected originals exceed the draft context. Narrow the source selection; no evidence was silently omitted.');
    }
    const brief: DraftBrief = { formats: [format], tokens: context.tokens, signal: context.signal,
      requirements: `Return only the requested reader-facing copy in the requested formatting. Where sources are marked selected, they are the commissioned subject; other sources are supporting material. The coordinator will put the copy in the chosen destination.\n${context.guidance}`,
      evidence: { request: context.request, commission: args.instruction,
        sources: sources.map(source => selected.has(source) ? { ...source, selected: true } : source), userMaterial: supplied } };
    const copy = await review(brief, await write(brief));
    const draftRef = `[[draft:${randomUUID()}]]`;
    this.drafts.set(draftRef, { copy, format, originals: new Map(args.sources.map((key: string) => [key, this.sources.get(key)!])) });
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
      ...(Array.isArray(args.cards) && { cards: args.cards.map(value => {
        const card = obj(value);
        return card ? { ...card, ...('title' in card && { title: replace(card.title) }), ...('synopsis' in card && { synopsis: replace(card.synopsis) }),
          ...(Array.isArray(card.bullets) && { bullets: card.bullets.map(replace) }) } : value;
      }) }) };
    return args;
  }
}
