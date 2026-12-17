import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { contactSearchValues, contactTransaction } from './people.js';
import { NotFoundError, ValidationError } from '../types/errors.js';

export interface CompanyInput { name: string; description: string; website: string; projectIds: string[] }
export interface Company extends CompanyInput { id: string }
export interface ProjectRole { projectId: string; role: string; companyId: string | null }
export interface PersonRelationships { companyId: string | null; assignments: ProjectRole[] }
export interface ContactRelationship {
  companyId: string | null; company: string | null; projectId: string | null;
  project: string | null; role: string | null; representedCompany: string | null;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PROJECTS = 100;
const NAME_LIMIT = 200;
const DESCRIPTION_LIMIT = 10000;
const WEBSITE_LIMIT = 2000;
const ROLE_LIMIT = 1000;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('A record is required');
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string' || value.length > max) throw new ValidationError(`${label} must be text of at most ${max} characters`);
  return value.trim();
}
function companyId(value: unknown): string | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !UUID.test(value)) throw new ValidationError('Choose a valid company');
  return value.toLowerCase();
}
export function validateCompany(value: unknown): CompanyInput {
  const input = object(value);
  const name = text(input['name'], NAME_LIMIT, 'Company name');
  if (!name) throw new ValidationError('Company name is required');
  const description = text(input['description'] ?? '', DESCRIPTION_LIMIT, 'Description');
  const website = text(input['website'] ?? '', WEBSITE_LIMIT, 'Website');
  if (website) {
    let url: URL;
    try { url = new URL(website); } catch { throw new ValidationError('Website must be an http or https URL'); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new ValidationError('Website must be an http or https URL');
  }
  const projects = input['projectIds'] ?? [];
  if (!Array.isArray(projects) || projects.length > MAX_PROJECTS) throw new ValidationError('Choose up to 100 workstreams');
  const projectIds = [...new Set(projects.map(id => text(id, NAME_LIMIT, 'Workstream ID')))];
  if (projectIds.some(id => !id)) throw new ValidationError('Workstream IDs cannot be empty');
  return { name, description, website, projectIds };
}
export function validatePersonRelationships(value: unknown): PersonRelationships {
  const input = object(value);
  const company = companyId(input['companyId']);
  const assignments = input['assignments'];
  if (!Array.isArray(assignments) || assignments.length > MAX_PROJECTS) throw new ValidationError('Choose up to 100 workstream roles');
  const roles = assignments.map(value => {
    const row = object(value);
    const projectId = text(row['projectId'], NAME_LIMIT, 'Workstream ID');
    if (!projectId) throw new ValidationError('Choose a workstream for each role');
    return { projectId, role: text(row['role'] ?? '', ROLE_LIMIT, 'Workstream role'), companyId: companyId(row['companyId'] ?? null) };
  });
  if (new Set(roles.map(role => role.projectId)).size !== roles.length) throw new ValidationError('Each workstream can have only one role per person');
  return { companyId: company, assignments: roles };
}

const COMPANY_SELECT = `SELECT c.id::text,c.name,c.description,c.website,
  COALESCE((SELECT json_agg(link.project_id ORDER BY link.project_id) FROM (
    SELECT cp.project_id FROM company_projects cp WHERE cp.company_id=c.id
    UNION SELECT r.project_id FROM person_project_roles r WHERE r.company_id=c.id
  ) link),'[]'::json) AS "projectIds"
  FROM companies c`;

export async function listCompanies(db: Pool, query = ''): Promise<Company[]> {
  return (await db.query<Company>(`${COMPANY_SELECT} WHERE $1='' OR c.name ILIKE $2 ORDER BY lower(c.name),c.id`, contactSearchValues(query))).rows;
}
export async function getCompany(db: Pool, id: string): Promise<Company> {
  const row = (await db.query<Company>(`${COMPANY_SELECT} WHERE c.id::text=$1`, [id])).rows[0];
  if (!row) throw new NotFoundError('Company');
  return row;
}
export async function saveCompany(db: Pool, value: unknown, id?: string): Promise<Company> {
  return contactTransaction(db, client => saveCompanyInTransaction(client, value, id));
}
export async function saveCompanyInTransaction(client: PoolClient, value: unknown, id?: string): Promise<Company> {
  const input = validateCompany(value);
  const key = id ?? randomUUID();
  const duplicate = await client.query('SELECT id FROM companies WHERE lower(trim(name))=lower($1) AND id::text<>$2', [input.name, key]);
  if (duplicate.rows.length) throw new ValidationError('A company with this name already exists. Select the existing company.');
  if (id) {
    const updated = await client.query('UPDATE companies SET name=$2,description=$3,website=$4,updated_at=now() WHERE id::text=$1 RETURNING id', [id, input.name, input.description, input.website]);
    if (!updated.rows.length) throw new NotFoundError('Company');
  } else await client.query('INSERT INTO companies(id,name,description,website) VALUES($1,$2,$3,$4)', [key, input.name, input.description, input.website]);
  const projects = await client.query('SELECT id FROM projects WHERE id=ANY($1::text[])', [input.projectIds]);
  if (projects.rows.length !== input.projectIds.length) throw new ValidationError('One or more selected workstreams no longer exist');
  // Preserve the client/partner role of links that remain selected.
  await client.query('DELETE FROM company_projects WHERE company_id=$1 AND NOT (project_id=ANY($2::text[]))', [key, input.projectIds]);
  for (const projectId of input.projectIds) await client.query('INSERT INTO company_projects(company_id,project_id) VALUES($1,$2) ON CONFLICT (company_id,project_id) DO NOTHING', [key, projectId]);
  return { id: key, ...input };
}

/** The employer is independent of the company represented on a specific workstream. */
export async function contactRelationships(db: Pool, personId: string): Promise<ContactRelationship[]> {
  const { rows } = await db.query<ContactRelationship>(
    `SELECT c.id AS "companyId", c.name AS company, r.project_id AS "projectId", pr.name AS project, r.role,
        represented.name AS "representedCompany"
      FROM people p LEFT JOIN companies c ON c.id=p.company_id
      LEFT JOIN person_project_roles r ON r.person_id=p.id
      LEFT JOIN projects pr ON pr.id=r.project_id
      LEFT JOIN companies represented ON represented.id=r.company_id
      WHERE p.id::text=$1 ORDER BY r.project_id LIMIT 50`, [personId]);
  return rows;
}

export async function getPersonRelationships(db: Pool, id: string): Promise<PersonRelationships> {
  const person = (await db.query<{ companyId: string | null }>('SELECT company_id::text AS "companyId" FROM people WHERE id::text=$1', [id])).rows[0];
  if (!person) throw new NotFoundError('Person');
  const roles = await db.query<ProjectRole>('SELECT project_id AS "projectId",role,company_id::text AS "companyId" FROM person_project_roles WHERE person_id::text=$1 ORDER BY project_id', [id]);
  return { companyId: person.companyId, assignments: roles.rows };
}
export async function savePersonRelationships(db: Pool, id: string, value: unknown): Promise<PersonRelationships> {
  const input = validatePersonRelationships(value);
  return contactTransaction(db, async client => {
    const person = await client.query('SELECT id FROM people WHERE id::text=$1 FOR UPDATE', [id]);
    if (!person.rows.length) throw new NotFoundError('Person');
    const companyIds = [...new Set([input.companyId, ...input.assignments.map(row => row.companyId)].filter((key): key is string => key !== null))];
    const companies = await client.query('SELECT id FROM companies WHERE id::text=ANY($1::text[])', [companyIds]);
    if (companies.rows.length !== companyIds.length) throw new ValidationError('One or more selected companies no longer exist');
    const projectIds = input.assignments.map(row => row.projectId);
    const projects = await client.query('SELECT id FROM projects WHERE id=ANY($1::text[])', [projectIds]);
    if (projects.rows.length !== projectIds.length) throw new ValidationError('One or more selected workstreams no longer exist');
    await client.query('UPDATE people SET company_id=$2,updated_at=now() WHERE id::text=$1', [id, input.companyId]);
    await client.query('DELETE FROM person_project_roles WHERE person_id::text=$1', [id]);
    for (const role of input.assignments) {
      await client.query('INSERT INTO person_project_roles(person_id,project_id,company_id,role) VALUES($1,$2,$3,$4)', [id, role.projectId, role.companyId, role.role]);
    }
    return input;
  });
}

export interface CompanyPerson { id: string; name: string; projectId: string | null; role: string }

export async function companyWithPeople(db: Pool, id: string, page?: { limit: number; offset: number }): Promise<{
  company: Company; people: CompanyPerson[];
}> {
  const company = await getCompany(db, id);
  const { rows: people } = await db.query<CompanyPerson>(`
    SELECT p.id::text,p.name,r.project_id AS "projectId",COALESCE(r.role,p.role) AS role
    FROM people p LEFT JOIN person_project_roles r ON r.person_id=p.id AND r.company_id::text=$1
    WHERE p.company_id::text=$1 OR r.company_id::text=$1 ORDER BY lower(p.name),r.project_id,p.id
    LIMIT $2 OFFSET $3`, [id, page?.limit ?? null, page?.offset ?? 0]);
  return { company, people };
}

export async function companyPeople(db: Pool, id: string): Promise<CompanyPerson[]> {
  return (await companyWithPeople(db, id)).people;
}
