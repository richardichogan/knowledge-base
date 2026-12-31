import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { Pool } from 'pg';
import { projectDatabase } from './fixtures/projectDatabase.js';
import type { DiagramDocument } from '../src/types/diagram.js';
import type { RecordingContext } from '../src/ai/recording.js';

process.env['DATABASE_URL'] ??= 'postgresql://isolated.invalid/offline';
const { addToDiagram, applyDiagramUpdate, executeAssetTool, getAssetToolDefinitions, isAssetTool, layoutColumns, ASSET_WRITE_TOOLS } = await import('../src/ai/assetTools.js');
const { validateDiagramDocument } = await import('../src/services/diagramValidation.js');
const { emptyDiagram } = await import('../src/types/diagram.js');
const { getDb } = await import('../src/db/db.js');
const { executeRecordingTool } = await import('../src/ai/recording.js');

const EMPTY: DiagramDocument = { schemaVersion: 1, nodes: [], edges: [] } as unknown as DiagramDocument;

async function database(t: TestContext): Promise<Pool> {
  const pool = new Pool();
  const pg = await projectDatabase(t, pool);
  await pg.exec(await readFile(new URL('../src/db/migrations/051_discovery_sources.sql', import.meta.url), 'utf8'));
  await pg.exec(`CREATE TABLE sparks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), body text NOT NULL, tags text[] NOT NULL DEFAULT '{}',
      source_id text, source_type text, editorial_message_id bigint, cluster_id uuid, created_at timestamptz DEFAULT now(), used_at timestamptz, used_type text, used_title text, used_ref text);
    CREATE TABLE nodes (ref_id text, ref_type text, title text, tags text[], updated_at timestamptz);
    CREATE TABLE content_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source text, title text, url text, workflow_state text, metadata jsonb NOT NULL DEFAULT '{}');`);
  return pool;
}

test('recording proposals use the current confirmation guidance without starting a recording', async t => {
  const pg = await projectDatabase(t, getDb());
  await pg.exec(`CREATE TABLE athena_memories(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind text,content text,scope_type text,
    scope_value text,status text,origin text,created_at timestamptz DEFAULT now())`);
  await pg.exec(await readFile(new URL('../src/db/migrations/283_existing_tool_guidance.sql', import.meta.url), 'utf8'));
  const context: RecordingContext = { status: 'idle', folder: 'recordings', error: null, active: null, recent: [], usualSources: null };
  const proposals: Array<{ action: 'start' | 'stop'; noteId: string | null; title: string; reason: string }> = [];
  const first = await executeRecordingTool('propose_recording', { action: 'start', title: 'Example' }, context, proposals, undefined);
  assert.ok(first && typeof first === 'object' && 'note' in first);
  assert.match(String(first.note), /Confirm and Cancel/);
  assert.equal(context.status, 'idle');
  assert.equal(proposals.length, 1);
  await pg.query(`UPDATE athena_memories SET content=$1 WHERE scope_value='recording-confirmation-note'`, ['Updated confirmation guidance']);
  const second = await executeRecordingTool('propose_recording', { action: 'start', title: 'Example' }, context, proposals, undefined);
  assert.ok(second && typeof second === 'object' && 'note' in second);
  assert.equal(second.note, 'Updated confirmation guidance');
  assert.equal(proposals.length, 1);
  assert.equal(context.status, 'idle');
});

test('asset tool definitions distinguish readers from writers', () => {
  const names = getAssetToolDefinitions().map((t) => t.function.name).sort();
  assert.deepEqual(names, [...ASSET_WRITE_TOOLS, 'read_note_tags', 'read_people', 'read_sparks', 'search_diagram_library'].sort());
  assert.ok(isAssetTool('create_diagram'));
  assert.ok(!isAssetTool('create_note_draft'));
});

test('layout puts each shape one column after what feeds it', () => {
  const cols = layoutColumns(['a', 'b', 'c', 'd'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'a', to: 'd' }, { from: 'c', to: 'a' }]);
  assert.ok([...cols.values()].every((c) => c >= 0 && c < 4)); // the cycle is bounded
  const straight = layoutColumns(['a', 'b', 'c'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }]);
  assert.deepEqual([...straight.values()], [0, 1, 2]);
});

