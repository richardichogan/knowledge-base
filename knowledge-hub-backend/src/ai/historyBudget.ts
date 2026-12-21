/**
 * ai/historyBudget.ts — keeps the conversation history sent to the model within its context budget
 * (docs/specs/athena-context-management.md §4, layer 6, and §8). System messages (the rolling summary), pinned
 * messages (a linked script brief) and the latest exchange are always sent whole. Older messages are sent newest first
 * while they fit, a long one as its opening, and the rest are left out behind one notice. Both notices name
 * read_past_chat with this chat's id, so the model can restore what it needs. Their wording is the `shortened` and
 * `withheld` sections of `chat-history-summary`; without the wording, nothing is shortened or left out. The rolling
 * summary trigger uses the same measure, so the stored history stays near the budget as well.
 */
import type { ConversationMessage } from '../types/aiContext.js';
import { AI_ROLLING_SUMMARY_KEEP_TAIL, AI_ROLLING_SUMMARY_TRIGGER_MESSAGES } from '../config/constants.js';
import { CONTEXT_LAYER_BUDGETS } from './contextManifest.js';
import { textTokens } from './knowledge/reviewContext.js';

export const HISTORY_BUDGET = CONTEXT_LAYER_BUDGETS.history;
const ROLLUP_TRIGGER_SHARE = 0.75;
const HALF = 0.5;
/** Unsummarised messages over this many tokens are folded into the rolling summary, leaving room for the summary … */
export const ROLLUP_TRIGGER_TOKENS = HISTORY_BUDGET * ROLLUP_TRIGGER_SHARE;
/** … down to the newest messages that fit in this many. */
export const ROLLUP_TAIL_TOKENS = HISTORY_BUDGET * HALF;
/** Without a budget, the latest messages are always sent in full. */
const KEEP_RECENT_IN_FULL = 6;
/** A message longer than this can be sent as its opening … */
const LONG_MESSAGE_CHARS = 6_000;
/** … this long. A single long reply can be 8,000 tokens. */
const SHORTENED_MESSAGE_CHARS = 2_000;

export interface HistoryFitOptions {
  /** chat-history-summary, split at its "[when: key]" lines. */
  wording: ReadonlyMap<string, string>;
  /** This chat's id, which the notices give for read_past_chat. Without it nothing is shortened or left out. */
  chatId?: string | undefined;
  /** Tokens for the whole history. Without one, only older long replies are shortened, as before budgets. */
  budget?: number | undefined;
  /** Messages always sent whole, such as a linked script brief. */
  pinned?: ReadonlySet<ConversationMessage> | undefined;
}

export interface FittedHistory {
  sent: ConversationMessage[];
  /** For each sent message, the history message it stands for; the withheld notice stands for itself. */
  origins: ConversationMessage[];
  /** The notice standing for the messages left out, when any were. */
  notice?: ConversationMessage;
  withheld: number;
  shortened: number;
}

function fill(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => vars[key] ?? match);
}

