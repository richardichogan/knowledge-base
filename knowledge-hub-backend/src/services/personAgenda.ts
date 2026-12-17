/**
 * services/personAgenda.ts — a running "To raise" list per person: things the user wants to bring up the next time
 * they talk. Shown on the People record and under that person's meetings; Athena adds to it only on the user's word.
 */
import type { Pool } from 'pg';
import { NotFoundError, ValidationError } from '../types/errors.js';

const MAX_TEXT = 500;
const MAX_OPEN_PER_PERSON = 50;
const RAISED_SHOWN = 10;

export type AgendaActor = 'richard' | 'athena';
export interface AgendaItem {
  id: string; personId: string; text: string; status: 'open' | 'raised'; createdBy: AgendaActor; createdAt: string; raisedAt: string | null;
}
export interface PersonToRaise { personId: string; person: string; items: Array<{ id: string; text: string }> }

const COLUMNS = 'id::text, person_id::text, text, status, created_by, created_at, raised_at';
const iso = (value: unknown): string => new Date(String(value)).toISOString();
function toItem(row: Record<string, unknown>): AgendaItem {
  return { id: String(row['id']), personId: String(row['person_id']), text: String(row['text']), status: row['status'] === 'raised' ? 'raised' : 'open',
    createdBy: row['created_by'] === 'athena' ? 'athena' : 'richard', createdAt: iso(row['created_at']),
    raisedAt: row['raised_at'] == null ? null : iso(row['raised_at']) };
}

async function assertPerson(db: Pool, personId: string): Promise<void> {
  if ((await db.query('SELECT 1 FROM people WHERE id::text=$1', [personId])).rows.length === 0) throw new NotFoundError('Person');
}

/** Open items oldest first, then the most recently raised ones. */
export async function listAgenda(db: Pool, personId: string): Promise<AgendaItem[]> {
  await assertPerson(db, personId);
  const { rows } = await db.query<Record<string, unknown>>(
    `(SELECT ${COLUMNS} FROM person_agenda_items WHERE person_id::text=$1 AND status='open' ORDER BY created_at)
     UNION ALL
     (SELECT ${COLUMNS} FROM person_agenda_items WHERE person_id::text=$1 AND status='raised' ORDER BY raised_at DESC LIMIT ${String(RAISED_SHOWN)})`, [personId]);
  return rows.map(toItem);
}

export async function addAgendaItem(db: Pool, personId: string, value: unknown, actor: AgendaActor): Promise<AgendaItem> {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > MAX_TEXT) {
    throw new ValidationError(`Say what to raise in at most ${String(MAX_TEXT)} characters.`);
  }
  await assertPerson(db, personId);
  const open = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM person_agenda_items WHERE person_id::text=$1 AND status='open'`, [personId])).rows[0]?.n ?? 0;
  if (open >= MAX_OPEN_PER_PERSON) throw new ValidationError(`This person already has ${String(MAX_OPEN_PER_PERSON)} open items. Tick some off first.`);
  const { rows } = await db.query<Record<string, unknown>>(
    `INSERT INTO person_agenda_items(person_id, text, created_by) VALUES ($1::uuid, $2, $3) RETURNING ${COLUMNS}`, [personId, value.trim(), actor]);
  return toItem(rows[0]!);
}

/** Ticks an item as raised, or reopens it. */
export async function setAgendaItemRaised(db: Pool, personId: string, itemId: string, raised: unknown): Promise<AgendaItem> {
  if (typeof raised !== 'boolean') throw new ValidationError('raised must be true or false.');
  const { rows } = await db.query<Record<string, unknown>>(
    `UPDATE person_agenda_items SET status=$3::text, raised_at=CASE WHEN $3::text='raised' THEN NOW() ELSE NULL END
      WHERE id::text=$2 AND person_id::text=$1 RETURNING ${COLUMNS}`, [personId, itemId, raised ? 'raised' : 'open']);
  if (!rows[0]) throw new NotFoundError('Agenda item');
  return toItem(rows[0]);
}

export async function removeAgendaItem(db: Pool, personId: string, itemId: string): Promise<void> {
  const { rowCount } = await db.query('DELETE FROM person_agenda_items WHERE id::text=$2 AND person_id::text=$1', [personId, itemId]);
  if (!rowCount) throw new NotFoundError('Agenda item');
}

/** Everyone with open "To raise" items, for matching against meeting attendees. */
export async function openAgendaByPerson(db: Pool): Promise<Array<PersonToRaise & { emails: string[] }>> {
  const { rows } = await db.query<{ person_id: string; name: string; emails: string[]; id: string; text: string }>(
    `SELECT p.id::text AS person_id, p.name, p.emails, a.id::text, a.text FROM person_agenda_items a JOIN people p ON p.id=a.person_id
      WHERE a.status='open' ORDER BY lower(p.name), a.created_at`);
  const people = new Map<string, PersonToRaise & { emails: string[] }>();
  for (const row of rows) {
    const entry = people.get(row.person_id) ?? { personId: row.person_id, person: row.name, emails: row.emails ?? [], items: [] };
    entry.items.push({ id: row.id, text: row.text });
    people.set(row.person_id, entry);
  }
  return [...people.values()];
}

const norm = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Open items for the people named as attendees. An attendee matches a contact by full name or email address; a bare
 * first name matches only when exactly one contact with open items has it, so a common name is never guessed.
 */
export function toRaiseFor(attendees: readonly string[], people: ReadonlyArray<PersonToRaise & { emails: string[] }>): PersonToRaise[] {
  const wanted = attendees.map(norm).filter(Boolean);
  if (!wanted.length || !people.length) return [];
  const firstNames = new Map<string, number>();
  for (const person of people) { const first = norm(person.person).split(' ')[0]!; firstNames.set(first, (firstNames.get(first) ?? 0) + 1); }
  return people.filter(person => {
    const name = norm(person.person);
    const first = name.split(' ')[0]!;
    return wanted.some(attendee => attendee === name || person.emails.some(email => email.toLowerCase() === attendee)
      || (attendee === first && firstNames.get(first) === 1));
  }).map(({ personId, person, items }) => ({ personId, person, items }));
}
