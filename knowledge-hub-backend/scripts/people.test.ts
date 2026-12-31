import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { getDb } from '../src/db/db.js';
import { env } from '../src/config/env.js';
import { findContactMatches, getPerson, importPeople, listPeople, savePerson, setKeepInTouch, validatePerson } from '../src/services/people.js';
import { readContactDetail, type DirectoryReader } from '../src/services/directory.js';
import { listCompanies, savePersonRelationships, type ContactRelationship } from '../src/services/companies.js';
import { ValidationError } from '../src/types/errors.js';
import { listAgenda, openAgendaByPerson, setAgendaItemRaised, toRaiseFor } from '../src/services/personAgenda.js';
import { buildPeopleContext } from '../src/services/peopleContext.js';
import { createPeopleRouter, peopleRouter } from '../src/routes/people.js';
import { createCompaniesRouter, companiesRouter } from '../src/routes/companies.js';
import { executeToolCall } from '../src/ai/chatTools.js';
import { resolveRetrievalScope } from '../src/ai/knowledge/retrievalScope.js';
import { pageHasExcludedSource } from '../src/services/knowledge/pageExclusions.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { findLinkTargets, entityBacklinks, linkPreview, resolveNoteLinks } from '../src/services/noteLinks.js';

const personInput = { name: 'Example Person', emails: ['Example@Example.com'], organisation: 'Example Org',
  role: 'Manager', notes: 'Personal context', threads: 'Planning', source: 'Email report', sourcePeriod: '1-14 October 2026',
  contactGroup: 'Regular', emailCount: 3 };

test('people validate names, text, emails and frequency without coercing invalid input', () => {
  assert.deepEqual(validatePerson({ name: 'Example', emails: ['A@example.com', 'a@example.com'] }).emails, ['a@example.com']);
  for (const bad of [null, [], { name: 42 }, { name: '' }, { name: 'x', emails: ['bad address'] },
    { name: 'x', emailCount: -1 }, { name: 'x', emailCount: '2' }, { name: 'x', notes: 'x'.repeat(10001) }]) {
    assert.throws(() => validatePerson(bad));
  }
});

// Retain the pre-cutover projections only here, never as a second live code path.
function previousQuery(value: unknown): string {
  const q = value ?? '';
  if (typeof q !== 'string' || q.length > 200) throw new ValidationError('Search must be text of at most 200 characters');
  return q.trim();
}

const previousDirectory: DirectoryReader = {
  async search(db, search) {
    const matches = await listPeople(db, search);
    return {
      people: matches.slice(0, 10).map(({ id, name, organisation, role, emails, contactGroup, keepInTouchDays }) =>
        ({ id, name, organisation, role, emails, contactGroup, keepInTouchDays })),
      totalMatches: matches.length,
    };
  },
  async detail(db, id) {
    const person = await getPerson(db, id);
    const { rows: relationships } = await db.query<ContactRelationship>(
      `SELECT c.id AS "companyId",c.name AS company,r.project_id AS "projectId",pr.name AS project,r.role,
          represented.name AS "representedCompany"
        FROM people p LEFT JOIN companies c ON c.id=p.company_id
        LEFT JOIN person_project_roles r ON r.person_id=p.id
        LEFT JOIN projects pr ON pr.id=r.project_id
        LEFT JOIN companies represented ON represented.id=r.company_id
        WHERE p.id::text=$1 ORDER BY r.project_id LIMIT 50`, [person.id]);
    return { person: { ...person, notes: person.notes.slice(0, 3000), notesTruncated: person.notes.length > 3000,
      threads: person.threads.slice(0, 3000), threadsTruncated: person.threads.length > 3000 }, relationships };
  },
};

