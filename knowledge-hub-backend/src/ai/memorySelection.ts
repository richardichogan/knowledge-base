import { CONTEXT_LAYER_BUDGETS } from './contextManifest.js';

/**
 * Relevance selection of saved preferences, facts and liked replies for the long-term memory layer
 * (p2-standing in docs/specs/athena-context-management.md). Mechanics only: deterministic word overlap, no model call.
 */

const STOP_WORDS = new Set([
  'about', 'also', 'and', 'any', 'are', 'been', 'being', 'but', 'can', 'could', 'did', 'does', 'doing', 'done', 'each',
  'for', 'from', 'get', 'got', 'had', 'has', 'have', 'her', 'here', 'him', 'his', 'how', 'into', 'its', 'just', 'like',
  'make', 'made', 'more', 'most', 'not', 'one', 'only', 'other', 'our', 'out', 'over', 'she', 'should', 'some', 'such',
  'than', 'that', 'the', 'their', 'them', 'then', 'there', 'they', 'this', 'under', 'use', 'used', 'using', 'very',
  'was', 'were', 'what', 'when', 'where', 'which', 'who', 'whom', 'why', 'will', 'with', 'would', 'yes', 'you', 'your',
]);

/** Suffixes removed when matching words, each only from a word longer than `longerThan`; the first that applies wins. */
const PLURAL_SUFFIXES = [{ suffix: 'ies', longerThan: 4, replacement: 'y' }, { suffix: 's', longerThan: 3, replacement: '', except: 'ss' }];
const VERB_SUFFIXES = [{ suffix: 'ing', longerThan: 5, replacement: '' }, { suffix: 'ed', longerThan: 4, replacement: '' }];
const MIN_TERM_CHARS = 3;
const HALF = 0.5;

function stripSuffix(word: string, rules: ReadonlyArray<{ suffix: string; longerThan: number; replacement: string; except?: string }>): string {
  const rule = rules.find(r => word.length > r.longerThan && word.endsWith(r.suffix) && !(r.except !== undefined && word.endsWith(r.except)));
  return rule === undefined ? word : `${word.slice(0, -rule.suffix.length)}${rule.replacement}`;
}

function stem(word: string): string {
  return stripSuffix(stripSuffix(word, PLURAL_SUFFIXES), VERB_SUFFIXES);
}

export function relevanceTerms(text: string): Set<string> {
  const terms = new Set<string>();
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (word.length >= MIN_TERM_CHARS && !STOP_WORDS.has(word)) terms.add(stem(word));
  }
  return terms;
}

/**
 * The items ordered by how many of the query's words they share, rarer shared words counting for more.
 * Ties, including items sharing nothing, keep their given order (newest first in the callers).
 */
export function orderByRelevance<T>(items: readonly T[], text: (item: T) => string, query: string): T[] {
  const wanted = relevanceTerms(query);
  const docs = items.map(item => relevanceTerms(text(item)));
  const shared = new Map<string, number>();
  for (const doc of docs) for (const term of doc) if (wanted.has(term)) shared.set(term, (shared.get(term) ?? 0) + 1);
  const score = (doc: Set<string>): number =>
    [...doc].reduce((sum, term) => sum + (wanted.has(term) ? Math.log(1 + docs.length / (shared.get(term) ?? 1)) : 0), 0);
  return items
    .map((item, index) => ({ item, index, score: score(docs[index]!) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(entry => entry.item);
}

/**
 * Tokens available to the standing block: the memory budget less the profile and workstream blocks already sent,
 * but never less than half the budget, so a long profile or workstream list cannot squeeze out the user's preferences.
 */
export function standingBudget(fixedTokens: number): number {
  return Math.max(Math.floor(CONTEXT_LAYER_BUDGETS.memory * HALF), CONTEXT_LAYER_BUDGETS.memory - fixedTokens);
}
