import type { Pool } from 'pg';

export const WITHHELD_TURN_NOTICE = 'Some earlier messages associated with documents were withheld because their content could not be separated safely while sources are excluded. The original conversation is unchanged.';

/**
 * Prior replies and rolling summaries can paraphrase an excluded source without
 * identifying it. Keep user messages, but withhold those derived messages while
 * any source is excluded. The saved conversation is not changed.
 */
/** Older Show Notes turns embedded the viewed document in a user message. */
export function excludedSafeUserContent(content: string): string | null {
  if (!content.startsWith('[Viewing ')) return content;
  const marker = /^\[Viewing ([^\n]*)"\]\n/.exec(content);
  if (!marker || content.indexOf('"]\n') !== content.lastIndexOf('"]\n')) return null;
  const rest = content.slice(marker[0].length);
  if (!marker[1]?.startsWith('document:')) return rest;
  // Old embedded documents and ordinary viewing markers have no reliable
  // distinguishing delimiter, including when a legacy document is malformed.
  return null;
}

export function needsWithheldTurnNotice(history: readonly { role: string; content: string }[]): boolean {
  let withheld = false;
  for (const message of history) {
    if (message.role === 'user' && excludedSafeUserContent(message.content) === null) withheld = true;
    if (message.role === 'assistant' && message.content.includes(WITHHELD_TURN_NOTICE)) withheld = false;
  }
  return withheld;
}

export async function scrubExcludedHistory<T extends { role: string; content: string; summaryKind?: 'user-only' }>(
  _db: Pool, history: readonly T[], excludedIds: ReadonlySet<string>,
): Promise<T[]> {
  if (excludedIds.size === 0) return [...history];
  return history.flatMap(message => {
    if (message.role === 'system' && message.summaryKind === 'user-only') return [message];
    if (message.role !== 'user') return [];
    const content = excludedSafeUserContent(message.content);
    return content === null ? [] : [{ ...message, content }];
  });
}