async function directoryFixture(t: TestContext) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE notes(id UUID PRIMARY KEY,content TEXT,status TEXT DEFAULT 'active',updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE sparks(id UUID PRIMARY KEY,body TEXT,created_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE canvases(id UUID PRIMARY KEY,title TEXT,canvas_type TEXT,deleted_at TIMESTAMPTZ,updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT,lifecycle_state TEXT,updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE tasks(id UUID PRIMARY KEY,title TEXT,archived BOOLEAN,updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE use_cases(id UUID PRIMARY KEY,title TEXT,stage TEXT,updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE content_items(id UUID PRIMARY KEY,title TEXT,url TEXT,source TEXT,published_at TIMESTAMPTZ,indexed_at TIMESTAMPTZ);
    CREATE TABLE athena_memories(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),kind TEXT,content TEXT,scope_type TEXT,
      scope_value TEXT,status TEXT,origin TEXT,created_at TIMESTAMPTZ DEFAULT NOW());
  `);
  for (const filename of ['064_note_list_metadata.sql', '082_note_links.sql', '085_people.sql', '085_people.sql', '093_company_people_relationships.sql', '195_chief_of_staff.sql']) {
    await db.exec(await readFile(new URL(`../src/db/migrations/${filename}`, import.meta.url), 'utf8'));
  }
  await db.exec(await readFile(new URL('../src/db/migrations/283_existing_tool_guidance.sql', import.meta.url), 'utf8'));
  const pool = getDb();
  const run = async (sql: string, args?: unknown[]) => {
    const result = await db.query(sql, args);
    return { ...result, rowCount: result.affectedRows ?? result.rows.length };
  };
  const query = t.mock.method(pool, 'query', run);
  const connect = t.mock.method(pool, 'connect', async () => ({ query: run, release: () => {} }));
  const app = express();
  app.use(express.json());
  // Exercise the replacement at the same URLs, without adding a switch to the live app.
  let candidateReads = false;
  const previousPeople = createPeopleRouter(async (db, value) => listPeople(db, previousQuery(value)));
  const previousCompanies = createCompaniesRouter(async (db, value) => listCompanies(db, previousQuery(value)));
  app.use('/people', (req, res, next) => (candidateReads ? peopleRouter : previousPeople)(req, res, next));
  app.use('/companies', (req, res, next) => (candidateReads ? companiesRouter : previousCompanies)(req, res, next));
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => { server.once('listening', resolve); });
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  return { db, pool, query, connect, base: `${origin}/people`, companies: `${origin}/companies`,
    useCandidate: (enabled: boolean) => { candidateReads = enabled; } };
}

test('people tools read updated guidance from settings', async t => {
  const { db, pool } = await directoryFixture(t);
  const read = () => executeToolCall(pool, 'read_people', JSON.stringify({ search: 'nobody' }));
  const initial = await read();
  assert.ok(initial && typeof initial === 'object' && 'guidance' in initial);
  assert.match(String(initial.guidance), /saved contact records/);
  await db.query(`UPDATE athena_memories SET content=$1 WHERE scope_value='contacts-search-guidance'`, ['Updated directory guidance']);
  const updated = await read();
  assert.ok(updated && typeof updated === 'object' && 'guidance' in updated);
  assert.equal(updated.guidance, 'Updated directory guidance');
});

test('directory reads preserve literal search, ordered identities, role projections and restricted turns', async t => {
  const { db, pool, query, connect, base, companies, useCandidate } = await directoryFixture(t);
  const employer = '00000000-0000-4000-8000-000000000001';
  const partner = '00000000-0000-4000-8000-000000000002';
  await db.query(`INSERT INTO companies(id,name,description) VALUES
    ($1,'Example %_',''), ($2,'Partner','Example %_')`, [employer, partner]);
  await db.exec(`INSERT INTO projects(id,name) VALUES ('a','First'), ('b','Second');
    INSERT INTO people(id,name,notes,company_id)
    SELECT ('10000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
      CASE WHEN n=11 THEN 'Directory Alpha' ELSE 'Directory Same' END,
      repeat('x',3001), (SELECT id FROM companies WHERE name='Example %_')
    FROM generate_series(11,1,-1) n;`);
  const ids = [11, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
  const id = ids[0]!;
  await db.query(`INSERT INTO person_project_roles(person_id,project_id,role,company_id)
    VALUES ($1,'b','Advisor',NULL), ($1,'a','Delegate',$2)`, [id, partner]);
  const read = async (url: string) => {
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
    const body: unknown = await response.json();
    assert.ok(body && typeof body === 'object' && 'success' in body && 'data' in body);
    assert.equal(body.success, true);
    return body.data;
  };
  const before = query.mock.callCount();
  const people = await read(`${base}?q=%20directory%20`);
  assert.equal(query.mock.callCount() - before, 1);
  assert.ok(Array.isArray(people));
  assert.deepEqual(people.map(person => person.id), ids);
  assert.deepEqual(await read(`${base}/${id}`), people[0]);
  assert.deepEqual(await read(`${companies}?q=%25_`), [await read(`${companies}/${employer}`)]);
  for (const url of [base, companies]) {
    for (const term of [undefined, '  ', ' Directory ', '%_', 'x'.repeat(200)]) {
      const target = term === undefined ? url : `${url}?q=${encodeURIComponent(term)}`;
      const start = query.mock.callCount();
      const prior = await read(target);
      assert.equal(query.mock.callCount() - start, 1);
      useCandidate(true);
      assert.deepEqual(await read(target), prior);
      assert.equal(query.mock.callCount() - start, 2);
      useCandidate(false);
      assert.deepEqual(await read(target), prior);
      assert.equal(query.mock.callCount() - start, 3);
    }
  }
  const relationships = await read(`${base}/${id}/relationships`);
  assert.deepEqual(relationships, {
    companyId: employer, assignments: [
      { projectId: 'a', role: 'Delegate', companyId: partner },
      { projectId: 'b', role: 'Advisor', companyId: null },
    ],
  });
  assert.deepEqual(await read(`${companies}/${partner}`),
    { id: partner, name: 'Partner', description: 'Example %_', website: '', projectIds: ['a'] });
  await db.query(`INSERT INTO company_projects(company_id,project_id) VALUES ($1,'b'),($1,'a')`, [partner]);
  const company = await read(`${companies}/${partner}`);
  assert.deepEqual(company, { id: partner, name: 'Partner', description: 'Example %_', website: '', projectIds: ['a', 'b'] });
  assert.deepEqual(await read(`${companies}/${partner}/people`), [
    { id, name: 'Directory Alpha', projectId: 'a', role: 'Delegate' },
  ]);
  for (const url of [base, companies]) {
    assert.deepEqual(await read(`${url}?q=${'z'.repeat(200)}`), []);
    const count = query.mock.callCount();
    for (const enabled of [false, true, false]) {
      useCandidate(enabled);
      for (const invalid of ['q=a&q=b', `q=${'z'.repeat(201)}`, `q=%20${'z'.repeat(200)}`, `q=${'%20'.repeat(201)}`]) {
        const response = await fetch(`${url}?${invalid}`);
        assert.equal(response.status, 422);
        assert.deepEqual(await response.json(), { success: false, error: {
          code: 'VALIDATION_ERROR', message: 'Search must be text of at most 200 characters', fields: {},
        } });
      }
    }
    assert.equal(query.mock.callCount(), count);
    const missing = await fetch(`${url}/missing`);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { success: false, error: {
      code: 'NOT_FOUND', message: `${url === base ? 'Person' : 'Company'} not found`,
    } });
  }
  const baseline = (args: string) => executeToolCall(pool, 'read_people', args, undefined, { directory: previousDirectory });
  const matches = await baseline(JSON.stringify({ search: 'Directory' }));
  assert.ok(matches && typeof matches === 'object' && 'people' in matches && Array.isArray(matches.people));
  assert.ok('totalMatches' in matches && matches.totalMatches === 11);
  assert.deepEqual(matches.people.map(person => person.id), ids.slice(0, 10));
  assert.ok(matches.people.every(person => !('notes' in person) && !('threads' in person)));
  const lookup = query.mock.callCount();
  const candidate = await findContactMatches(pool, ' Directory ');
  assert.equal(query.mock.callCount() - lookup, 1);
  assert.equal(candidate.totalMatches, matches.totalMatches);
  const withUrl = <T extends { id: string }>(person: T) => ({
    ...person, url: `${env.FRONTEND_BASE_URL}/people?personId=${person.id}`,
  });
  assert.deepEqual(candidate.people.map(withUrl), matches.people);
  const dispatch = (args: string) => executeToolCall(pool, 'read_people', args);
  const searchStart = query.mock.callCount();
  assert.deepEqual(await dispatch(JSON.stringify({ search: ' Directory ' })), matches);
  assert.equal(query.mock.callCount() - searchStart, 3);
  assert.deepEqual(await baseline(JSON.stringify({ search: 'Directory' })), matches);
  const request = JSON.stringify({ personId: id });
  const detail = await baseline(request);
  assert.ok(detail && typeof detail === 'object' && 'person' in detail && 'relationships' in detail);
  assert.ok(detail.person && typeof detail.person === 'object' && 'notes' in detail.person && 'notesTruncated' in detail.person);
  assert.equal(detail.person.notes, 'x'.repeat(3000));
  assert.equal(detail.person.notesTruncated, true);
  assert.deepEqual(detail.relationships, [
    { companyId: employer, company: 'Example %_', projectId: 'a', project: 'First', role: 'Delegate', representedCompany: 'Partner' },
    { companyId: employer, company: 'Example %_', projectId: 'b', project: 'Second', role: 'Advisor', representedCompany: null },
  ]);
  const detailStart = query.mock.callCount();
  const selected = await readContactDetail(pool, id);
  assert.equal(query.mock.callCount() - detailStart, 2);
  assert.deepEqual(withUrl(selected.person), detail.person);
  assert.deepEqual(selected.relationships, detail.relationships);
  const detailCalls = query.mock.callCount();
  assert.deepEqual(await dispatch(request), detail);
  assert.equal(query.mock.callCount() - detailCalls, 3);
  assert.deepEqual(await baseline(request), detail);
  for (const args of [{}, { search: ' ' }, { search: 3 }, { personId: false }, { search: '%_' },
    { search: 'x'.repeat(200) }, { search: 'no such name' }, { personId: '00000000-0000-4000-8000-000000000099' }]) {
    const raw = JSON.stringify(args);
    const start = query.mock.callCount();
    const prior = await baseline(raw);
    const reads = query.mock.callCount() - start;
    assert.deepEqual(await dispatch(raw), prior);
    assert.equal(query.mock.callCount() - start, reads * 2);
    assert.deepEqual(await baseline(raw), prior);
    assert.equal(query.mock.callCount() - start, reads * 3);
  }
  const retrievalScope = resolveRetrievalScope('Discover today', [], new Date('2026-10-24T05:15:00Z'));
  assert.ok(retrievalScope);
  const agenda = JSON.stringify({ action: 'add', personId: id, text: 'Confirm the workstream' });
  const count = query.mock.callCount();
  for (const invalid of ['null', 'true', '[]', '"Directory"']) {
    assert.deepEqual(await dispatch(invalid), { error: 'Malformed tool arguments — expected a JSON object.' });
  }
  for (const restriction of [{ strictProjectId: 'a' }, { excludedIds: new Set([id]) }, { excludedIds: new Set(['other']) },
    { exclusionsFailed: true }, { retrievalScope }]) {
    for (const args of [request, JSON.stringify({ search: 'Directory' })]) {
      const denied = await executeToolCall(pool, 'read_people', args, undefined, restriction);
      assert.deepEqual(denied, { error: 'People contacts are unavailable under this conversation’s source restrictions.' });
      assert.deepEqual(await executeToolCall(pool, 'read_people', args, undefined, { ...restriction, directory: previousDirectory }), denied);
    }
    const refused = await executeToolCall(pool, 'manage_person_agenda', agenda, undefined, restriction);
    assert.deepEqual(refused, { error: 'This is unavailable under this conversation’s source restrictions.' });
  }
  assert.equal(query.mock.callCount(), count);
  assert.equal(connect.mock.callCount(), 0);
  assert.deepEqual(await read(`${base}?q=directory`), people);

  const denied = await executeToolCall(pool, 'manage_person_agenda', agenda, undefined, { readOnly: true });
  assert.ok(denied && typeof denied === 'object' && 'error' in denied);
  assert.deepEqual(await read(`${base}/${id}/agenda`), []);
  useCandidate(true);
  const receipt = await executeToolCall(pool, 'manage_person_agenda', agenda);
  assert.ok(receipt && typeof receipt === 'object' && 'added' in receipt);
  assert.ok(receipt.added && typeof receipt.added === 'object' && 'createdBy' in receipt.added);
  assert.equal(receipt.added.createdBy, 'athena');
  assert.ok('id' in receipt.added && typeof receipt.added.id === 'string' && receipt.added.id);
  assert.ok('personId' in receipt.added && receipt.added.personId === id);
  assert.deepEqual(await read(`${base}?q=directory`), people);
  assert.deepEqual(await read(`${base}/${id}/agenda`), [receipt.added]);
  assert.deepEqual(await readContactDetail(pool, id), selected);
  useCandidate(false);
  assert.deepEqual(await read(`${base}?q=directory`), people);
  assert.deepEqual(await executeToolCall(pool, 'read_people', request), detail);
  const rejected = await fetch(`${companies}/${partner}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Uncommitted rename', projectIds: ['missing'] }),
  });
  assert.equal(rejected.status, 422);
  assert.deepEqual(await rejected.json(), { success: false, error: {
    code: 'VALIDATION_ERROR', message: 'One or more selected workstreams no longer exist', fields: {},
  } });
  assert.deepEqual(await read(`${companies}/${partner}`), company);
  assert.deepEqual(await read(`${base}/${id}/relationships`), relationships);
  assert.deepEqual(await read(`${base}/${id}/agenda`), [receipt.added]);
  assert.deepEqual(await read(`${base}/${id}`), people[0]);
});

test('the open company reader follows the saved selection, pages equal names and refuses restricted or substituted IDs', async t => {
  const { db, pool, query, companies } = await directoryFixture(t);
  const id = '00000000-0000-4000-8000-000000000001';
  await db.query(`INSERT INTO companies(id,name,description) VALUES ($1,'Selected',repeat('d',3001))`, [id]);
  await db.query(`INSERT INTO people(id,name,company_id) SELECT gen_random_uuid(),'Same',$1 FROM generate_series(1,26)`, [id]);
  const read = (offset: number) => executeToolCall(pool, 'read_open_company', JSON.stringify({ offset }), undefined,
    { openCompanyId: id, readOnly: true });
  const all = await (await fetch(`${companies}/${id}/people`)).json() as { data: unknown[] };
  const company = await (await fetch(`${companies}/${id}`)).json() as { data: unknown };
  assert.equal(all.data.length, 26);
  assert.deepEqual(await read(0), { company: company.data, people: all.data.slice(0, 25), nextOffset: 25 });
  assert.deepEqual(await read(25), { company: company.data, people: all.data.slice(25), nextOffset: null });
  const before = query.mock.callCount();
  const excludedIds = new Set(['other']);
  assert.equal(await pageHasExcludedSource(pool, { type: 'company', title: 'Selected', id }, undefined, excludedIds), true);
  for (const restriction of [{ excludedIds }, { exclusionsFailed: true }, { strictProjectId: 'a' }]) {
    assert.deepEqual(await executeToolCall(pool, 'read_open_company', '{}', undefined, { openCompanyId: id, ...restriction }),
      { error: 'People contacts are unavailable under this conversation’s source restrictions.' });
  }
  assert.deepEqual(await executeToolCall(pool, 'read_open_company', '{}'), { error: 'No company is selected.' });
  assert.deepEqual(await executeToolCall(pool, 'read_open_company', '{"id":"other"}', undefined, { openCompanyId: id }),
    { error: 'Only the selected company can be read.' });
  assert.equal(query.mock.callCount(), before);
});

test('directory reader reversal preserves a saved relationship and a failed replacement leaves it intact', async t => {
  const { db, pool, base, companies, useCandidate, connect } = await directoryFixture(t);
  const id = '10000000-0000-4000-8000-000000000088';
  const employer = '20000000-0000-4000-8000-000000000088';
  const represented = '30000000-0000-4000-8000-000000000088';
  await db.query(`INSERT INTO people(id,name) VALUES ($1,'Directory Member')`, [id]);
  await db.query(`INSERT INTO companies(id,name) VALUES ($1,'Directory Employer'), ($2,'Directory Partner')`, [employer, represented]);
  await db.query("INSERT INTO projects(id,name) VALUES ('work','Example workstream')");
  const assignment = { companyId: employer, assignments: [{ projectId: 'work', companyId: represented, role: 'Lead' }] };
  const endpoint = `${base}/${id}/relationships`;
  const save = (value: typeof assignment) => fetch(endpoint, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
  });
  useCandidate(true);
  const response = await save(assignment);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, data: assignment });
  const expected = { success: true, data: [
    { id: employer, name: 'Directory Employer', website: '', description: '', projectIds: [] },
    { id: represented, name: 'Directory Partner', website: '', description: '', projectIds: ['work'] },
  ] };
  assert.deepEqual(await (await fetch(`${companies}?q=Directory`)).json(), expected);
  useCandidate(false);
  const rejected = await save({ companyId: represented, assignments: [{ projectId: 'missing', companyId: employer, role: 'Changed' }] });
  assert.equal(rejected.status, 422);
  assert.deepEqual(await rejected.json(), { success: false, error: {
    code: 'VALIDATION_ERROR', message: 'One or more selected workstreams no longer exist', fields: {},
  } });
  assert.deepEqual(await (await fetch(endpoint)).json(), { success: true, data: assignment });
  assert.deepEqual(await (await fetch(`${companies}?q=Directory`)).json(), expected);
  assert.deepEqual(await (await fetch(`${companies}/${represented}/people`)).json(), { success: true, data: [
    { id, name: 'Directory Member', projectId: 'work', role: 'Lead' },
  ] });

  // Force the second insert to fail after the original assignments have already been removed.
  await db.exec(`INSERT INTO projects(id,name) VALUES ('other','Second workstream');
    CREATE UNIQUE INDEX fixture_role_conflict ON person_project_roles(person_id,role)`);
  const before = await readContactDetail(pool, id);
  const writes = connect.mock.callCount();
  await assert.rejects(savePersonRelationships(pool, id, { companyId: represented, assignments: [
    { projectId: 'work', companyId: employer, role: 'Changed' },
    { projectId: 'other', companyId: employer, role: 'Changed' },
  ] }), { code: '23505' });
  assert.equal(connect.mock.callCount(), writes + 1);
  assert.deepEqual(await readContactDetail(pool, id), before);
  assert.deepEqual(await (await fetch(endpoint)).json(), { success: true, data: assignment });
  for (const enabled of [true, false]) {
    useCandidate(enabled);
    assert.deepEqual(await (await fetch(`${companies}?q=Directory`)).json(), expected);
  }
});