test('adding to a diagram creates shapes, connectors by key or label, and description footnotes', () => {
  const first = addToDiagram(EMPTY, [
    { key: 'ui', label: 'Web app', kind: 'process', colour: 'blue', footnote: true, description: 'React front end' },
    { key: 'api', label: 'API', kind: 'process', colour: 'green', footnote: false },
  ], [{ from: 'ui', to: 'api', label: 'calls', dashed: false }]);
  assert.deepEqual(first.problems, []);
  assert.equal(first.doc.nodes.length, 2);
  const [ui, api] = first.doc.nodes;
  assert.equal(ui!.stroke, '#0f62fe');
  assert.ok(api!.x > ui!.x);
  assert.equal(first.doc.edges[0]!.sourceId, ui!.id);
  assert.equal(first.doc.footnotes?.[0]?.targetId, ui!.id);

  const second = addToDiagram(first.doc, [{ key: 'db', label: 'Database', kind: 'process', colour: 'purple', footnote: false }],
    [{ from: 'API', to: 'db', label: '', dashed: true }, { from: 'Nowhere', to: 'db', label: '', dashed: false }]);
  assert.equal(second.doc.nodes.length, 3);
  assert.ok(second.doc.nodes[2]!.x > api!.x);
  assert.equal(second.doc.edges.length, 2);
  assert.deepEqual(second.problems, ['Shape "Nowhere" not found.']);
  assert.equal(first.doc.nodes.length, 2, 'original document is not mutated');
});

test('projects, Discover sources, articles and Sparks can be changed', async t => {
  const db = await database(t);

  const created = await executeAssetTool(db, 'create_project', { name: 'Contoso Pilot', importance: 'high', goal: 'Land the pilot', tags: ['azure', 'azure'] }) as Record<string, unknown>;
  assert.equal(created['success'], true);
  assert.deepEqual(created['project'], { id: 'contoso-pilot', name: 'Contoso Pilot', projectType: 'project' });
  const dup = await executeAssetTool(db, 'create_project', { name: 'contoso pilot' }) as Record<string, unknown>;
  assert.match(String(dup['error']), /already exists/);
  const updated = await executeAssetTool(db, 'update_project', { projectId: 'Contoso Pilot', priority: 'high', lifecycleState: 'paused', importance: 'bogus' }) as Record<string, unknown>;
  assert.deepEqual(updated['changed'], ['priority', 'lifecycle_state']);
  const project = (await db.query<{ priority: string; lifecycle_state: string; importance: string; tags: string[] }>(`SELECT priority, lifecycle_state, importance, tags FROM projects`)).rows[0];
  assert.deepEqual(project, { priority: 'high', lifecycle_state: 'paused', importance: 'high', tags: ['azure'] });

  await db.query(`INSERT INTO discovery_sources (title, feed_url, is_active, last_error) VALUES ('Azure Blog', 'https://azure.example/feed', false, 'timeout')`);
  const source = await executeAssetTool(db, 'update_discover_source', { sourceId: 'azure blog', active: true, groupName: 'Microsoft' }) as Record<string, unknown>;
  assert.deepEqual(source['source'], { id: (source['source'] as { id: string }).id, title: 'Azure Blog', group: 'Microsoft', active: true });
  assert.equal((await db.query<{ last_error: string | null }>(`SELECT last_error FROM discovery_sources`)).rows[0]?.last_error, null);
  const badFeed = await executeAssetTool(db, 'add_discover_source', { title: 'x', feedUrl: 'not a url' }) as Record<string, unknown>;
  assert.ok('error' in badFeed);

  await db.query(`INSERT INTO content_items (source, title, url, workflow_state) VALUES ('discovered-article', 'Agents GA', 'https://news.example/agents', 'shelved')`);
  const restored = await executeAssetTool(db, 'set_discover_item_state', { itemId: 'https://news.example/agents/', state: 'to-review' }) as Record<string, unknown>;
  assert.equal(restored['success'], true);
  const article = (await db.query<{ workflow_state: string; metadata: Record<string, unknown> }>(`SELECT workflow_state, metadata FROM content_items`)).rows[0];
  assert.equal(article?.workflow_state, 'to-review');
  assert.ok(typeof article?.metadata['restoredAt'] === 'string');

  const spark = (await db.query<{ id: string }>(`INSERT INTO sparks (body) VALUES ('old idea') RETURNING id::text`)).rows[0]!;
  const sparked = await executeAssetTool(db, 'update_spark', { sparkId: spark.id, tags: ['imagine'] }) as Record<string, unknown>;
  assert.deepEqual(sparked['spark'], { id: spark.id, body: 'old idea', tags: ['imagine'] });
});

