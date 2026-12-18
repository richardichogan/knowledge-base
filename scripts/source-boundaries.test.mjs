import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceBoundaries } from './check-source-boundaries.mjs';
import { unseededGuidance } from './check-prompt-guidance.mjs';
import { checkWebVersion } from './release-manifest.mjs';

test('a registered prompt without seeded wording is reported, in either seed shape', () => {
  const registry = ["{ id: 'blog-style', name: 'Blog style' }, { id: 'plan-review', name: 'Plan' }, { id: 'owner-professional-profile' }"];
  const single = "INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin) SELECT 'x'::uuid, 'instruction', $prompt$Write well.$prompt$, 'feature', 'blog-style', 'active', 'manual';";
  const list = "INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin) SELECT g.id, 'instruction', g.content, 'feature', g.scope_value, 'active', 'manual' FROM (VALUES ('x'::uuid, $prompt$Review.$prompt$, 'plan-review')) AS g(id, content, scope_value);";
  assert.deepEqual(unseededGuidance(registry, [single]), ['plan-review']);
  assert.deepEqual(unseededGuidance(registry, [single, list]), []);
  assert.deepEqual(unseededGuidance(registry, ["UPDATE tasks SET status = 'plan-review';", single]), ['plan-review']);
});

test('a previous or unstamped web build cannot be recorded as the candidate', () => {
  const revision = 'a'.repeat(40);
  assert.equal(checkWebVersion({ build: 'new1', revision }, revision), 'new1');
  for (const version of [null, { build: 'old1' }, { build: 'old2', revision: 'b'.repeat(40) }, { revision }]) {
    assert.throws(() => checkWebVersion(version, revision), /Rebuild/);
  }
});

test('only the composition root can import routers from outside the route layer', () => {
  const files = {
    'knowledge-hub-backend/src/app.ts': "import './routes/people.js';",
    'knowledge-hub-backend/src/routes/people.ts': "import '../services/people.js';",
    'knowledge-hub-backend/src/services/people.ts': "export * from '../routes/people.js';",
    'knowledge-hub-web/src/page.tsx': "import type { Person } from '../../knowledge-hub-backend/src/services/people';",
  };
  assert.deepEqual(sourceBoundaries(Object.keys(files), file => files[file]), [
    'cycle: knowledge-hub-backend/src/routes/people.ts -> knowledge-hub-backend/src/services/people.ts',
    'cycle: knowledge-hub-backend/src/services/people.ts -> knowledge-hub-backend/src/routes/people.ts',
    'private source: knowledge-hub-web/src/page.tsx -> knowledge-hub-backend/src/services/people.ts',
    'router dependency: knowledge-hub-backend/src/services/people.ts -> knowledge-hub-backend/src/routes/people.ts',
  ]);
});

test('a router that queries or opens a database connection is reported; reading request query strings is not', () => {
  const files = {
    'knowledge-hub-backend/src/routes/people.ts': "const q = req.query['q']; await listPeople(db, q);",
    'knowledge-hub-backend/src/services/people.ts': "await db.query('SELECT 1'); const client = await db.connect();",
  };
  const inspect = () => sourceBoundaries(Object.keys(files), file => files[file]);
  assert.deepEqual(inspect(), []);
  files['knowledge-hub-backend/src/routes/people.ts'] = "await db.query<Row>('SELECT 1');";
  assert.deepEqual(inspect(), ['router data access: knowledge-hub-backend/src/routes/people.ts']);
  files['knowledge-hub-backend/src/routes/people.ts'] = 'const client = await getDb().connect();';
  assert.deepEqual(inspect(), ['router data access: knowledge-hub-backend/src/routes/people.ts']);
});

test('aliases and index modules resolve, but a declaration-only return edge does not form a runtime cycle', () => {
  const files = {
    'knowledge-hub-web/src/page.tsx': "import '@/feature';",
    'knowledge-hub-web/src/feature/index.ts': "export type { Page } from '../page';",
  };
  const inspect = () => sourceBoundaries(Object.keys(files), file => files[file]);
  assert.deepEqual(inspect(), []);
  files['knowledge-hub-web/src/feature/index.ts'] = "import { type Page } from '../page';";
  assert.deepEqual(inspect(), []);
  files['knowledge-hub-web/src/feature/index.ts'] = "export { type Page, render } from '../page';";
  assert.equal(inspect().length, 2);
  files['knowledge-hub-web/src/feature/index.ts'] = "export { Page } from '../page';";
  assert.equal(inspect().length, 2);
});

test('synchronous and awaited module initialisers close cycles, unlike deferred loads', () => {
  const files = {
    'knowledge-hub-backend/src/a.ts': "import './b.js';",
    'knowledge-hub-backend/src/b.ts': '',
  };
  const check = (source) => {
    files['knowledge-hub-backend/src/b.ts'] = source;
    return sourceBoundaries(Object.keys(files), file => files[file]);
  };
  const cycle = [
    'cycle: knowledge-hub-backend/src/a.ts -> knowledge-hub-backend/src/b.ts',
    'cycle: knowledge-hub-backend/src/b.ts -> knowledge-hub-backend/src/a.ts',
  ];
  assert.deepEqual(check("const a = require('./a.js');"), cycle);
  assert.deepEqual(check("const a = await import('./a.js');"), cycle);
  assert.deepEqual(check("class B { static a = require('./a.js'); }"), cycle);
  assert.deepEqual(check("class B { a = require('./a.js'); }"), []);
  assert.deepEqual(check("const later = async () => await import('./a.js');"), []);
});

test('nested literal loads and type references count for ownership, not eager cycles', () => {
  const files = {
    'knowledge-hub-backend/src/routes/people.ts': "import '../services/people.js';",
    'knowledge-hub-backend/src/routes/notes.ts': '',
    'knowledge-hub-backend/src/services/people.ts': `async function load() {
      await import('../routes/people.js');
      return require('../routes/notes.js');
    }`,
    'knowledge-hub-web/src/page.tsx': "type Contact = import('../../knowledge-hub-backend/src/services/people').Person;",
  };
  assert.deepEqual(sourceBoundaries(Object.keys(files), file => files[file]), [
    'private source: knowledge-hub-web/src/page.tsx -> knowledge-hub-backend/src/services/people.ts',
    'router dependency: knowledge-hub-backend/src/services/people.ts -> knowledge-hub-backend/src/routes/notes.ts',
    'router dependency: knowledge-hub-backend/src/services/people.ts -> knowledge-hub-backend/src/routes/people.ts',
  ]);
});