test('company reader reversal preserves a retained client role and failed saves roll back the name and links', async t => {
  const { db, companies, useCandidate, connect } = await directoryFixture(t);
  await db.exec(`ALTER TABLE company_projects ADD COLUMN role text NOT NULL DEFAULT 'partner';
    INSERT INTO projects(id,name) VALUES ('keep','Retained'),('drop','Removed'),('add','New')`);
  const submit = (name: string, projectIds: string[], id?: string) => fetch(id ? `${companies}/${id}` : companies, {
    method: id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, projectIds }),
  });
  const created = await submit(' Example company ', ['keep', 'drop', 'keep']);
  assert.equal(created.status, 201);
  const { data: { id } } = await created.json() as { data: { id: string } };
  assert.ok(id);
  await db.query(`UPDATE company_projects SET role='client' WHERE company_id=$1 AND project_id='keep'`, [id]);
  useCandidate(true);
  const saved = { id, name: 'Directory %_ company', projectIds: ['add', 'keep'], description: '', website: '' };
  const updated = await submit(saved.name, saved.projectIds, id);
  assert.equal(updated.status, 200);
  assert.deepEqual(await updated.json(), { success: true, data: saved });
  const invalid = await submit('Rejected rename', ['missing'], id);
  assert.equal(invalid.status, 422);
  assert.deepEqual(await invalid.json(), { success: false, error: {
    code: 'VALIDATION_ERROR', message: 'One or more selected workstreams no longer exist', fields: {},
  } });
  const duplicate = await submit(` ${saved.name.toUpperCase()} `, []);
  assert.equal(duplicate.status, 422);
  for (const enabled of [true, false]) {
    useCandidate(enabled);
    assert.deepEqual(await (await fetch(`${companies}?q=%25_`)).json(), { success: true, data: [saved] });
    assert.deepEqual(await (await fetch(`${companies}/${id}`)).json(), { success: true, data: saved });
  }
  assert.deepEqual((await db.query('SELECT project_id,role FROM company_projects WHERE company_id=$1 ORDER BY project_id', [id])).rows,
    [{ project_id: 'add', role: 'partner' }, { project_id: 'keep', role: 'client' }]);
  assert.equal(connect.mock.callCount(), 4);
});