test('an AI flow gets lanes, steps placed in them, sanitised metadata and a valid document', () => {
  const { doc, problems } = applyDiagramUpdate(emptyDiagram(), {
    diagramType: 'ai-flow',
    addLanes: [{ key: 'cust', label: 'Customer', owner: 'Policyholder' }, { key: 'ai', label: 'AI agents', owner: 'Claims AI team' }, { label: 'Handlers' }],
    addNodes: [
      { key: 'fnol', label: 'Report claim', lane: 'cust', stepType: 'channel_interaction' },
      { key: 'triage', label: 'Triage claim', lane: 'ai', stepType: 'digital_worker', colour: 'red',
        agent: { mode: 'semi_autonomous', assertion: 'bogus', tools: ['Policy API', '', 'x'.repeat(400)], confidenceThreshold: 85, role: 'r'.repeat(900) },
        controls: { sensitivity: 'pii', authRequired: true, auditLogging: 'yes' } },
      { key: 'review', label: 'Review', lane: 'handlers', stepType: 'human_task' },
      { key: 'orphan', label: 'Lost', lane: 'Nowhere', stepType: 'integration' },
    ],
    addEdges: [{ from: 'fnol', to: 'triage' }, { from: 'triage', to: 'review', edgeType: 'control', interaction: 'human_handoff' }],
  });
  assert.deepEqual(problems, ['Lane "Nowhere" not found; "Lost" is outside the lanes.']);
  assert.equal(doc.diagramType, 'ai-flow');
  const lanes = doc.nodes.filter((n) => n.kind === 'swimlane');
  assert.deepEqual(lanes.map((l) => [l.label, l.lane?.order, l.lane?.owner]), [['Customer', 1, 'Policyholder'], ['AI agents', 2, 'Claims AI team'], ['Handlers', 3, undefined]]);
  const byLabel = (label: string) => doc.nodes.find((n) => n.label === label)!;
  assert.equal(byLabel('Report claim').parentId, lanes[0]!.id);
  assert.equal(byLabel('Review').parentId, lanes[2]!.id, 'lanes resolve by label as well as key');
  assert.equal(byLabel('Lost').parentId, null);
  assert.equal(byLabel('Report claim').kind, 'terminator', 'step type sets the default shape');
  const triage = byLabel('Triage claim');
  assert.equal(triage.stroke, '#da1e28', 'an explicit colour wins over the step style');
  assert.deepEqual(triage.flow?.agent, { role: 'r'.repeat(500), mode: 'semi_autonomous', tools: ['Policy API', 'x'.repeat(200)], confidenceThreshold: 0.85 });
  assert.deepEqual(triage.flow?.controls, { sensitivity: 'pii', authRequired: true });
  for (const step of doc.nodes.filter((n) => n.parentId !== null)) {
    const lane = doc.nodes.find((n) => n.id === step.parentId)!;
    assert.ok(step.y >= lane.y && step.y + step.height <= lane.y + lane.height && step.x >= lane.x, `${step.label} sits inside its lane`);
  }
  assert.deepEqual(doc.edges.map((e) => [e.flow?.edgeType, e.dashed]), [['primary_flow', false], ['control', true]]);
  assert.doesNotThrow(() => validateDiagramDocument(JSON.parse(JSON.stringify(doc)), new Set()));

  const next = applyDiagramUpdate(doc, {
    updateNodes: [
      { node: 'Triage claim', controls: { auditLogging: true, regulatoryTags: 'GDPR' }, agent: { escalationPath: 'Senior handler' } },
      { node: 'Handlers', owner: 'Claims operations', order: 0 },
      { node: 'Report claim', lane: 'AI agents' },
      { node: 'Lost', agent: { mode: 'autonomous' } },
    ],
    updateEdges: [{ from: 'fnol', to: 'Triage claim', edgeType: 'conditional_flow', condition: 'Claim over £10k' }],
  });
  assert.deepEqual(next.problems, ['Shape "fnol" not found.'], 'keys only live for one call');
  const after = (label: string) => next.doc.nodes.find((n) => n.label === label)!;
  assert.deepEqual(after('Triage claim').flow?.controls, { sensitivity: 'pii', authRequired: true, auditLogging: true, regulatoryTags: ['GDPR'] });
  assert.equal(after('Triage claim').flow?.agent?.mode, 'semi_autonomous', 'merging keeps earlier agent details');
  assert.equal(after('Triage claim').flow?.agent?.escalationPath, 'Senior handler');
  assert.equal(after('Handlers').lane?.owner, 'Claims operations');
  assert.ok(after('Handlers').y < after('Customer').y, 'reordered lanes are laid out again');
  assert.equal(after('Report claim').parentId, after('AI agents').id);
  assert.doesNotThrow(() => validateDiagramDocument(JSON.parse(JSON.stringify(next.doc)), new Set()));

  const edge = applyDiagramUpdate(next.doc, { updateEdges: [{ from: 'Report claim', to: 'Triage claim', edgeType: 'conditional_flow', condition: 'Claim over £10k' }] });
  assert.deepEqual(edge.problems, []);
  assert.deepEqual(edge.doc.edges[0]!.flow, { edgeType: 'conditional_flow', condition: 'Claim over £10k' });
  assert.equal(edge.doc.edges[0]!.stroke, '#b28600');
  assert.equal(doc.nodes.find((n) => n.label === 'Triage claim')!.flow?.controls?.auditLogging, undefined, 'the input document is not mutated');

  const general = applyDiagramUpdate(emptyDiagram(), { addNodes: [{ label: 'A' }], relayout: true });
  assert.equal(general.doc.diagramType, undefined);
  assert.deepEqual(general.problems, []);
});

