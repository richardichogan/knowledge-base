import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { applyNamedReferences, exactNamedTargets, isDistinctiveLinkTitle, linkHref, namedLinkMode,
  namePattern, plainMentionText, type LinkTarget } from '../services/noteLinks.js';
import { parseWriting, writeNoteInTransaction } from '../services/noteVersionService.js';
import { contactTransaction, createNamedPerson } from '../services/people.js';
import { meetingRoster, type Attendee, type MeetingRoster } from '../services/meetingRoster.js';
import { saveCompanyInTransaction } from '../services/companies.js';
import { ConflictError, NotFoundError, ValidationError } from '../types/errors.js';
import type { Note } from '../types/index.js';
import { effectiveOperationalGuidance } from './operationalGuidance.js';
import { getFoundryClient } from './foundryClient.js';
import { ownerProfile } from '../config/ownerProfile.js';

export interface NoteName { type: 'person' | 'company'; name: string }
type MatchKind = 'display-name' | 'first-name' | 'surname' | 'spelling';
type NameTarget = LinkTarget & { matchedName?: string; matchKind?: MatchKind; attendeeMatch?: Attendee['via'] };
interface Scan {
  signature: string; status: 'pending' | 'done' | 'failed'; candidates: NoteName[];
  dismissed: string[]; attempt: string; revision: number; stale: boolean;
}
interface NameView {
  revision: number; status: Scan['status'] | 'unchecked'; candidates: NoteName[];
  signature: string; existing: NameTarget[]; attendees?: Attendee[]; creation: 'owner-only';
}
const CHUNK_SIZE = 24_000;
const MAX_NAME = 200;
const MIN_SPELLING_LENGTH = 5;
const TRANSPOSED_PAIR_LENGTH = 2;
const MATCH_RANK: Record<MatchKind, number> = { 'display-name': 4, 'first-name': 2, surname: 2, spelling: 0 };
const RESPONSE_TOKENS = 4_000;
const DETECTION_TIMEOUT_MS = 120_000;
const RESPONSE = {
  name: 'think_note_names',
  schema: { type: 'object', additionalProperties: false, required: ['names'], properties: {
    names: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['type', 'name'],
      properties: { type: { type: 'string', enum: ['person', 'company'] }, name: { type: 'string', maxLength: MAX_NAME } } } },
  } },
};

export function groundedNames(raw: unknown, text: string): NoteName[] {
  if (!Array.isArray(raw)) throw new ValidationError('Athena did not return a list of names.');
  const names: NoteName[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { type, name } = item as Record<string, unknown>;
    if ((type !== 'person' && type !== 'company') || typeof name !== 'string' || name.length > MAX_NAME ||
      !isDistinctiveLinkTitle(name, true) || name.trim() !== name || /[\r\n@/<>]/.test(name) || !/\p{L}/u.test(name)) continue;
    if (text.includes(name) && namePattern(name).test(text)) names.push({ type, name });
  }
  return names;
}

async function detect(db: Pool, id: string, attempt: string, text: string, guidance: string): Promise<void> {
  const names = new Map<string, NoteName | null>();
  for (let start = 0; start < text.length; start += CHUNK_SIZE - MAX_NAME) {
    const chunk = text.slice(start, start + CHUNK_SIZE);
    const response = await getFoundryClient('note-insights').chatBulk([
      { role: 'system', content: guidance }, { role: 'user', content: JSON.stringify({ text: chunk }) },
    ], RESPONSE_TOKENS, DETECTION_TIMEOUT_MS, 'low', RESPONSE);
    const parsed = JSON.parse(response) as { names?: unknown };
    for (const candidate of groundedNames(parsed.names, chunk)) {
      const key = candidate.name.toLowerCase();
      if (!names.has(key)) names.set(key, candidate);
      else if (names.get(key)?.type !== candidate.type) names.set(key, null);
    }
    if (start + CHUNK_SIZE >= text.length) break;
    const heartbeat = await db.query('UPDATE note_name_suggestions SET updated_at=now() WHERE note_id=$1 AND attempt=$2', [id, attempt]);
    if (!heartbeat.rowCount) return;
  }
  const candidates = [...names.values()].filter((name): name is NoteName => name !== null && namePattern(name.name).test(text));
  await db.query(`UPDATE note_name_suggestions SET status='done',candidates=$3,updated_at=now()
    WHERE note_id=$1 AND attempt=$2`, [id, attempt, JSON.stringify(candidates)]);
}