test('directory form changes retain identity and cadence, without replaying a save or overwriting another contact', async t => {
  const { pool, base, useCandidate, connect } = await directoryFixture(t);
  const other = await savePerson(pool, { name: 'Other', emails: ['other@example.org'] });
  const submit = (value: unknown, id?: string) => fetch(id ? `${base}/${id}` : base, {
    method: id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
  });
  const before = connect.mock.callCount();
  const response = await submit({ ...personInput, keepInTouchDays: 15 });
  assert.equal(response.status, 201);
  const created = await response.json() as { data: { id: string } };
  const id = created.data.id;
  assert.ok(id && id !== other.id);
  assert.deepEqual(created, { success: true, data: await getPerson(pool, id) });
  useCandidate(true);
  const update = await submit({ ...personInput, name: 'Directory Renamed', role: 'Chair' }, id);
  assert.equal(update.status, 200);
  const saved = await getPerson(pool, id);
  assert.deepEqual(await update.json(), { success: true, data: saved });
  assert.equal(saved.name, 'Directory Renamed');
  assert.equal(saved.role, 'Chair');
  assert.deepEqual(saved.emails, ['example@example.com']);
  assert.equal(saved.keepInTouchDays, 15);
  for (const enabled of [true, false]) {
    useCandidate(enabled);
    assert.deepEqual(await (await fetch(`${base}?q=Renamed`)).json(), { success: true, data: [saved] });
    assert.deepEqual(await (await fetch(`${base}/${id}`)).json(), { success: true, data: saved });
  }
  assert.equal(connect.mock.callCount(), before + 2);
  const conflict = await submit({ ...personInput, emails: ['OTHER@example.org'] }, id);
  assert.equal(conflict.status, 422);
  assert.deepEqual(await conflict.json(), { success: false, error: { code: 'VALIDATION_ERROR',
    message: 'An email address already belongs to another person. Edit that contact instead.', fields: {} } });
  assert.deepEqual(await getPerson(pool, other.id), other);
  assert.deepEqual(await getPerson(pool, id), saved);
  assert.equal(connect.mock.callCount(), before + 3);
});

