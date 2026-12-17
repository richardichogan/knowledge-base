import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { applyNamedReferences, exactNamedTargets, isDistinctiveLinkTitle, linkHref, namedLinkMode,
  namePattern, plainMentionText, type LinkTarget } from '../services/noteLinks.js';
import { parseWriting, writeNoteInTransaction } from '../services/noteVersionService.js';
import { contactTransaction, createNamedPerson } from '../services/people.js';
import { saveCompanyInTransaction } from '../services/companies.js';
import { ConflictError, NotFoundError, ValidationError } from '../types/errors.js';
import type { Note } from '../types/index.js';
import { effectiveOperationalGuidance } from './operationalGuidance.js';
import { getFoundryClient } from './foundryClient.js';

export interface NoteName { type: 'person' | 'company'; name: string }
interface Scan {
  signature: string; status: 'pending' | 'done' | 'failed'; candidates: NoteName[];
  dismissed: string[]; attempt: string; revision: number; stale: boolean;
}
interface NameView {
  revision: number; status: Scan['status'] | 'unchecked'; candidates: NoteName[];
  signature: string; existing: LinkTarget[]; creation: 'owner-only';
}
const CHUNK_SIZE = 24_000;
const MAX_NAME = 200;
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
function writingText(content: string): string {
  return plainMentionText(JSON.parse(parseWriting(content).contentJson) as unknown).join('\n')
    .replace(/(?:https?:\/\/|www\.)\S+|(?<!\S)\S+@\S+/gi, '\n').trim();
}

/** A chat read never starts a model request or mutates the cache. */
export async function noteNames(db: Pool, id: string, mode: 'read' | 'ensure' | 'retry' = 'read'): Promise<NameView | null> {
  const note = (await db.query<{ content: string; revision: number }>(
    "SELECT content,revision FROM notes WHERE id=$1 AND status='active'", [id])).rows[0];
  if (!note) throw new NotFoundError('Note');
  if (namedLinkMode(note.content) !== 'live') return null;
  const text = writingText(note.content);
  const view: NameView = { revision: note.revision, status: 'done', signature: '', candidates: [], existing: [], creation: 'owner-only' };
  if (!text) return view;
  const guidance = (await effectiveOperationalGuidance(db, 'think-note-names')).trim();
  if (!guidance) throw new ValidationError('Think name detection guidance is unavailable.');
  const signature = createHash('sha256').update(JSON.stringify([guidance, text])).digest('hex');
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
  const existing = await exactNamedTargets(db, id, visible.map(candidate => candidate.name));
  const known = new Set(existing.map(target => target.title.toLowerCase()));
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
  const { action, revision, signature, type, name } = input;
  if ((action !== 'dismiss' && action !== 'create') || typeof revision !== 'number' || !Number.isSafeInteger(revision)
    || typeof signature !== 'string' || typeof name !== 'string' || (type !== 'person' && type !== 'company')) {
    throw new ValidationError('Choose a current name suggestion.');
  }
  const view = await noteNames(db, id);
  if (!view || view.revision !== revision || view.signature !== signature || view.status !== 'done') throw staleSuggestion();
  return contactTransaction(db, async client => {
    const saved = (await client.query<{ content: string }>(
      "SELECT content FROM notes WHERE id=$1 AND revision=$2 AND status='active' FOR UPDATE", [id, revision])).rows[0];
    const scan = (await client.query<Scan>(`${readScan} FOR UPDATE`, [id])).rows[0];
    if (!saved || scan?.signature !== signature || scan.status !== 'done' || scan.dismissed.includes(name.toLowerCase())
      || !scan.candidates.some(item => item.type === type && item.name === name)) throw staleSuggestion();
    if (action === 'dismiss') {
      await client.query('UPDATE note_name_suggestions SET dismissed=array_append(dismissed,$2) WHERE note_id=$1', [id, name.toLowerCase()]);
      return null;
    }
    const existing = await exactNamedTargets(client, id, [name]);
    if (existing.length > 1 || (existing[0] && existing[0].type !== type)) throw staleSuggestion();
    const record = existing[0] ?? (type === 'person' ? await createNamedPerson(client, name) : await saveCompanyInTransaction(client, { name }));
    const target = { type, title: name, id: record.id, href: linkHref(type, record.id) } satisfies LinkTarget;
    const wrapper = JSON.parse(saved.content) as { contentJson: string };
    const blocks: unknown = JSON.parse(wrapper.contentJson);
    const linked = JSON.stringify(applyNamedReferences(blocks, [target]));
    if (linked === JSON.stringify(blocks)) throw staleSuggestion();
    return writeNoteInTransaction(client, id, { expectedRevision: revision, content: JSON.stringify({ ...wrapper, contentJson: linked }) });
  });
}