const readScan = `SELECT *, updated_at < now() - interval '5 minutes' AS stale FROM note_name_suggestions WHERE note_id=$1`;
const staleSuggestion = (): ConflictError => new ConflictError('The saved note or its suggestions changed. Refresh before trying again.', 'NOTE_NAMES_STALE');
function writingText(blocks: unknown): string {
  return plainMentionText(blocks).join('\n')
    .replace(/(?:https?:\/\/|www\.)\S+|(?<!\S)\S+@\S+/gi, '\n').trim();
}

async function nameGuidance(db: Pool | PoolClient): Promise<string> {
  const guidance = (await effectiveOperationalGuidance(db, 'think-note-names')).trim();
  if (!guidance) throw new ValidationError('Think name detection guidance is unavailable.');
  return guidance;
}

function scanSignature(guidance: string, text: string): string {
  return createHash('sha256').update(JSON.stringify([guidance, text])).digest('hex');
}

const foldName = (value: string): string => value.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** Allow a doubled letter, one missing letter or a transposition, not arbitrary similar-sounding names. */
function spellingVariant(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < MIN_SPELLING_LENGTH || short[0] !== long[0] || long.length - short.length > 1) return false;
  const singleLetters = (word: string): string => word.replace(/(\p{L})\1+/gu, '$1');
  if (singleLetters(short) === singleLetters(long)) return true;
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  if (short.length !== long.length) return short.slice(i) === long.slice(i + 1);
  const afterPair = i + TRANSPOSED_PAIR_LENGTH;
  return short[i] === long[i + 1] && short[i + 1] === long[i] && short.slice(afterPair) === long.slice(afterPair);
}