test('contact projections match literal private fields, empty results and the saved role boundary', async t => {
  const { db, pool, query } = await directoryFixture(t);
  const id = '10000000-0000-4000-8000-000000000099';
  await db.query(`INSERT INTO people(id,name,notes,threads,emails,keep_in_touch_days)
    VALUES ($1,'Contact boundary',$2,repeat('t',3001),ARRAY['alias@example.invalid'],12)`, [id, '%_\\'.padEnd(3000, 'n')]);
  for (const term of ['%_\\', 'alias@example.invalid', 't'.repeat(201)]) {
    const result = await findContactMatches(pool, term);
    assert.equal(result.totalMatches, 1);
    assert.deepEqual(result.people, [{ id, name: 'Contact boundary', organisation: '', role: '',
      emails: ['alias@example.invalid'], contactGroup: '', keepInTouchDays: 12 }]);
  }
  assert.deepEqual(await findContactMatches(pool, 'not-in-this-directory'), { people: [], totalMatches: 0 });
  const before = query.mock.callCount();
  await assert.rejects(findContactMatches(pool, '   '), { code: 'VALIDATION_ERROR' });
  assert.equal(query.mock.callCount(), before);
  await assert.rejects(readContactDetail(pool, 'missing'), { code: 'NOT_FOUND', message: 'Person not found' });
  assert.equal(query.mock.callCount() - before, 1);
  const unassigned = await readContactDetail(pool, id);
  assert.deepEqual(unassigned.relationships, [{ companyId: null, company: null, projectId: null, project: null,
    role: null, representedCompany: null }]);
  assert.equal(unassigned.person.notesTruncated, false);
  assert.equal(unassigned.person.threadsTruncated, true);
  assert.equal(unassigned.person.threads, 't'.repeat(3000));
  await db.exec(`INSERT INTO projects(id,name) SELECT 'p' || n, 'Work ' || n FROM generate_series(101,151) n`);
  await db.query(`INSERT INTO person_project_roles(person_id,project_id)
    SELECT $1,id FROM projects ORDER BY id DESC`, [id]);
  const args = JSON.stringify({ personId: id });
  const baseline = await executeToolCall(pool, 'read_people', args, undefined, { directory: previousDirectory });
  assert.ok(baseline && typeof baseline === 'object' && 'relationships' in baseline);
  const { relationships } = await readContactDetail(pool, id);
  assert.deepEqual(relationships.map(row => row.projectId), Array.from({ length: 50 }, (_, i) => `p${101 + i}`));
  assert.deepEqual(relationships, baseline.relationships);
  assert.deepEqual(await executeToolCall(pool, 'read_people', args), baseline);
});

