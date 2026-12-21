/**
 * The chat's rolling summary: a structured digest of the older messages, stored as JSON in ai_chat_sessions.summary
 * (and, built from user messages only while sources are excluded, in excluded_user_summary). The summariser's read
 * claims are checked against the chat's read record before they are stored (docs/specs/athena-context-management.md
 * §8). The wording around it lives in the chat-rolling-summary and chat-history-summary settings; this module holds
 * only the structure, limits and rendering mechanics, and must not import the prompt builder.
 */
import type { LlmJsonSchema } from './foundryClient.js';
import type { ReadCompleteness, ReadRecordEntry } from './readRecord.js';

export interface SummaryReadClaim {
  title: string;
  kind: string | null;
  id: string | null;
  verified: boolean;
  completeness?: ReadCompleteness;
}

export interface RollingSummary {
  goal: string;
  decisions: string[];
  openQuestions: string[];
  narrative: string;
  reads: SummaryReadClaim[];
}

/** A read claim as the summariser returns it, before the server checks it. */
export interface ReadClaimInput {
  title: string;
  kind: string | null;
  id: string | null;
}

export type ReadRecordMatch = Pick<ReadRecordEntry, 'kind' | 'id' | 'title' | 'completeness'>;

export const SUMMARY_LIMITS = { decisions: 12, openQuestions: 12, readClaims: 30, narrativeChars: 3_000 } as const;

/** The limits the summariser is asked to keep within; the user-only summary holds no read claims. */
export function summaryLimits(userOnly: boolean): Record<string, number> {
  const { readClaims, ...rest } = SUMMARY_LIMITS;
  return userOnly ? rest : { ...rest, readClaims };
}

const MAX_GOAL_CHARS = 400;
const MAX_ITEM_CHARS = 400;
const MAX_TITLE_CHARS = 200;
const FORMAT_VERSION = 2;
const COMPLETENESS = new Set<string>(['full', 'partial', 'digest', 'preview']);

const textList = { type: 'array', items: { type: 'string' } };
const summaryFields = { goal: { type: 'string' }, decisions: textList, openQuestions: textList, narrative: { type: 'string' } };

export const ROLLING_SUMMARY_SCHEMA: LlmJsonSchema = {
  name: 'rolling_summary',
  schema: {
    type: 'object', additionalProperties: false, required: ['goal', 'decisions', 'openQuestions', 'narrative', 'readClaims'],
    properties: {
      ...summaryFields,
      readClaims: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false, required: ['title', 'kind', 'id'],
          properties: { title: { type: 'string' }, kind: { type: ['string', 'null'] }, id: { type: ['string', 'null'] } },
        },
      },
    },
  },
};

/** The user-only summary is never given the read record and never holds read claims. */
export const USER_ONLY_SUMMARY_SCHEMA: LlmJsonSchema = {
  name: 'user_only_summary',
  schema: { type: 'object', additionalProperties: false, required: ['goal', 'decisions', 'openQuestions', 'narrative'], properties: summaryFields },
};

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const plain = (value: unknown, max: number): string => (typeof value === 'string' ? clip(value.trim(), max) : '');
const nullable = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const normalisedTitle = (title: string): string => title.trim().replace(/\s+/g, ' ').toLowerCase();

/** The newest items within the limit: a rolling summary appends, so the oldest give way first. */
function list(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => plain(item, MAX_ITEM_CHARS)).filter((item) => item !== '').slice(-limit);
}

function fields(value: Record<string, unknown>): Omit<RollingSummary, 'reads'> {
  return {
    goal: plain(value['goal'], MAX_GOAL_CHARS),
    decisions: list(value['decisions'], SUMMARY_LIMITS.decisions),
    openQuestions: list(value['openQuestions'], SUMMARY_LIMITS.openQuestions),
    narrative: plain(value['narrative'], SUMMARY_LIMITS.narrativeChars),
  };
}

const isEmpty = (summary: RollingSummary): boolean => summary.goal === '' && summary.narrative === ''
  && summary.decisions.length === 0 && summary.openQuestions.length === 0 && summary.reads.length === 0;

/**
 * The stored summary, or null when there is none. A summary written before the structured format is kept whole as
 * the narrative, so existing chats keep their history until their next rollup converts it.
 */
export function parseRollingSummary(text: string | null | undefined): RollingSummary | null {
  const trimmed = text?.trim() ?? '';
  if (trimmed === '') return null;
  let stored: Record<string, unknown> | null = null;
  if (trimmed.startsWith('{')) {
    try {
      stored = record(JSON.parse(trimmed));
    } catch {
      stored = null;
    }
  }
  if (stored === null || stored['v'] !== FORMAT_VERSION) {
    return { goal: '', decisions: [], openQuestions: [], narrative: trimmed, reads: [] };
  }
  const reads = (Array.isArray(stored['reads']) ? stored['reads'] : []).flatMap((item): SummaryReadClaim[] => {
    const claim = record(item);
    const title = plain(claim?.['title'], MAX_TITLE_CHARS);
    if (claim === null || title === '') return [];
    const verified = claim['verified'] === true && nullable(claim['kind']) !== null && nullable(claim['id']) !== null;
    const completeness = claim['completeness'];
    return [verified
      ? { title, kind: nullable(claim['kind']), id: nullable(claim['id']), verified,
        ...(typeof completeness === 'string' && COMPLETENESS.has(completeness) ? { completeness: completeness as ReadCompleteness } : {}) }
      : { title, kind: null, id: null, verified: false }];
  }).slice(-SUMMARY_LIMITS.readClaims);
  const summary = { ...fields(stored), reads };
  return isEmpty(summary) ? null : summary;
}