test('library items are placed beside existing shapes, and model-supplied resolved keys are ignored', async () => {
  const { resolveLibraryRefs } = await import('../src/ai/assetTools.js');
  const base = addToDiagram(emptyDiagram(), [{ key: 'a', label: 'Existing', kind: 'process', colour: 'blue', footnote: false }], []).doc;
  const fragment = addToDiagram(emptyDiagram(), [
    { key: 'x', label: 'Saved one', kind: 'process', colour: 'green', footnote: false },
    { key: 'y', label: 'Saved two', kind: 'process', colour: 'green', footnote: false },
  ], [{ from: 'x', to: 'y', label: '', dashed: false }]).doc;

  const placed = applyDiagramUpdate(base, { insertItems: [{ item: 'kit', _document: fragment }] });
  assert.deepEqual(placed.problems, []);
  assert.equal(placed.doc.nodes.length, 3);
  assert.equal(placed.doc.edges.length, 1);
  const existing = placed.doc.nodes[0]!;
  const added = placed.doc.nodes.filter(n => n.label.startsWith('Saved'));
  assert.ok(added.every(n => n.x >= existing.x + existing.width), 'added to the right of the page\'s shapes');
  assert.equal(added[1]!.x - added[0]!.x, fragment.nodes[1]!.x - fragment.nodes[0]!.x, 'the item keeps its internal layout');

  const atPoint = applyDiagramUpdate(base, { insertItems: [{ item: 'kit', x: 1000, y: 500, _document: fragment }] });
  const pointAdded = atPoint.doc.nodes.filter(n => n.label.startsWith('Saved'));
  assert.deepEqual([Math.min(...pointAdded.map(n => n.x)), Math.min(...pointAdded.map(n => n.y))], [1000, 500]);

  const missing = applyDiagramUpdate(base, { insertItems: [{ item: 'nothing' }] });
  assert.deepEqual(missing.problems, ['Library item "nothing" was not found.']);

  const resolved = await resolveLibraryRefs('00000000-0000-0000-0000-000000000000', {
    addNodes: [{ label: 'Plain', _assetId: 'injected' }], insertItems: [],
  });
  assert.deepEqual(resolved.problems, []);
  assert.deepEqual(resolved.args['addNodes'], [{ label: 'Plain' }], 'an asset id can only come from a resolved icon');
});

