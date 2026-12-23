import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { mapOutline, parseBrainstormSettings, type CanvasFull } from '../src/services/canvasService.js';
import { resolveMapChanges } from '../src/ai/mapEdits.js';
import type { Pool } from 'pg';

const defaults = { grid: true, snapToGrid: true, snapToShapes: true, gridSize: 10 };

test('existing branch hierarchy follows the old breadth-first traversal without reversing typed links or moving topics', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE canvases (id int PRIMARY KEY, canvas_type text);
      CREATE TABLE canvas_nodes (id uuid PRIMARY KEY, canvas_id int, created_at int, x int);
      CREATE TABLE canvas_edges (id int PRIMARY KEY, canvas_id int, created_at int, source_id uuid, target_id uuid, edge_type text);
      INSERT INTO canvases VALUES (1, 'brainstorm');
      INSERT INTO canvas_nodes SELECT md5(i::text)::uuid, 1, i, 200*i FROM generate_series(1,4) AS i;
      INSERT INTO canvas_edges SELECT ord, 1, ord, md5(a::text)::uuid, md5(b::text)::uuid, 'supports'
        FROM (VALUES (1,2,1), (2,1,3), (3,3,4), (4,2,4)) AS links(ord,a,b);
    `);
    await db.exec(await readFile(new URL('../src/db/migrations/276_brainstorm_branches.sql', import.meta.url), 'utf8'));
    const result = await db.query(`SELECT e.id, s.x AS source, t.x AS target, c.x AS child, e.edge_type AS kind
      FROM canvas_edges e JOIN canvas_nodes s ON s.id=e.source_id JOIN canvas_nodes t ON t.id=e.target_id
      LEFT JOIN canvas_nodes c ON c.id=e.branch_child_id ORDER BY e.id`);
    assert.deepEqual(result.rows, [
      { id: 1, source: 400, target: 200, child: 400, kind: 'supports' },
      { id: 2, source: 200, target: 600, child: 600, kind: 'supports' },
      { id: 3, source: 600, target: 800, child: null, kind: 'supports' },
      { id: 4, source: 400, target: 800, child: 800, kind: 'supports' },
    ]);
  } finally { await db.close(); }
});

test('Athena sees the selected topic’s parent and proposes a checked branch move, not a new cross-link', async () => {
  const createdAt = '2026-12-23T10:00:00.000Z';
  const canvasId = 'launch-map';
  const map: CanvasFull = {
    id: canvasId, canvasType: 'brainstorm', title: 'Launch', linkedNotes: [], createdAt, updatedAt: createdAt,
    description: null, project: null, usedInProjectIds: [], tagIds: [], nodeCount: 4, elementNotes: [],
    viewport: { x: 0, y: 0, zoom: 1 }, brainstormSettings: parseBrainstormSettings(defaults),
    nodes: ['Launch', 'Delivery', 'Risks', 'Delay'].map(id => ({
      canvasId, createdAt, nodeType: 'text', refId: null, collapsed: false,
      url: null, tags: null, x: 0, y: 0, placed: false,
      id, label: id, body: null, footnote: null, refType: null, cardType: null,
    })),
    edges: [
      { id: 'one', sourceId: 'Launch', targetId: 'Delivery', branchChildId: 'Delivery' },
      { id: 'two', sourceId: 'Launch', targetId: 'Risks', branchChildId: 'Risks' },
      { id: 'three', sourceId: 'Delay', targetId: 'Delivery', branchChildId: 'Delay' },
      { id: 'four', sourceId: 'Launch', targetId: 'Delay', branchChildId: null },
    ].map(e => ({ ...e, canvasId, createdAt, type: 'related', label: null })),
  };
  const { aliases, text } = mapOutline(map, 'Delay');
  assert.match(text, /Delay .*parent c2.*SELECTED/);
  assert.match(text, /c1 .*c4 \(cross-link\)/);
  const result = await resolveMapChanges({} as Pool, [
    { action: 'move_branch', card: 'c2', connect_to: 'c4' },
    { action: 'move_branch', card: 'c4', connect_to: 'c3' },
    { action: 'order_branches', order: ['c3', 'c2'] },
    { action: 'organise_branch', card: 'c4', branch: { priority: 1, boundary: true } },
    { action: 'organise_branch', card: 'c4', branch: { marker: 'done', priority: null } },
    { action: 'organise_branch', card: 'c4', branch: { priority: 4 } },
  ], map, aliases);
  assert.match(result.problems[0]!, /descendants/);
  assert.deepEqual(result.proposals[0]?.ops, [
    { op: 'reparent', id: 'Delay', edgeId: 'three', previousParentId: 'Delivery', parentId: 'Risks' },
  ]);
  assert.equal(result.proposals[0]?.expectedUpdatedAt, map.updatedAt);
  assert.deepEqual(result.proposals[1]?.ops, [{ op: 'order', ids: ['Risks', 'Delivery'] }]);
  assert.deepEqual(result.proposals[3]?.ops, [{ op: 'update', id: 'Delay', branch: { boundary: true, marker: 'done' } }]);
  assert.match(result.problems[1]!, /priority/);
});

test('brainstorm settings reject incomplete, unsupported and malformed values', () => {
  assert.deepEqual(parseBrainstormSettings(defaults), defaults);
  for (const value of [null, [], {}, { ...defaults, gridSize: 15 }, { ...defaults, grid: 'true' }, { ...defaults, extra: true }]) {
    assert.throws(() => parseBrainstormSettings(value));
  }
});

test('migration persists independent settings for each canvas without changing metadata', async () => {
  const db = new PGlite();
  try {
    await db.exec("CREATE TABLE canvases (id text PRIMARY KEY, title text); INSERT INTO canvases VALUES ('one', 'First'), ('two', 'Second')");
    await db.exec(await readFile(new URL('../src/db/migrations/116_brainstorm_settings.sql', import.meta.url), 'utf8'));
    const changed = { grid: false, snapToGrid: false, snapToShapes: true, gridSize: 20 };
    await db.query('UPDATE canvases SET brainstorm_settings = $1 WHERE id = $2', [JSON.stringify(changed), 'one']);
    await db.query('UPDATE canvases SET title = $1 WHERE id = $2', ['Renamed', 'one']);
    const result = await db.query<{ id: string; title: string; brainstorm_settings: unknown }>('SELECT * FROM canvases ORDER BY id');
    assert.deepEqual(result.rows.map(row => [row.id, row.title, row.brainstorm_settings]), [
      ['one', 'Renamed', changed], ['two', 'Second', defaults],
    ]);
  } finally { await db.close(); }
});