/** The history to send: unchanged when it fits, otherwise trimmed from the oldest message behind notices. */
export function fitHistory(history: readonly ConversationMessage[], options: HistoryFitOptions): FittedHistory {
  const { wording, chatId, budget, pinned } = options;
  const shortenedNote = chatId === undefined ? undefined : wording.get('shortened');
  const withheldNote = chatId === undefined ? undefined : wording.get('withheld');
  const shorten = (message: ConversationMessage): ConversationMessage | undefined => (
    shortenedNote !== undefined && message.content.length > LONG_MESSAGE_CHARS
      ? { ...message, content: `${message.content.slice(0, SHORTENED_MESSAGE_CHARS)}\n\n${fill(shortenedNote, {
        count: (message.content.length - SHORTENED_MESSAGE_CHARS).toLocaleString('en-GB'), chatId: chatId ?? '' })}` }
      : undefined);
  if (budget === undefined) {
    const cutoff = history.length - KEEP_RECENT_IN_FULL;
    const sent = history.map((message, index) => (index < cutoff && message.role === 'assistant' ? shorten(message) ?? message : message));
    return { sent, origins: [...history], withheld: 0, shortened: sent.filter((message, index) => message !== history[index]).length };
  }
  const tokens = history.map(message => textTokens(message.content));
  if (tokens.reduce((sum, n) => sum + n, 0) <= budget) return { sent: [...history], origins: [...history], withheld: 0, shortened: 0 };

  // The latest exchange runs from the last user message to the end.
  const lastUser = history.map(message => message.role).lastIndexOf('user');
  const latest = lastUser === -1 ? history.length - 1 : lastUser;
  const isPinned = (index: number): boolean => index >= latest || history[index]!.role === 'system' || pinned?.has(history[index]!) === true;
  const optional = history.flatMap((_, index) => (isPinned(index) ? [] : [index]));
  const notice = (count: number): string => fill(withheldNote ?? '', { count: String(count), chatId: chatId ?? '' });
  let remaining = budget - history.reduce((sum, _, index) => sum + (isPinned(index) ? tokens[index]! : 0), 0)
    - (withheldNote === undefined ? 0 : textTokens(notice(optional.length)));
  const sentAs = new Map<number, ConversationMessage>();
  // Optional messages at or before this index are left out.
  let cut = -1;
  for (const index of [...optional].reverse()) {
    let message = history[index]!;
    let cost = tokens[index]!;
    if (cost > remaining) {
      const short = shorten(message);
      if (short !== undefined) {
        message = short;
        cost = textTokens(short.content);
      }
      if (cost > remaining && withheldNote !== undefined) {
        cut = index;
        break;
      }
    }
    sentAs.set(index, message);
    remaining -= cost;
  }
  const withheld = optional.filter(index => index <= cut).length;
  const noticeMessage: ConversationMessage | undefined = withheld > 0 ? { role: 'system', content: notice(withheld) } : undefined;
  const sent: ConversationMessage[] = [];
  const origins: ConversationMessage[] = [];
  history.forEach((message, index) => {
    if (!isPinned(index) && index <= cut) {
      if (index === cut && noticeMessage !== undefined) {
        sent.push(noticeMessage);
        origins.push(noticeMessage);
      }
      return;
    }
    sent.push(sentAs.get(index) ?? message);
    origins.push(message);
  });
  return { sent, origins, ...(noticeMessage && { notice: noticeMessage }), withheld,
    shortened: [...sentAs].filter(([index, message]) => message !== history[index]).length };
}

/**
 * Where unsummarised messages split into the batch folded into the rolling summary and the tail kept verbatim, or
 * undefined when nothing needs folding. Folding starts above AI_ROLLING_SUMMARY_TRIGGER_MESSAGES messages or, measured
 * by size, above ROLLUP_TRIGGER_TOKENS. The tail is the newest AI_ROLLING_SUMMARY_KEEP_TAIL messages; by size, only
 * those that fit in ROLLUP_TAIL_TOKENS, but always the latest exchange. Deferred messages, which come first, do not
 * count towards the trigger, and a batch holding nothing else is not folded: its last id would move the summary back.
 */
export function rollupSplit(messages: readonly { role: string; content: string; deferred?: boolean }[], bySize: boolean): number | undefined {
  const counted = messages.filter(message => message.deferred !== true);
  const overCount = counted.length > AI_ROLLING_SUMMARY_TRIGGER_MESSAGES;
  if (!overCount && !(bySize && counted.reduce((sum, message) => sum + textTokens(message.content), 0) > ROLLUP_TRIGGER_TOKENS)) {
    return undefined;
  }
  let start = Math.max(0, messages.length - AI_ROLLING_SUMMARY_KEEP_TAIL);
  if (bySize) {
    const lastUser = messages.map(message => message.role).lastIndexOf('user');
    start = Math.max(0, lastUser === -1 ? messages.length - 1 : lastUser);
    let tail = messages.slice(start).reduce((sum, message) => sum + textTokens(message.content), 0);
    while (start > 0 && messages.length - start < AI_ROLLING_SUMMARY_KEEP_TAIL) {
      const cost = textTokens(messages[start - 1]!.content);
      if (tail + cost > ROLLUP_TAIL_TOKENS) break;
      tail += cost;
      start -= 1;
    }
  }
  return messages.slice(0, start).some(message => message.deferred !== true) ? start : undefined;
}