function personMatch(key: string, label: string): MatchKind | undefined {
  const full = foldName(label);
  if (key === full) return 'display-name';
  if (!/^[\p{L}\p{M}'’-]+$/u.test(key)) return;
  const parts = full.split(/\s+/);
  if (parts[0] === key) return 'first-name';
  if (parts.at(-1) === key) return 'surname';
  if (spellingVariant(key, parts[0]!)) return 'spelling';
  return;
}

/** Only resolve grounded person mentions, never arbitrary words in the editor or organisation names. */
export async function resolveNoteNameTargets(
  db: Pick<Pool, 'query'>, id: string, names: NoteName[], roster?: MeetingRoster, ownerDefault = true,
): Promise<NameTarget[]> {
  const exact = await exactNamedTargets(db, id, names.map(item => item.name));
  if (!ownerDefault) {
    for (const target of exact) {
      if (target.type === 'person' && !/\s/.test(target.title)) target.requiresClarification = true;
    }
  }
  const owner = ownerProfile();
  const ownerFirst = ownerDefault && !roster && owner.name.trim() ? foldName(owner.firstName || owner.name.trim().split(/\s+/)[0]!) : '';
  const aliases = new Set(roster?.attendees.filter(attendee => attendee.via !== 'name'
    && attendee.contacts.some(person => foldName(person.name) !== foldName(attendee.name))).map(attendee => foldName(attendee.name)));
  const known = new Set(exact.map(target => target.title.toLowerCase()));
  const unresolved = names.filter(item => item.type === 'person' && (!known.has(item.name.toLowerCase()) || aliases.has(foldName(item.name))
    || Boolean(ownerFirst && foldName(item.name) === ownerFirst))
    && (roster || /^[\p{L}\p{M}'’-]+$/u.test(item.name)));
  if (!unresolved.length) return exact;

  const people = roster?.people ?? (await db.query<{ id: string; name: string }>(
    'SELECT id::text, name FROM people ORDER BY lower(name), id')).rows;
  const resolving = new Set(unresolved.map(item => item.name.toLowerCase()));
  const targets: NameTarget[] = exact.filter(target => target.type !== 'person' || !resolving.has(target.title.toLowerCase()));
  for (const { name } of unresolved) {
    const key = foldName(name);
    if (ownerFirst && key === ownerFirst) {
      const ownerMatches = people.filter(person => foldName(person.name) === foldName(owner.name));
      if (ownerMatches.length === 1) {
        const person = ownerMatches[0]!;
        targets.push({ type: 'person', id: person.id, title: person.name, href: linkHref('person', person.id),
          matchedName: name, matchKind: 'first-name' });
      }
      continue;
    }
    const matches = new Map<string, NameTarget>();
    let best = 0;
    const consider = (person: { id: string; name: string }, label: string, attendeeMatch?: Attendee['via']): void => {
      const matchKind = personMatch(key, label);
      if (!matchKind) return;
      // Within each confidence level, only offer attendees when they can disambiguate a directory match.
      const rank = MATCH_RANK[matchKind] + (attendeeMatch ? 1 : 0);
      if (rank < best) return;
      if (rank > best) { matches.clear(); best = rank; }
      matches.set(person.id, { type: 'person', id: person.id, title: person.name, href: linkHref('person', person.id),
        matchedName: name, matchKind, ...(attendeeMatch && { attendeeMatch }) });
    };
    for (const person of people) consider(person, person.name);
    for (const attendee of roster?.attendees ?? []) {
      for (const person of attendee.contacts) {
        consider(person, person.name, attendee.via);
        if (attendee.name !== person.name) consider(person, attendee.name, attendee.via);
      }
    }
    for (const match of matches.values()) {
      targets.push({ ...match, requiresClarification: matches.size > 1 || match.matchKind === 'spelling'
        || (match.matchKind !== 'display-name' && !match.attendeeMatch) });
    }
  }
  return targets;
}

/** A chat read never starts a model request or mutates the cache. */
export async function noteNames(db: Pool, id: string, mode: 'read' | 'ensure' | 'retry' = 'read'): Promise<NameView | null> {
  const note = (await db.query<{ content: string; revision: number }>(
    "SELECT content,revision FROM notes WHERE id=$1 AND status='active'", [id])).rows[0];
  if (!note) throw new NotFoundError('Note');
  if (namedLinkMode(note.content) !== 'live') return null;
  const writing = parseWriting(note.content);
  const blocks: unknown = JSON.parse(writing.contentJson);
  const text = writingText(blocks);
  const view: NameView = { revision: note.revision, status: 'done', signature: '', candidates: [], existing: [], creation: 'owner-only' };
  const roster = await meetingRoster(db, writing.contentType, blocks);
  if (roster) view.attendees = roster.attendees.filter(attendee => attendee.contacts.length);
  if (!text) return view;
  const guidance = await nameGuidance(db);
  const signature = scanSignature(guidance, text);
  view.signature = signature;
  let row = (await db.query<Scan>(readScan, [id])).rows[0];
  if (row?.signature !== signature || (row.status === 'failed' && mode === 'retry') || (row.status === 'pending' && row.stale)) {
    if (mode === 'read') return { ...view, status: 'unchecked' };
    const attempt = randomUUID();
    // Atomically claim a saved version. Keep dismissals across revisions and fence late completions by attempt.
    const claimed = await db.query(`INSERT INTO note_name_suggestions AS s (note_id,revision,signature,attempt,status)
      SELECT id,revision,$3,$4,'pending' FROM notes WHERE id=$1 AND revision=$2 AND status='active'
      ON CONFLICT (note_id) DO UPDATE SET revision=excluded.revision,signature=excluded.signature,
        status='pending',attempt=excluded.attempt,updated_at=now(),candidates='[]'
      WHERE s.revision <= excluded.revision AND (s.signature<>excluded.signature OR (s.status='failed' AND $5)
        OR (s.status='pending' AND s.updated_at < now() - interval '5 minutes'))`,
    [id, note.revision, signature, attempt, mode === 'retry']);
    if (claimed.rowCount) {
      void detect(db, id, attempt, text, guidance).catch(async (error: unknown) => {
        console.error('[note-names] Detection failed:', id, error);
        await db.query("UPDATE note_name_suggestions SET status='failed',updated_at=now() WHERE note_id=$1 AND attempt=$2", [id, attempt])
          .catch((failure: unknown) => console.error('[note-names] Could not record failure:', failure));
      });
      return { ...view, status: 'pending' };
    }
    row = (await db.query<Scan>(readScan, [id])).rows[0];
    if (row?.signature !== signature) throw staleSuggestion();
  }
  view.status = row.status;
  if (row.status !== 'done') return view;
  const visible = row.candidates.filter(candidate => !row.dismissed.includes(candidate.name.toLowerCase()));
  const existing = await resolveNoteNameTargets(db, id, visible, roster, writing.contentType !== 'meeting');
  const known = new Set(existing.map(target => (target.matchedName ?? target.title).toLowerCase()));
  view.candidates = visible.filter(candidate => !known.has(candidate.name.toLowerCase()));
  view.existing = existing;
  return view;
}

export function queueNoteNames(db: Pool, note: { id: string; content: string }): void {
  if (namedLinkMode(note.content) !== 'live') return;
  void noteNames(db, note.id, 'ensure').catch((error: unknown) => console.error('[note-names] Unable to start:', note.id, error));
}

/** Only the authenticated editor calls this; it is not an Athena mutation tool. */
export async function decideNoteName(db: Pool, id: string, input: Record<string, unknown>): Promise<{ note: Note; publish: boolean } | null> {
  const { action, revision, signature, type, name, targetId } = input;
  if ((action !== 'dismiss' && action !== 'create' && action !== 'link') || typeof revision !== 'number' || !Number.isSafeInteger(revision)
    || (action === 'link' && (type !== 'person' || typeof targetId !== 'string' || !targetId))
    || typeof signature !== 'string' || typeof name !== 'string' || (type !== 'person' && type !== 'company')) {
    throw new ValidationError('Choose a current name suggestion.');
  }
  return contactTransaction(db, async client => {
    const saved = (await client.query<{ content: string; revision: number }>(
      "SELECT content,revision FROM notes WHERE id=$1 AND status='active' FOR UPDATE", [id])).rows[0];
    if (!saved) throw new NotFoundError('Note');
    if (saved.revision !== revision || namedLinkMode(saved.content) !== 'live') throw staleSuggestion();
    const scan = (await client.query<Scan>(`${readScan} FOR UPDATE`, [id])).rows[0];
    if (scan?.signature !== signature || scan.status !== 'done' || scan.dismissed.includes(name.toLowerCase())
      || !scan.candidates.some(item => item.type === type && item.name === name)) throw staleSuggestion();
    const wrapper = JSON.parse(saved.content) as { contentType: string; contentJson: string };
    const blocks: unknown = JSON.parse(wrapper.contentJson);
    const guidance = await nameGuidance(client);
    if (scanSignature(guidance, writingText(blocks)) !== signature) throw staleSuggestion();
    if (action === 'dismiss') {
      await client.query('UPDATE note_name_suggestions SET dismissed=array_append(dismissed,$2) WHERE note_id=$1', [id, name.toLowerCase()]);
      return null;
    }
    const roster = await meetingRoster(client, wrapper.contentType, blocks);
    const existing = await resolveNoteNameTargets(client, id, [{ type, name }], roster, wrapper.contentType !== 'meeting');
    let record: { id: string };
    if (action === 'link') {
      const selected = existing.find(target => target.type === 'person' && target.matchedName === name && target.id === targetId);
      if (!selected) throw staleSuggestion();
      record = selected;
    } else {
      if (existing.length > 1 || existing[0]?.matchedName || (existing[0] && existing[0].type !== type)) throw staleSuggestion();
      record = existing[0] ?? (type === 'person' ? await createNamedPerson(client, name) : await saveCompanyInTransaction(client, { name }));
    }
    const target = { type, title: name, id: record.id, href: linkHref(type, record.id) } satisfies LinkTarget;
    // Reserve longer detected names first: linking "Alex" must not change "Alex Green".
    const longerNames = new Set([...scan.candidates, ...(roster?.attendees ?? [])].map(other => other.name));
    const reserved = [...longerNames].filter(title => title.length > name.length && namePattern(name).test(title))
      .map(title => ({ title, requiresClarification: true as const }));
    const linkedBlocks = applyNamedReferences(blocks, [target, ...reserved]);
    const linked = JSON.stringify(linkedBlocks);
    if (linked === JSON.stringify(blocks)) throw staleSuggestion();
    const result = await writeNoteInTransaction(client, id, { expectedRevision: revision, content: JSON.stringify({ ...wrapper, contentJson: linked }) });
    // This edit only removes mentions from the unlinked writing. Keep the remaining
    // grounded names without commissioning another full scan of the transcript.
    const remaining = writingText(linkedBlocks);
    const candidates = scan.candidates.filter(item => item.name !== name && namePattern(item.name).test(remaining));
    await client.query(`UPDATE note_name_suggestions SET revision=$2,signature=$3,candidates=$4,updated_at=now()
      WHERE note_id=$1`, [id, result.note.revision, scanSignature(guidance, remaining), JSON.stringify(candidates)]);
    return result;
  });
}
