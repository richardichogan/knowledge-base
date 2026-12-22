/**
 * ai/toolResultBudget.ts — keeps the tool results a chat turn resends within the page layer's budget
 * (docs/specs/athena-context-management.md §4 layer 7, §5 item 4 and §8). The model sees every result in full in the
 * call after it arrives. In later calls, while the turn's results are over the budget, earlier results of tools that
 * return the same content when called again are sent as a placeholder naming the tool and its arguments: a result
 * repeated by a later identical call first, then search results, then other reads, oldest first. A replaced result
 * stays replaced, so the request changes only where it must, and a result the model asked for again after it was
 * replaced is kept for the rest of the turn, so two reads never take turns displacing each other. Write receipts,
 * whole-document and structured reads, small results and tools not listed as re-readable are never replaced. The
 * placeholder wording is `chat-tool-result-placeholder`; without it, nothing is replaced. Only the copy sent to the
 * model changes: the turn's own messages, which the draft reviews and the link guard read, keep every result.
 */
import type { LlmMessage } from './foundryClient.js';
import { textTokens } from './knowledge/reviewContext.js';

/** A result smaller than this is kept: its placeholder would save little. */
export const MIN_REPLACED_TOKENS = 400;

export interface ToolResultBudgetOptions {
  /** chat-tool-result-placeholder, with {{tool}} and {{tokens}} placeholders. */
  wording: string | undefined;
  /** Tools whose result can be read again by calling them with the same arguments. */
  restorable: ReadonlySet<string>;
  /** Restorable tools that return search hits; their results go before other reads. */
  searches: ReadonlySet<string>;
  /** Calls whose results are never replaced, such as whole-document and structured reads. The loop adds to it. */
  kept: ReadonlySet<string>;
}

export type ReplacedReason = 'repeated' | 'search' | 'read';

export interface ReplacedToolResult { callId: string; name: string; tokens: number; reason: ReplacedReason }

export interface ToolResultFit {
  /** The messages to send: the turn's own array when no result is replaced. */
  sent: LlmMessage[];
  /** Results replaced for the first time in this call. */
  replaced: ReplacedToolResult[];
  /** Tokens of the turn's tool results as sent, before and after this call's replacements. */
  before: number;
  after: number;
}

interface Call { name: string; args: unknown; key: string }

/** JSON with sorted keys, so two calls with the same arguments in a different order match. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function parsedArguments(argumentsJson: string): unknown {
  try {
    return JSON.parse(argumentsJson) as unknown;
  } catch {
    return argumentsJson;
  }
}

const RANK: Readonly<Record<ReplacedReason, number>> = { repeated: 0, search: 1, read: 2 };

export class ToolResultBudget {
  private readonly tokens = new Map<string, number>();
  private readonly placeholders = new Map<string, { content: string; tokens: number }>();
  private readonly replaced = new Set<string>();
  /** For each call's tool and arguments, the message count when a result of it was last replaced. */
  private readonly replacedAt = new Map<string, number>();
  private readonly pinned = new Set<string>();

  constructor(private readonly options: ToolResultBudgetOptions) {}

  /** The messages to send in the next model call, with the turn's tool results within `budget` tokens where they can be. */
  fit(messages: LlmMessage[], budget: number): ToolResultFit {
    const { wording, restorable, searches, kept } = this.options;
    if (wording === undefined || wording.trim() === '') return { sent: messages, replaced: [], before: 0, after: 0 };
    const calls = new Map<string, Call>();
    // Results after the latest call message have not been seen by the model yet.
    let latestCalls = -1;
    messages.forEach((message, index) => {
      if (message.role !== 'assistant' || message.tool_calls === undefined || message.tool_calls.length === 0) return;
      latestCalls = index;
      for (const call of message.tool_calls) {
        const args = parsedArguments(call.function.arguments);
        calls.set(call.id, { name: call.function.name, args, key: `${call.function.name}\n${canonical(args)}` });
      }
    });
    const results = messages.flatMap((message, index) => (message.role === 'tool'
      ? [{ index, id: message.tool_call_id, content: message.content, call: calls.get(message.tool_call_id) }] : []));
    for (const result of results) {
      const at = result.call === undefined ? undefined : this.replacedAt.get(result.call.key);
      if (at !== undefined && result.index >= at && !this.replaced.has(result.id)) this.pinned.add(result.id);
    }
    const size = (id: string, content: string): number => {
      let tokens = this.tokens.get(id);
      if (tokens === undefined) {
        tokens = textTokens(content);
        this.tokens.set(id, tokens);
      }
      return tokens;
    };
    let total = results.reduce((sum, result) => sum + (this.replaced.has(result.id)
      ? this.placeholders.get(result.id)!.tokens : size(result.id, result.content)), 0);
    const before = total;
    const replaced: ReplacedToolResult[] = [];
    if (total > budget) {
      const latestByKey = new Map<string, number>();
      for (const result of results) if (result.call !== undefined) latestByKey.set(result.call.key, result.index);
      const candidates = results.flatMap(result => {
        const { call } = result;
        if (call === undefined || result.index > latestCalls || this.replaced.has(result.id) || this.pinned.has(result.id)
          || kept.has(result.id) || !restorable.has(call.name) || size(result.id, result.content) < MIN_REPLACED_TOKENS) return [];
        const reason: ReplacedReason = latestByKey.get(call.key)! > result.index ? 'repeated' : searches.has(call.name) ? 'search' : 'read';
        return [{ ...result, call, reason }];
      }).sort((a, b) => RANK[a.reason] - RANK[b.reason] || a.index - b.index);
      for (const candidate of candidates) {
        if (total <= budget) break;
        const tokens = size(candidate.id, candidate.content);
        const placeholder = this.placeholder(candidate.id, candidate.call, tokens, wording);
        if (placeholder.tokens >= tokens) continue;
        this.replaced.add(candidate.id);
        this.replacedAt.set(candidate.call.key, messages.length);
        total -= tokens - placeholder.tokens;
        replaced.push({ callId: candidate.id, name: candidate.call.name, tokens, reason: candidate.reason });
      }
    }
    if (this.replaced.size === 0) return { sent: messages, replaced, before, after: total };
    const sent = messages.map((message): LlmMessage => (message.role === 'tool' && this.replaced.has(message.tool_call_id)
      ? { role: 'tool', tool_call_id: message.tool_call_id, content: this.placeholders.get(message.tool_call_id)!.content }
      : message));
    return { sent, replaced, before, after: total };
  }

  private placeholder(id: string, call: Call, tokens: number, wording: string): { content: string; tokens: number } {
    let placeholder = this.placeholders.get(id);
    if (placeholder === undefined) {
      const note = wording.trim().replace(/\{\{(\w+)\}\}/g, (match, key: string) => (key === 'tool' ? call.name
        : key === 'tokens' ? tokens.toLocaleString('en-GB') : match));
      const content = JSON.stringify({ replaced: true, tool: call.name, arguments: call.args, note });
      placeholder = { content, tokens: textTokens(content) };
      this.placeholders.set(id, placeholder);
    }
    return placeholder;
  }
}