test('ordinary diagram edits retain positions; relayout is explicit and centres mixed-height steps', () => {
  const first = addToDiagram(emptyDiagram(), [
    { key: 'a', label: 'Start', kind: 'terminator', colour: 'blue', footnote: false },
    { key: 'b', label: 'Gate', kind: 'decision', colour: 'yellow', footnote: false },
  ], [{ from: 'a', to: 'b', label: '', dashed: false }]).doc;
  assert.equal(first.nodes[0]!.y + first.nodes[0]!.height / 2, first.nodes[1]!.y + first.nodes[1]!.height / 2);
  first.nodes[0]!.x = 999;
  const edited = applyDiagramUpdate(first, { updateNodes: [{ node: 'Start', colour: 'green' }] });
  assert.equal(edited.doc.nodes[0]!.x, 999);
  const arranged = applyDiagramUpdate(edited.doc, { relayout: true });
  assert.deepEqual(arranged.problems, []);
  const [start, gate] = arranged.doc.nodes;
  assert.notEqual(start!.x, 999, 'relayout moves the shapes');
  assert.equal(Math.min(start!.x, gate!.x), 80, 'the page starts at the layout margin');
  assert.equal(start!.y + start!.height / 2, gate!.y + gate!.height / 2, 'mixed-height steps share one centre line');
});

test('Athena can move, resize, regroup, align and evenly space shapes', async () => {
  const { describeDiagramChanges } = await import('../src/ai/diagramProposals.js');
  const spec = (key: string) => ({ key, label: key.toUpperCase(), kind: 'process' as const, colour: 'blue', footnote: false });
  const plain = (from: string, to: string) => ({ from, to, label: '', dashed: false });
  const base = addToDiagram(emptyDiagram(), ['g', 'a', 'b', 'c'].map(spec), [plain('a', 'b'), plain('b', 'c')]).doc;
  const at = (doc: DiagramDocument, label: string) => doc.nodes.find(n => n.label === label)!;
  const group = at(base, 'G');
  Object.assign(group, { kind: 'container', x: 0, y: 0, width: 600, height: 200 });
  Object.assign(at(base, 'A'), { x: 20, y: 40, parentId: group.id });
  Object.assign(at(base, 'B'), { x: 300, y: 60, parentId: group.id });
  Object.assign(at(base, 'C'), { x: 800, y: 300 });
  base.edges[0]!.waypoints = [{ x: 200, y: 80 }];
  base.edges[1]!.waypoints = [{ x: 700, y: 100 }];

  const moved = applyDiagramUpdate(base, { updateNodes: [{ node: 'G', x: 100, width: 700 }] });
  assert.deepEqual(moved.problems, []);
  assert.deepEqual([at(moved.doc, 'G').x, at(moved.doc, 'G').width, at(moved.doc, 'A').x, at(moved.doc, 'B').x, at(moved.doc, 'C').x], [100, 700, 120, 400, 800], 'contents move with their group');
  assert.deepEqual(moved.doc.edges[0]!.waypoints, [{ x: 300, y: 80 }], 'a connector inside the group keeps its bends');
  assert.deepEqual(moved.doc.edges[1]!.waypoints, [], 'a connector leaving the group re-routes');

  const regrouped = applyDiagramUpdate(base, { updateNodes: [{ node: 'C', parent: 'G' }, { node: 'G', parent: 'G' }, { node: 'B', parent: 'A' }] });
  assert.equal(at(regrouped.doc, 'C').parentId, group.id);
  assert.deepEqual(regrouped.problems, ['"G" cannot go inside itself or its own contents.', '"A" is not a group or swimlane.']);

  const spaced = applyDiagramUpdate(base, {
    align: [{ nodes: ['G', 'A', 'C'], mode: 'top' }],
    distribute: [{ nodes: ['A', 'B', 'C'], axis: 'horizontal' }],
    updateEdges: [{ from: 'B', to: 'C', route: 'straight', arrows: 'both' }],
    removeEdges: [{ from: 'A', to: 'B' }],
  });
  assert.deepEqual(spaced.problems, []);
  assert.deepEqual([at(spaced.doc, 'G').y, at(spaced.doc, 'A').y, at(spaced.doc, 'C').y], [0, 40, 0], 'a shape aligns with its group, not inside it');
  const [a, b, c] = ['A', 'B', 'C'].map(l => at(spaced.doc, l));
  assert.equal(b!.x - (a!.x + a!.width), c!.x - (b!.x + b!.width), 'equal gaps');
  assert.deepEqual(spaced.doc.edges.map(e => [e.route, e.arrows, e.waypoints.length]), [['straight', 'both', 0]]);
  assert.doesNotThrow(() => validateDiagramDocument(spaced.doc, new Set()));
  assert.deepEqual(describeDiagramChanges(base, spaced.doc), [
    'Move 2 shapes: "B", "C"', 'Remove connector "A" → "B"', 'Change 1 connector: "B" → "C"',
  ]);
});
test('the note open beside the chat must go through a reviewed edit', async t => {
  const db = await database(t);
  const result = await executeAssetTool(db, 'update_note', { noteId: 'n1', content: 'x' }, 'n1') as Record<string, unknown>;
  assert.match(String(result['error']), /propose_note_edit/);
});

