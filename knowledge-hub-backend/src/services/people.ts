import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { transaction } from '../db/transaction.js';
import { NotFoundError, ValidationError } from '../types/errors.js';

export interface PersonInput {
  name: string; emails: string[]; organisation: string; role: string; notes: string; threads: string;
  source: string; sourcePeriod: string; contactGroup: string; emailCount: number | null;
  /** Key contact: keep in touch every N working days. Null is not a key contact; undefined leaves the saved value. */
  keepInTouchDays?: number | null;
}
export interface Person extends PersonInput { id: string; keepInTouchDays: number | null; createdAt: string; updatedAt: string }
export const KEEP_IN_TOUCH_MAX_DAYS = 365;

export function keepInTouchDays(value: unknown): number | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > KEEP_IN_TOUCH_MAX_DAYS) {
    throw new ValidationError(`Keep in touch must be a whole number of working days from 1 to ${KEEP_IN_TOUCH_MAX_DAYS}, or empty`);
  }
  return value;
}
const FIELDS = ['name', 'organisation', 'role', 'notes', 'threads', 'source', 'sourcePeriod', 'contactGroup'] as const;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const LIMITS = { name: 200, shortText: 1000, longText: 10000, emails: 20, emailLength: 254, import: 500 };

export function validatePerson(value: unknown): PersonInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('A person record is required');
  const input = value as Record<string, unknown>;
  const text = Object.fromEntries(FIELDS.map(field => {
    const raw = input[field] ?? '';
    const max = ['notes', 'threads'].includes(field) ? LIMITS.longText : field === 'name' ? LIMITS.name : LIMITS.shortText;
    if (typeof raw !== 'string' || raw.length > max) throw new ValidationError(`${field} must be text of at most ${max} characters`);
    return [field, raw.trim()];
  })) as Pick<PersonInput, typeof FIELDS[number]>;
  if (!text.name) throw new ValidationError('Name is required');
  const emails = input['emails'] ?? [];
  if (!Array.isArray(emails) || emails.length > LIMITS.emails ||
    emails.some(email => typeof email !== 'string' || email.length > LIMITS.emailLength || !EMAIL.test(email.trim()))) {
    throw new ValidationError('Provide up to 20 valid email addresses');
  }
  const count = input['emailCount'] ?? null;
  if (count !== null && (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)) {
    throw new ValidationError('Email count must be a non-negative whole number or empty');
  }
  return { ...text, emails: [...new Set((emails as string[]).map(email => email.trim().toLowerCase()))], emailCount: count,
    ...(input['keepInTouchDays'] !== undefined ? { keepInTouchDays: keepInTouchDays(input['keepInTouchDays']) } : {}) };
}

export function personFromRow(row: Record<string, unknown>): Person {
  return {
    id: String(row['id']), name: String(row['name']), emails: row['emails'] as string[],
    organisation: String(row['organisation']), role: String(row['role']), notes: String(row['notes']),
    threads: String(row['threads']), source: String(row['source']), sourcePeriod: String(row['source_period']),
    contactGroup: String(row['contact_group']), emailCount: row['email_count'] as number | null,
    keepInTouchDays: typeof row['keep_in_touch_days'] === 'number' ? row['keep_in_touch_days'] : null,
    createdAt: new Date(String(row['created_at'])).toISOString(), updatedAt: new Date(String(row['updated_at'])).toISOString(),
  };
}

const PEOPLE_MATCHES = `FROM people
  WHERE $1 = '' OR concat_ws(' ',name,organisation,role,array_to_string(emails,' '),threads,notes) ILIKE $2
  ORDER BY lower(name),id`;
export function contactSearchValues(query: string): [string, string] {
  return [query, `%${query.replace(/[\\%_]/g, '\\$&')}%`];
}

export async function listPeople(db: Pool, query: string): Promise<Person[]> {
  const { rows } = await db.query(`SELECT * ${PEOPLE_MATCHES}`, contactSearchValues(query));
  return rows.map(personFromRow);
}

type ContactMatch = Pick<Person, 'id' | 'name' | 'organisation' | 'role' | 'emails' | 'contactGroup' | 'keepInTouchDays'>;
export interface ContactMatches { people: ContactMatch[]; totalMatches: number }

/** Scope is checked by the caller. Match private text without returning it to a search caller. */
export async function findContactMatches(db: Pool, search: string): Promise<ContactMatches> {
  const query = search.trim();
  if (!query) throw new ValidationError('A contact search term is required');
  const { rows } = await db.query<ContactMatch & { totalMatches: number }>(
    `SELECT id, name, organisation, role, emails, contact_group AS "contactGroup",
       keep_in_touch_days AS "keepInTouchDays", (count(*) OVER ())::int AS "totalMatches"
     ${PEOPLE_MATCHES} LIMIT 10`, contactSearchValues(query));
  return {
    people: rows.map(({ totalMatches: _total, ...person }) => person),
    totalMatches: rows[0]?.totalMatches ?? 0,
  };
}

