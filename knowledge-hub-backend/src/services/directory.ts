import type { Pool } from 'pg';
import { ValidationError } from '../types/errors.js';
import { companyWithPeople, contactRelationships, listCompanies, type Company, type CompanyPerson, type ContactRelationship } from './companies.js';
import { findContactMatches, getPerson, listPeople, type Person } from './people.js';

const MAX_SEARCH = 200;
const TEXT_LIMIT = 3000;
const COMPANY_PEOPLE_PAGE = 25;

function directoryQuery(value: unknown): string {
  const query = value ?? '';
  if (typeof query !== 'string' || query.length > MAX_SEARCH) {
    throw new ValidationError(`Search must be text of at most ${MAX_SEARCH} characters`);
  }
  return query.trim();
}

export async function searchPeople(db: Pool, value: unknown): Promise<Person[]> {
  return listPeople(db, directoryQuery(value));
}

export async function searchCompanies(db: Pool, value: unknown): Promise<Company[]> {
  return listCompanies(db, directoryQuery(value));
}

export interface ContactDetail {
  person: Person & { notesTruncated: boolean; threadsTruncated: boolean };
  relationships: ContactRelationship[];
}

export async function readContactDetail(db: Pool, id: string): Promise<ContactDetail> {
  const person = await getPerson(db, id);
  return {
    person: {
      ...person,
      notes: person.notes.slice(0, TEXT_LIMIT), notesTruncated: person.notes.length > TEXT_LIMIT,
      threads: person.threads.slice(0, TEXT_LIMIT), threadsTruncated: person.threads.length > TEXT_LIMIT,
    },
    relationships: await contactRelationships(db, person.id),
  };
}

export const directoryReader = { search: findContactMatches, detail: readContactDetail };
export type DirectoryReader = typeof directoryReader;

export async function readOpenCompany(db: Pool, id: string, offset: unknown = 0): Promise<{
  company: Company; people: CompanyPerson[]; nextOffset: number | null;
}> {
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
    throw new ValidationError('The people offset must be a non-negative integer.');
  }
  const { company, people } = await companyWithPeople(db, id, { limit: COMPANY_PEOPLE_PAGE + 1, offset });
  return { company, people: people.slice(0, COMPANY_PEOPLE_PAGE),
    nextOffset: people.length > COMPANY_PEOPLE_PAGE ? offset + COMPANY_PEOPLE_PAGE : null };
}
