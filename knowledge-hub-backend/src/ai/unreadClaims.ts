/**
 * The unread-item claim check. A reply that discusses an item of the open page that has its own reader must rest on
 * reading that item: in this turn, or in an earlier turn of this chat when the item has not changed since. The read
 * record (readRecord.ts) is the evidence; what the reply says is never taken as evidence of a read.
 * Design: docs/specs/athena-context-management.md §8 (Unread-content claim check) and §11.8.
 */
import type { Pool } from 'pg';
import { changedReadItems, findReadRecordEntries, readItemKey, type ReadCompleteness } from './readRecord.js';

/** An item of the open page whose content the page does not carry, with the reader that retrieves it. */
export interface PageItem {
  /** The read-record key, `kind:id`. */
  key: string;
  kind: string;
  id: string;
  reader: string;
  args?: Record<string, unknown>;
  title?: string;
  /** Wording that shows a reply is discussing the item. */
  mentions: readonly RegExp[];
}

export type UnreadState = 'never-read' | 'preview-only' | 'changed-since-read';

export interface UnreadItem {
  item: PageItem;
  state: UnreadState;
}

export interface ItemRead {
  kind: string;
  id: string;
  completeness: ReadCompleteness;
}

export interface PageItemSources {
  podcast?: {
    owner: string;
    transcriptAvailable: boolean;
    /** The script has saved content and is not itself the open note. */
    scriptReadable: boolean;
    scriptNoteId: string | null;
    showNotesNoteId: string | null;
  } | undefined;
  /** Looked up only when a reply mentions the Blueprint. */
  design?: { latestArtifact: () => Promise<{ id: string; sourceIds: readonly string[] } | null> } | undefined;
  company?: { id: string; name?: string | undefined } | undefined;
  /** Sources excluded from the chat; their readers refuse them, so they are never items. */
  excluded: ReadonlySet<string>;
}

const TRANSCRIPT = /\btranscripts?\b/i;
const SCRIPT = /\bscripts?\b/i;
const CAMPAIGN = /\bcampaigns?\b/i;
const TEASER = /\bteasers?\b/i;
const BLUEPRINT = /\bblueprints?\b/i;
const COMPANY = /\bcompan(?:y|ies)\b/i;
const MIN_NAME_CHARS = 3;

/** A name as a whole phrase, matched without regard to case or spacing; names may begin or end with punctuation. */
function namePattern(name: string): RegExp | undefined {
  const phrase = name.trim().replace(/\s+/g, ' ');
  if (phrase.length < MIN_NAME_CHARS) return undefined;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
}

/** The open page's items with a dedicated reader. Content already on the page (open notes, drafts) is not included. */
export async function pageItems(reply: string, sources: PageItemSources): Promise<PageItem[]> {
  const withheld = new Set([...sources.excluded].map((id) => id.toLowerCase()));
  const allowed = (id: string | null | undefined): id is string => !!id && !withheld.has(id.toLowerCase());
  const items: PageItem[] = [];
  const add = (kind: string, id: string | undefined, reader: string, mentions: readonly RegExp[],
    extra: { args?: Record<string, unknown>; title?: string } = {}): void => {
    const key = id === undefined ? undefined : readItemKey(kind, id);
    if (key !== undefined) items.push({ key, kind, id: key.slice(kind.length + 1), reader, mentions, ...extra });
  };
  const podcast = sources.podcast;
  if (podcast && allowed(podcast.owner)) {
    if (podcast.transcriptAvailable) add('podcast-transcript', podcast.owner, 'read_podcast_transcript', [TRANSCRIPT]);
    if (podcast.scriptReadable && (podcast.scriptNoteId === null || allowed(podcast.scriptNoteId))) {
      add('podcast-script', podcast.owner, 'read_podcast_script', [SCRIPT]);
    }
    if (allowed(podcast.showNotesNoteId)) {
      add('podcast-campaign', readItemKey('campaign', podcast.showNotesNoteId), 'read_podcast_campaign', [CAMPAIGN], { args: { kind: 'campaign' } });
    }
    add('podcast-campaign', readItemKey('teaser', podcast.owner), 'read_podcast_campaign', [TEASER], { args: { kind: 'teaser' } });
  }
  if (sources.design && BLUEPRINT.test(reply)) {
    const artifact = await sources.design.latestArtifact();
    if (artifact && artifact.sourceIds.every(allowed)) {
      add('design-blueprint', artifact.id, 'read_design_blueprint', [BLUEPRINT], { args: { artifactId: artifact.id } });
    }
  }
  const company = sources.company;
  if (company && allowed(company.id)) {
    const name = company.name === undefined ? undefined : namePattern(company.name);
    add('company', company.id, 'read_open_company', name ? [COMPANY, name] : [COMPANY], company.name ? { title: company.name } : {});
  }
  return items;
}

const keyOf = (read: { kind: string; id: string }): string => `${read.kind}:${read.id}`;

/**
 * Items the reply discusses without a read behind it. A read counts when it went beyond a preview, either in this turn
 * or in an earlier turn when the item has not changed since.
 */
export function unreadPageItems(reply: string, items: readonly PageItem[], reads: {
  turn: readonly ItemRead[]; earlier: readonly ItemRead[]; changed: ReadonlySet<string>;
}): UnreadItem[] {
  const turn = new Map(reads.turn.map((read) => [keyOf(read), read]));
  const earlier = new Map(reads.earlier.map((read) => [keyOf(read), read]));
  const unread: UnreadItem[] = [];
  for (const item of items) {
    if (!item.mentions.some((pattern) => pattern.test(reply))) continue;
    const now = turn.get(item.key);
    if (now !== undefined && now.completeness !== 'preview') continue;
    const before = earlier.get(item.key);
    const changed = before !== undefined && reads.changed.has(item.key);
    if (before !== undefined && before.completeness !== 'preview' && !changed) continue;
    unread.push({ item, state: changed ? 'changed-since-read' : now !== undefined || before !== undefined ? 'preview-only' : 'never-read' });
  }
  return unread;
}

/**
 * The page items a reply discusses without a read behind it, using this turn's reads and the chat's read record. If
 * the record cannot be loaded only this turn's reads count, so a discussed item is read again rather than assumed read.
 */
export async function findUnreadPageItems(db: Pool, sessionId: string | undefined, reply: string,
  items: readonly PageItem[], turn: readonly ItemRead[]): Promise<UnreadItem[]> {
  const pending = unreadPageItems(reply, items, { turn, earlier: [], changed: new Set() });
  if (pending.length === 0 || sessionId === undefined) return pending;
  try {
    const earlier = await findReadRecordEntries(db, sessionId, { keys: pending.map(({ item }) => item.key), titles: [] });
    const changed = new Set((await changedReadItems(db, earlier)).map(keyOf));
    return unreadPageItems(reply, items, { turn, earlier, changed });
  } catch (error) {
    console.warn('[ai] The read record could not be checked for unread page items:', error);
    return pending;
  }
}

/** The facts a repair gives the model about each unread item. */
export function unreadItemFacts(unread: readonly UnreadItem[]): Record<string, unknown>[] {
  return unread.map(({ item, state }) => ({
    kind: item.kind, id: item.id, ...(item.title !== undefined && { title: item.title }),
    reader: item.reader, ...(item.args !== undefined && { args: item.args }), state,
  }));
}