export async function getPerson(db: Pool, id: string): Promise<Person> {
  const { rows } = await db.query<Record<string, unknown>>('SELECT * FROM people WHERE id::text=$1', [id]);
  if (!rows[0]) throw new NotFoundError('Person');
  return personFromRow(rows[0]);
}

export async function createNamedPerson(client: PoolClient, name: string): Promise<Person> {
  return writePerson(client, validatePerson({ name }), randomUUID());
}

async function writePerson(client: PoolClient, input: PersonInput, id: string): Promise<Person> {
  const { rows: conflicts } = await client.query('SELECT id FROM people WHERE emails && $1::text[] AND id<>$2', [input.emails, id]);
  if (conflicts.length) throw new ValidationError('An email address already belongs to another person. Edit that contact instead.');
  const { rows } = await client.query<Record<string, unknown>>(`INSERT INTO people
    (id,name,emails,organisation,role,notes,threads,source,source_period,contact_group,email_count,keep_in_touch_days)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
    ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,emails=EXCLUDED.emails,organisation=EXCLUDED.organisation,
      role=EXCLUDED.role,notes=EXCLUDED.notes,threads=EXCLUDED.threads,source=EXCLUDED.source,
      source_period=EXCLUDED.source_period,contact_group=EXCLUDED.contact_group,email_count=EXCLUDED.email_count,
      keep_in_touch_days=CASE WHEN $13::boolean THEN EXCLUDED.keep_in_touch_days ELSE people.keep_in_touch_days END,updated_at=NOW()
    RETURNING *`, [id, input.name, input.emails, input.organisation, input.role, input.notes, input.threads,
    input.source, input.sourcePeriod, input.contactGroup, input.emailCount, input.keepInTouchDays ?? null, input.keepInTouchDays !== undefined]);
  return personFromRow(rows[0]!);
}

/** Marks a contact as key (keep in touch every N working days) or clears it, without touching the rest of the record. */
export async function setKeepInTouch(db: Pool, id: string, value: unknown): Promise<Person> {
  const days = keepInTouchDays(value);
  const { rows } = await db.query<Record<string, unknown>>(
    'UPDATE people SET keep_in_touch_days=$2, updated_at=NOW() WHERE id::text=$1 RETURNING *', [id, days]);
  if (!rows[0]) throw new NotFoundError('Person');
  return personFromRow(rows[0]);
}

export async function contactTransaction<T>(db: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  return transaction(db, async client => {
    // Serialise contact writes so concurrent imports cannot claim the same email.
    await client.query('SELECT pg_advisory_xact_lock(741903, 85)');
    return run(client);
  });
}

export async function savePerson(db: Pool, value: unknown, id?: string): Promise<Person> {
  const input = validatePerson(value);
  return contactTransaction(db, async client => {
    if (id) {
      const { rows } = await client.query('SELECT id FROM people WHERE id::text=$1', [id]);
      if (!rows.length) throw new NotFoundError('Person');
    }
    return writePerson(client, input, id ?? randomUUID());
  });
}

export async function deletePerson(db: Pool, id: string): Promise<void> {
  const { rowCount } = await db.query('DELETE FROM people WHERE id::text=$1', [id]);
  if (!rowCount) throw new NotFoundError('Person');
}

/** Reimporting the same report updates its snapshot, never adds the counts again. */
export async function importPeople(db: Pool, values: unknown): Promise<{ created: number; updated: number }> {
  if (!Array.isArray(values) || !values.length || values.length > LIMITS.import) throw new ValidationError('Import between 1 and 500 people');
  const contacts = values.map(validatePerson);
  return contactTransaction(db, async client => {
    let created = 0;
    let updated = 0;
    for (const contact of contacts) {
      const { rows } = await client.query<Record<string, unknown>>(`SELECT * FROM people
        WHERE emails && $1::text[] OR (lower(name)=lower($2) AND organisation=$3)`, [contact.emails, contact.name, contact.organisation]);
      if (rows.length > 1) throw new ValidationError(`Multiple existing contacts match ${contact.name}; resolve these contacts before importing.`);
      const existing = rows[0] ? personFromRow(rows[0]) : null;
      const input = existing ? {
        ...contact, emails: [...new Set([...existing.emails, ...contact.emails])],
        role: existing.role || contact.role, notes: existing.notes || contact.notes,
        // The keep-in-touch cadence is the owner's own setting: a report import never changes it.
        keepInTouchDays: existing.keepInTouchDays,
      } : contact;
      await writePerson(client, input, existing?.id ?? randomUUID());
      if (existing) updated++; else created++;
    }
    return { created, updated };
  });
}