test('one HTTP import survives reader reversal; a later ambiguous batch restores updates and inserts together', async t => {
  const { base, pool, useCandidate, connect } = await directoryFixture(t);
  const original = await savePerson(pool, { ...personInput, keepInTouchDays: 12 });
  const submit = (people: unknown[]) => fetch(`${base}/import`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ people }),
  });
  const list = async () => {
    const response = await fetch(base);
    assert.equal(response.status, 200);
    return response.json();
  };
  const initial = { success: true, data: await listPeople(pool, '') };
  assert.ok(initial.data.some(person => person.id === original.id));
  const before = connect.mock.callCount();
  const invalid = await submit([{ name: 'Must not be saved' }, { name: 'Invalid', emails: ['invalid'] }]);
  assert.equal(invalid.status, 422);
  assert.equal(connect.mock.callCount(), before, 'validate the entire batch before acquiring a writer');
  assert.deepEqual(await list(), initial);

  useCandidate(true);
  const updated = { name: original.name, emails: ['EXAMPLE@example.com', 'alias@example.org'],
    notes: 'From report', role: 'New title', keepInTouchDays: null, emailCount: 7 };
  const other = { name: 'Second contact', emails: ['second@example.org'] };
  const receipt = await submit([updated, other]);
  assert.equal(receipt.status, 200);
  assert.deepEqual(await receipt.json(), { success: true, data: { created: 1, updated: 1 } });
  const saved = await getPerson(pool, original.id);
  assert.equal(saved.notes, original.notes);
  assert.equal(saved.role, original.role);
  assert.equal(saved.keepInTouchDays, 12);
  assert.equal(saved.emailCount, 7);
  assert.deepEqual(saved.emails, ['example@example.com', 'alias@example.org']);
  const imported = await list();
  useCandidate(false);
  assert.deepEqual(await list(), imported);
  assert.equal(connect.mock.callCount(), before + 1, 'reversal does not repeat the import');

  const conflict = await submit([{ ...updated, emailCount: 99 }, { name: 'Transient contact' },
    { name: 'Ambiguous', emails: ['alias@example.org', 'second@example.org'] }]);
  assert.equal(conflict.status, 422);
  assert.deepEqual(await conflict.json(), { success: false, error: { code: 'VALIDATION_ERROR',
    message: 'Multiple existing contacts match Ambiguous; resolve these contacts before importing.', fields: {} } });
  for (const enabled of [false, true, false]) {
    useCandidate(enabled);
    assert.deepEqual(await list(), imported);
  }
  assert.equal(connect.mock.callCount(), before + 2);
});

