/**
 * ai/contextManifest.ts — what each chat turn sends the model, by context layer
 * (docs/specs/athena-context-management.md). Blocks are labelled where they are assembled and returned
 * unchanged, so measuring never alters the request. Tokens are counted off the request path and the
 * summary is saved on the turn trace as `context.manifest`. The manifest only measures: under context selection the
 * budgets are enforced where the request is assembled, and the summary records that they were.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { ConversationMessage } from '../types/aiContext.js';
import type { TokenUsage } from './aiUsage.js';
import type { LlmContentPart, LlmMessage, LlmToolDefinition } from './foundryClient.js';
import { IMAGE_TOKENS, textTokens } from './knowledge/reviewContext.js';

export const CONTEXT_LAYERS = ['core', 'situational', 'tools', 'memory', 'working', 'history', 'page'] as const;
export type ContextLayer = typeof CONTEXT_LAYERS[number];
/** The user's own message is measured but has no budget. */
export type ContextItemLayer = ContextLayer | 'message';
/** Where a block sits in the request. */
export type ContextPlacement = 'system' | 'lessons' | 'history' | 'dialogue' | 'working' | 'user' | 'turn' | 'tools';

/** Layer budgets in o200k tokens, enforced under context selection (docs/specs/athena-context-management.md §8). */
export const CONTEXT_LAYER_BUDGETS: Readonly<Record<ContextLayer, number>> = {
  core: 4_000, situational: 3_000, tools: 6_000, memory: 2_000, working: 1_000, history: 8_000, page: 12_000,
};
/** A full document review gets a larger page allowance. */
export const DOCUMENT_REVIEW_PAGE_BUDGET = 30_000;

/** Text is tokenised in slices with a yield between them, so a large request never holds the event loop. */
const COUNT_SLICE_CHARS = 16_000;
/** A slice is cut at whitespace, but no earlier than this. */
const COUNT_SLICE_MIN_CHARS = 8_000;
const SPACE = 0x20;
const NEWLINE = 0x0a;
const LOW_SURROGATE_FIRST = 0xdc00;
const LOW_SURROGATE_LAST = 0xdfff;

interface ContextItem {
  layer: ContextItemLayer; source: string; placement: ContextPlacement; round: number;
  detail?: string; chars: number; images: number; tokens: number;
  /** The model call from which this item was no longer sent: an earlier tool result replaced by a placeholder. */
  withdrawn?: number;
}

interface RoundRecord {
  round: number; messages: number; added: number; tools: number; schema: ContextItem | undefined; usage: TokenUsage | undefined;
}

export interface ContextLayerSize { tokens: number; budget: number; over: boolean }

export interface ContextManifestItem {
  layer: ContextItemLayer; source: string; placement: ContextPlacement; round: number; detail?: string;
  count: number; chars: number; images: number; tokens: number;
}

export interface ContextManifestRound {
  round: number;
  /** Messages in the request, and how many were added since the previous model call. */
  messages: number; added: number;
  tools: number; schemaTokens: number;
  /** Our o200k count of this request; the provider's own count follows when it reported one. */
  estimatedTokens: number;
  provider: { promptTokens: number; cachedTokens: number; completionTokens: number; reasoningTokens: number } | null;
}

export interface ContextManifestSummary {
  version: 1;
  /** False when a block could not be counted or the request was not fully labelled. */
  complete: boolean;
  /**
   * Whether the turn ran under context selection, which leaves optional content out to keep within the budgets;
   * content that is never left out can still exceed them.
   */
  enforced: boolean;
  documentReview: boolean;
  budgets: Record<ContextLayer, number>;
  /** Sizes in the turn's last model call, which holds every message of the turn (ai/toolResultBudget.ts may have
   * replaced earlier tool results by placeholders). */
  layers: Record<ContextLayer, ContextLayerSize>;
  overBudget: ContextLayer[];
  messageTokens: number;
  totalTokens: number;
  items: ContextManifestItem[];
  rounds: ContextManifestRound[];
}

/** Records a block and returns it unchanged; '' and undefined are passed through unrecorded. */
export type ContextTagger = <T extends string | undefined>(layer: ContextItemLayer, source: string, text: T, placement?: ContextPlacement) => T;

/** A labelled part of a block that is assembled in one place and sent from another. */
export interface ContextPart { layer: ContextItemLayer; source: string; text: string }

function sliceEnd(text: string, start: number): number {
  const limit = start + COUNT_SLICE_CHARS;
  if (limit >= text.length) return text.length;
  // The tokeniser splits before whitespace anyway, so cutting there keeps the count of the whole.
  for (let at = limit; at > start + COUNT_SLICE_MIN_CHARS; at--) {
    const code = text.charCodeAt(at);
    if (code === SPACE || code === NEWLINE) return at;
  }
  const code = text.charCodeAt(limit);
  return code >= LOW_SURROGATE_FIRST && code <= LOW_SURROGATE_LAST ? limit - 1 : limit;
}