test('Athena can add a decision gate with its delegation, acceptance and shared governance rules', () => {
  const { doc, problems } = applyDiagramUpdate(emptyDiagram(), {
    diagramType: 'ai-flow',
    addLanes: [{ key: 'ai', label: 'AI agents', owner: 'Claims AI team' }],
    addNodes: [
      { key: 'ds', label: 'Steward', lane: 'ai', stepType: 'digital_steward' },
      { key: 'gate', label: 'May work begin?', lane: 'ai', stepType: 'decision_gate',
        gate: { gateKind: 'bogus', delegation: { permittedWork: 'Triage only', onFail: 'rework' }, acceptance: { requiredOutputs: ['Summary'], onFail: 'hold' },
          shared: { accountableOwner: 'Claims manager', recordRequirements: ['outcome'] } } },
      { key: 'plain', label: 'Rules', lane: 'ai', stepType: 'decision_rules', gate: { gateKind: 'acceptance' } },
      { key: 'review', label: 'Review', lane: 'ai', stepType: 'human_task' },
    ],
    addEdges: [{ from: 'ds', to: 'gate' }, { from: 'gate', to: 'review', gateEvaluation: 'acceptance', gateOutcome: 'escalate' }],
  });
  assert.deepEqual(problems, []);
  const gate = doc.nodes.find((n) => n.label === 'May work begin?')!;
  assert.equal(gate.kind, 'decision');
  assert.deepEqual(gate.flow?.gate, {
    gateKind: 'delegation_acceptance', delegation: { permittedWork: 'Triage only' }, acceptance: { requiredOutputs: ['Summary'], onFail: 'hold' },
    shared: { accountableOwner: 'Claims manager', recordRequirements: ['outcome'] },
  });
  assert.equal(doc.nodes.find((n) => n.label === 'Rules')!.flow?.gate, undefined, 'only decision gates carry gate rules');
  assert.deepEqual(doc.edges.map((e) => [e.flow?.gateEvaluation, e.flow?.gateOutcome]), [[undefined, undefined], ['acceptance', 'escalate']]);
  assert.doesNotThrow(() => validateDiagramDocument(JSON.parse(JSON.stringify(doc)), new Set()));
});