test('persistent people CRUD/import, alias lookup, note mentions, backlinks, previews and chat grounding', async t => {
    const { db, pool, base, useCandidate } = await directoryFixture(t);
    const created = await savePerson(pool, personInput);
    assert.equal(created.name, personInput.name);
    assert.deepEqual(created.emails, ['example@example.com']);
    assert.equal((await getPerson(pool, created.id)).id, created.id);
    await assert.rejects(savePerson(pool, { ...personInput, name: 'Duplicate' }), /already belongs/);
    const imported = { ...personInput, emails: ['example@example.com', 'alias@example.org'], emailCount: 5, notes: '' };
    assert.deepEqual(await importPeople(pool, [imported]), { created: 0, updated: 1 });
    assert.deepEqual(await importPeople(pool, [imported]), { created: 0, updated: 1 });
    const current = await getPerson(pool, created.id);
    assert.equal(current.emailCount, 5, 'reimport does not double email counts');
    assert.equal(current.notes, 'Personal context', 'import preserves hand-edited notes');
    assert.equal((await listPeople(pool, 'alias@example.org'))[0]?.id, created.id);
    assert.equal((await listPeople(pool, '%')).length, 0, 'literal wildcard search');
    const found = await findLinkTargets(pool, 'alias@example.org');
    assert.equal(found[0]?.type, 'person');
    assert.equal(found[0]?.href, `/people?personId=${created.id}`);
    const preview = await linkPreview(pool, 'person', created.id);
    assert.ok(preview.details.some(detail => detail.value.includes('alias@example.org')));
    const noteId = '00000000-0000-4000-8000-000000000001';
    const content = JSON.stringify({ title: 'Working note', contentJson: JSON.stringify([
      { type: 'paragraph', content: [{ type: 'entityMention', props: { entityType: 'person', entityId: created.id } }] },
    ]) });
    await db.query('INSERT INTO notes(id,content) VALUES($1,$2)', [noteId, content]);
    assert.equal((await db.query('SELECT * FROM note_entity_links')).rows.length, 1);
    assert.equal((await entityBacklinks(pool, 'person', created.id, 0)).items[0]?.id, noteId);
    await savePerson(pool, { ...current, name: 'Renamed Person' }, created.id);
    assert.match(JSON.stringify(await resolveNoteLinks(pool, content)), /Renamed Person/);
    const token = `Ask @[Example Person](/people?personId=${created.id}) about planning`;
    const grounding = await buildPeopleContext(pool, [token]);
    assert.match(grounding, /Renamed Person/);
    assert.match(grounding, /alias@example.org/);
    assert.match(grounding, /1-14 October/);
    assert.equal(await buildPeopleContext(pool, ['normal text with no mention']), '');
    await savePerson(pool, { name: 'Separate person', emails: ['other@example.com'] });
    // A key contact's cadence survives a report import; the "To raise" list matches attendees by name or email.
    const separate = (await listPeople(pool, 'other@example.com'))[0]!;
    assert.equal((await setKeepInTouch(pool, separate.id, 15)).keepInTouchDays, 15);
    await importPeople(pool, [{ name: 'Separate person', emails: ['other@example.com'], keepInTouchDays: null }]);
    assert.equal((await getPerson(pool, separate.id)).keepInTouchDays, 15);
    await assert.rejects(setKeepInTouch(pool, separate.id, 0), /working days/);
    const added = await fetch(`${base}/${created.id}/agenda`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"text":" Budget sign-off "}' });
    assert.equal(added.status, 201);
    const item = (await added.json() as { data: { id: string; text: string } }).data;
    assert.equal(item.text, 'Budget sign-off');
    assert.equal((await fetch(`${base}/${created.id}/agenda`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"text":" "}' })).status, 422);
    const open = await openAgendaByPerson(pool);
    assert.deepEqual(toRaiseFor(['RENAMED person'], open).map(entry => entry.items.map(i => i.text)), [['Budget sign-off']]);
    assert.equal(toRaiseFor(['alias@example.org'], open).length, 1);
    assert.equal(toRaiseFor(['Someone Else'], open).length, 0);
    await setAgendaItemRaised(pool, created.id, item.id, true);
    assert.equal((await openAgendaByPerson(pool)).length, 0);
    assert.equal((await listAgenda(pool, created.id))[0]?.status, 'raised');
    await assert.rejects(importPeople(pool, [{ name: 'Atomic new', emails: [] },
      { ...current, emails: ['example@example.com', 'other@example.com'] }]), /Multiple existing/);
    assert.equal((await listPeople(pool, 'Atomic new')).length, 0, 'import rolls back the whole batch on conflicts');
    assert.equal((await fetch(`${base}?q=a&q=b`)).status, 422);
    assert.equal((await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":""}' })).status, 422);
    const listed = await fetch(base); assert.equal(listed.status, 200);
    const beforeDeletion = await listPeople(pool, '');
    assert.ok(beforeDeletion.some(person => person.id === created.id));
    const survivors = { success: true, data: beforeDeletion.filter(person => person.id !== created.id) };
    assert.ok(survivors.data.some(person => person.id === separate.id));
    await db.exec("INSERT INTO projects(id,name) VALUES ('delete-test','Retained project')");
    await db.query("INSERT INTO person_project_roles(person_id,project_id) VALUES ($1,'delete-test'),($2,'delete-test')", [created.id, separate.id]);
    useCandidate(true);
    const removed = await fetch(`${base}/${created.id}`, { method: 'DELETE' }); assert.equal(removed.status, 200);
    assert.deepEqual(await removed.json(), { success: true, data: { deleted: true } });
    assert.deepEqual(await (await fetch(base)).json(), survivors);
    useCandidate(false);
    const repeated = await fetch(`${base}/${created.id}`, { method: 'DELETE' });
    assert.equal(repeated.status, 404);
    assert.deepEqual(await repeated.json(), { success: false, error: { code: 'NOT_FOUND', message: 'Person not found' } });
    assert.deepEqual(await (await fetch(base)).json(), survivors);
    assert.deepEqual((await db.query('SELECT person_id FROM person_project_roles')).rows, [{ person_id: separate.id }]);
    assert.deepEqual((await db.query('SELECT id FROM person_agenda_items')).rows, []);
    assert.deepEqual((await db.query('SELECT content FROM notes WHERE id=$1', [noteId])).rows, [{ content }]);
    assert.equal((await fetch(`${base}/${created.id}`)).status, 404);
    assert.match(JSON.stringify(await resolveNoteLinks(pool, content)), /Unavailable person/);
    assert.match(await buildPeopleContext(pool, [token]), /unavailableIds/);
});