async function countTokens(text: string): Promise<number> {
  let tokens = 0;
  for (let start = 0; start < text.length;) {
    if (start > 0) await new Promise<void>(resolve => { setImmediate(resolve); });
    const end = sliceEnd(text, start);
    tokens += textTokens(text.slice(start, end));
    start = end;
  }
  return tokens;
}

function contentText(content: string | LlmContentPart[] | null): { text: string; images: number } {
  if (content === null) return { text: '', images: 0 };
  if (typeof content === 'string') return { text: content, images: 0 };
  return {
    text: content.map(part => (part.type === 'text' ? part.text : '')).filter(text => text !== '').join('\n'),
    images: content.filter(part => part.type === 'image_url').length,
  };
}

export class ContextManifest {
  private readonly items: ContextItem[] = [];
  private readonly rounds: RoundRecord[] = [];
  private readonly pending: Array<{ item: ContextItem; text: string }> = [];
  private readonly historySources = new WeakMap<ConversationMessage, string>();
  private readonly schemaItems = new Map<string, ContextItem>();
  private readonly toolNames = new Map<string, string>();
  /** Each tool result as last sent, so a later call that sends a placeholder instead is noticed. */
  private readonly toolResults = new Map<string, { item: ContextItem | undefined; content: string }>();
  private draining: Promise<void> | undefined;
  private round = 1;
  /** Messages already labelled; anything after them was added during the turn's tool rounds. */
  private labelled: number | undefined;
  private lessonsRecorded = false;
  private documentReview = false;
  private enforced = false;
  private incomplete = false;

  get modelCalls(): number { return this.rounds.length; }

  add(layer: ContextItemLayer, source: string, text: string, placement: ContextPlacement,
    extra: { detail?: string | undefined; images?: number } = {}): ContextItem | undefined {
    const images = extra.images ?? 0;
    if (text === '' && images === 0) return undefined;
    const item: ContextItem = { layer, source, placement, round: this.round, chars: text.length, images,
      tokens: images * IMAGE_TOKENS, ...(extra.detail !== undefined && { detail: extra.detail }) };
    this.items.push(item);
    this.count(item, text);
    return item;
  }

  /** Labels history turns that are not ordinary earlier messages, such as a linked script brief. */
  labelHistory(messages: readonly ConversationMessage[], source: string): void {
    for (const message of messages) this.historySources.set(message, source);
  }

  /** `sent` maps one-to-one onto `original`; labels come from the originals, sizes from what is sent. */
  addHistory(original: readonly ConversationMessage[], sent: readonly ConversationMessage[]): void {
    sent.forEach((message, index) => {
      const from = original[index];
      const source = (from && this.historySources.get(from)) ?? (message.role === 'system' ? 'rolling-summary' : 'earlier-messages');
      this.add('history', source, message.content, 'history');
    });
  }

  /** The assembled messages are labelled; later messages are labelled from their role at each model call. */
  setBaseMessages(count: number): void { this.labelled = count; }

  setDocumentReview(value: boolean): void { this.documentReview = value; }

  setEnforced(value: boolean): void { this.enforced = value; }

  /** The agent's rules, saved memory and lessons are added to every chat call; they are recorded once. */
  recordLessons(feature: string, block: string): void {
    if (this.lessonsRecorded || feature !== 'chat' || block === '') return;
    this.lessonsRecorded = true;
    this.add('memory', 'agent-lessons', block, 'lessons');
  }

  /** Called immediately before each main model call with the exact messages and tools it sends. */
  snapshotRound(messages: readonly LlmMessage[], tools: readonly LlmToolDefinition[]): void {
    this.round = this.rounds.length + 1;
    if (this.labelled === undefined) {
      this.incomplete = true;
      this.labelled = messages.length;
    }
    const added = Math.max(0, messages.length - this.labelled);
    for (const message of messages.slice(0, this.labelled)) {
      const sent = message.role === 'tool' ? this.toolResults.get(message.tool_call_id) : undefined;
      if (message.role !== 'tool' || sent === undefined || sent.content === message.content) continue;
      if (sent.item !== undefined) {
        sent.item.withdrawn = this.round;
        sent.item.source = 'replaced-tool-results';
      }
      this.addMessage(message, 'tool-result-placeholders');
    }
    for (const message of messages.slice(this.labelled)) this.addMessage(message);
    this.labelled = messages.length;
    this.rounds.push({ round: this.round, messages: messages.length, added, tools: tools.length, schema: this.schemaItem(tools), usage: undefined });
  }

  /** The provider's own count for the latest model call, when it reported one. */
  recordUsage(usage: TokenUsage | undefined): void {
    const round = this.rounds.at(-1);
    if (round !== undefined && usage?.known === true) round.usage = usage;
  }

  async settled(): Promise<void> {
    while (this.draining !== undefined) await this.draining;
  }