export function serializeRollingSummary(summary: RollingSummary): string {
  return JSON.stringify({ v: FORMAT_VERSION, ...summary });
}

/** The summariser's structured reply, capped to the limits. Throws when the reply is not the requested object. */
export function summaryFromModel(raw: string, userOnly: boolean): { summary: Omit<RollingSummary, 'reads'>; claims: ReadClaimInput[] } {
  const value = record(JSON.parse(raw));
  if (value === null) throw new Error('The rolling summary reply was not a JSON object.');
  const claims = userOnly || !Array.isArray(value['readClaims']) ? [] : value['readClaims'].flatMap((item): ReadClaimInput[] => {
    const claim = record(item);
    const title = plain(claim?.['title'], MAX_TITLE_CHARS);
    return claim === null || title === '' ? [] : [{ title, kind: nullable(claim['kind']), id: nullable(claim['id']) }];
  });
  return { summary: fields(value), claims };
}

/**
 * Checks each read claim against the read record. A claim is verified only when the record holds the item, by kind
 * and id or else by a title that matches exactly one entry; it then carries the record's identity, title and
 * completeness. Other claims stay, marked unverified and without an identity the record did not confirm.
 */
export function verifyReadClaims(claims: readonly ReadClaimInput[], entries: readonly ReadRecordMatch[]): SummaryReadClaim[] {
  const byKey = new Map(entries.map((entry) => [`${entry.kind}:${entry.id}`, entry]));
  const byTitle = new Map<string, ReadRecordMatch[]>();
  for (const entry of entries) {
    if (!entry.title?.trim()) continue;
    const key = normalisedTitle(entry.title);
    byTitle.set(key, [...(byTitle.get(key) ?? []), entry]);
  }
  const verified = new Map<string, SummaryReadClaim>();
  const unverified = new Map<string, SummaryReadClaim>();
  for (const claim of claims) {
    const title = plain(claim.title, MAX_TITLE_CHARS);
    const keyed = claim.kind !== null && claim.id !== null ? byKey.get(`${claim.kind}:${claim.id}`) : undefined;
    const titled = byTitle.get(normalisedTitle(title));
    const entry = keyed ?? (titled?.length === 1 ? titled[0] : undefined);
    if (entry !== undefined) {
      const key = `${entry.kind}:${entry.id}`;
      verified.delete(key);
      verified.set(key, { title: plain(entry.title, MAX_TITLE_CHARS) || title, kind: entry.kind, id: entry.id,
        verified: true, completeness: entry.completeness });
    } else if (title !== '') {
      const key = normalisedTitle(title);
      unverified.delete(key);
      unverified.set(key, { title, kind: null, id: null, verified: false });
    }
  }
  const confirmedTitles = new Set([...verified.values()].map((claim) => normalisedTitle(claim.title)));
  const doubtful = [...unverified.values()].filter((claim) => !confirmedTitles.has(normalisedTitle(claim.title)));
  return [...verified.values(), ...doubtful].slice(-SUMMARY_LIMITS.readClaims);
}

/** The previous summary as the summariser sees it; the user-only path never sees read claims. */
export function summariserInput(summary: RollingSummary, userOnly: boolean): Record<string, unknown> {
  const { reads, ...rest } = summary;
  return userOnly ? rest : { ...rest, readClaims: reads.map(({ title, kind, id, verified }) => ({ title, kind, id, verified })) };
}

/**
 * The history message: the chat-history-summary wording (its preamble, the reads section when reads are shown and
 * the conversation or user-only lead-in) followed by the summary as one JSON object with empty fields left out.
 */
export function renderRollingSummary(summary: RollingSummary, wording: ReadonlyMap<string, string>, userOnly: boolean): string {
  const reads = userOnly ? [] : summary.reads;
  const payload = {
    ...(summary.goal ? { goal: summary.goal } : {}),
    ...(summary.decisions.length ? { decisions: summary.decisions } : {}),
    ...(summary.openQuestions.length ? { openQuestions: summary.openQuestions } : {}),
    ...(summary.narrative ? { narrative: summary.narrative } : {}),
    ...(reads.length ? {
      reads: reads.map((claim) => ({ title: claim.title, ...(claim.kind ? { kind: claim.kind } : {}), ...(claim.id ? { id: claim.id } : {}),
        verified: claim.verified, ...(claim.completeness ? { completeness: claim.completeness } : {}) })),
    } : {}),
  };
  return [wording.get(''), reads.length ? wording.get('reads') : undefined, wording.get(userOnly ? 'user-only' : 'conversation'),
    JSON.stringify(payload)].filter((part): part is string => typeof part === 'string' && part.trim() !== '').join('\n');
}