  summary(): ContextManifestSummary {
    const budgets: Record<ContextLayer, number> = { ...CONTEXT_LAYER_BUDGETS, ...(this.documentReview && { page: DOCUMENT_REVIEW_PAGE_BUDGET }) };
    const tokens = Object.fromEntries(CONTEXT_LAYERS.map(layer => [layer, 0])) as Record<ContextLayer, number>;
    let messageTokens = 0;
    for (const item of this.items) {
      if (item.withdrawn !== undefined) continue;
      if (item.layer === 'message') messageTokens += item.tokens;
      else tokens[item.layer] += item.tokens;
    }
    tokens.tools += this.rounds.at(-1)?.schema?.tokens ?? 0;
    const layers = Object.fromEntries(CONTEXT_LAYERS.map(layer =>
      [layer, { tokens: tokens[layer], budget: budgets[layer], over: tokens[layer] > budgets[layer] }])) as Record<ContextLayer, ContextLayerSize>;
    const merged = new Map<string, ContextManifestItem>();
    for (const item of this.items) {
      const key = JSON.stringify([item.layer, item.source, item.placement, item.round, item.detail ?? null]);
      const row = merged.get(key);
      if (row === undefined) {
        merged.set(key, { layer: item.layer, source: item.source, placement: item.placement, round: item.round,
          ...(item.detail !== undefined && { detail: item.detail }), count: 1, chars: item.chars, images: item.images, tokens: item.tokens });
      } else {
        row.count++;
        row.chars += item.chars;
        row.images += item.images;
        row.tokens += item.tokens;
      }
    }
    return {
      version: 1,
      complete: !this.incomplete,
      enforced: this.enforced,
      documentReview: this.documentReview,
      budgets,
      layers,
      overBudget: CONTEXT_LAYERS.filter(layer => layers[layer].over),
      messageTokens,
      totalTokens: CONTEXT_LAYERS.reduce((total, layer) => total + tokens[layer], messageTokens),
      items: [...merged.values()],
      rounds: this.rounds.map(round => ({
        round: round.round, messages: round.messages, added: round.added, tools: round.tools,
        schemaTokens: round.schema?.tokens ?? 0,
        estimatedTokens: this.items.filter(item => item.round <= round.round && (item.withdrawn === undefined || item.withdrawn > round.round))
          .reduce((total, item) => total + item.tokens, 0) + (round.schema?.tokens ?? 0),
        provider: round.usage === undefined ? null : {
          promptTokens: round.usage.promptTokens, cachedTokens: round.usage.cachedTokens,
          completionTokens: round.usage.completionTokens, reasoningTokens: round.usage.reasoningTokens,
        },
      })),
    };
  }

  private addMessage(message: LlmMessage, toolSource = 'tool-results'): void {
    if (message.role === 'tool') {
      const item = this.add('page', toolSource, message.content, 'turn', { detail: this.toolNames.get(message.tool_call_id) });
      this.toolResults.set(message.tool_call_id, { item, content: message.content });
      return;
    }
    if (message.role === 'assistant') {
      const calls = message.tool_calls ?? [];
      for (const call of calls) this.toolNames.set(call.id, call.function.name);
      if (calls.length > 0) this.add('page', 'tool-calls', `${message.content ?? ''}${JSON.stringify(calls)}`, 'turn');
      else this.add('history', 'held-replies', message.content ?? '', 'turn');
      return;
    }
    const { text, images } = contentText(message.content);
    if (images > 0) this.add('page', 'screen-images', text, 'turn', { images });
    else this.add('situational', 'runtime-notices', text, 'turn');
  }

  /** Tool definitions are counted once per distinct tool set. */
  private schemaItem(tools: readonly LlmToolDefinition[]): ContextItem | undefined {
    if (tools.length === 0) return undefined;
    const key = tools.map(tool => tool.function.name).join('\n');
    let item = this.schemaItems.get(key);
    if (item === undefined) {
      const text = JSON.stringify(tools);
      item = { layer: 'tools', source: 'tool-schemas', placement: 'tools', round: this.round, chars: text.length, images: 0, tokens: 0 };
      this.schemaItems.set(key, item);
      this.count(item, text);
    }
    return item;
  }

  private count(item: ContextItem, text: string): void {
    if (text === '') return;
    this.pending.push({ item, text });
    this.draining ??= this.drain();
  }

  private async drain(): Promise<void> {
    try {
      // Counting starts after the current step, so it never delays assembling or sending the request.
      await new Promise<void>(resolve => { setImmediate(resolve); });
      for (let next = this.pending.shift(); next !== undefined; next = this.pending.shift()) {
        try { next.item.tokens += await countTokens(next.text); }
        catch { this.incomplete = true; }
      }
    } finally {
      this.draining = undefined;
    }
  }
}

/** A tagger for `manifest`, or a passthrough when the turn is not measured. */
export function contextTagger(manifest: ContextManifest | undefined): ContextTagger {
  return (layer, source, text, placement = 'system') => {
    if (manifest !== undefined && typeof text === 'string') manifest.add(layer, source, text, placement);
    return text;
  };
}

const activeManifest = new AsyncLocalStorage<ContextManifest>();

export function withContextManifest<T>(manifest: ContextManifest, run: () => Promise<T>): Promise<T> {
  return activeManifest.run(manifest, run);
}

export function currentContextManifest(): ContextManifest | undefined {
  return activeManifest.getStore();
}
