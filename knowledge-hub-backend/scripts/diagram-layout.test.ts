import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { rankFlowNodes } from '../src/services/aiFlow.js';
import { layoutGeneralDiagram } from '../src/services/diagramLayout.js';
import { validateDiagramDocument } from '../src/services/diagramValidation.js';
import { emptyDiagram, type DiagramDocument, type DiagramEdge, type DiagramNode } from '../src/types/diagram.js';
import { buildDesignedDiagram, parseDiagramPlan, type DiagramLook, type DiagramPlan } from '../src/services/diagramDesigner.js';
import { diagramLook, references, styleExample } from '../src/services/diagramCandidates.js';

const shape = { originalId: null, description: '', parent: null, row: 0, column: 0, rowSpan: 1, columnSpan: 1, colour: 'grey', role: null, stepType: null, icon: null, callout: null, textSize: 'body', footnote: false } as const;
/** A shape as she plans it: what a plan must say about it, with everything else left to its default. */
const planned = (key: string, kind: DiagramNode['kind'], label: string, over: object = {}): object => ({ key, kind, label, parent: null, row: 0, column: 0, ...over });
const sketch = (look: DiagramLook, nodes: object[], edges: object[] = [], legend: object[] = []): object => ({ title: 'Sketch', description: '', look, modelledOn: [], nodes, edges, legend });
const draw = (...plan: Parameters<typeof sketch>): DiagramDocument => buildDesignedDiagram(parseDiagramPlan(sketch(...plan)));
const named = (document: DiagramDocument, label: string): DiagramNode => document.nodes.find(n => n.label === label)!;

test('Daedalus validates its grid, sizes readable groups and retains original shape identity', () => {
  const original = node('Original', { description: 'Original description' });
  const plan: DiagramPlan = { title: 'Reviewed flow', description: '', notes: '', look: 'process', redraw: false, modelledOn: [], legend: [], nodes: [
    { ...shape, key: 'group', kind: 'container', label: 'Process' },
    { ...shape, key: 'start', originalId: original.id, kind: 'process', label: 'Start', description: 'Read the request', parent: 'group', colour: 'blue' },
    { ...shape, key: 'finish', kind: 'process', label: 'Finish', parent: 'group', column: 1, colour: 'green' },
  ], edges: [{ from: 'start', to: 'finish', label: '', role: 'primary', twoWay: false }] };
  const output = buildDesignedDiagram(parseDiagramPlan(plan), doc([original]));
  assert.equal(output.nodes.find(n => n.label === 'Start')?.id, original.id);
  const group = output.nodes.find(n => n.kind === 'container')!;
  const children = output.nodes.filter(n => n.parentId === group.id);
  assert.equal(children.length, 2);
  for (const child of children) {
    assert.ok(child.x > group.x && child.x + child.width < group.x + group.width);
    assert.ok(child.y > group.y && child.y + child.height < group.y + group.height);
  }
  assert.ok(children[0]!.x + children[0]!.width < children[1]!.x);
  assert.equal(output.edges.length, 1);
  assert.equal(original.label, 'Original', 'candidate generation never mutates the original');
  assert.throws(() => parseDiagramPlan({ ...plan, nodes: [...plan.nodes, { ...plan.nodes[2], key: 'duplicate' }] }), /same grid cell/);
  assert.throws(() => buildDesignedDiagram({ ...plan, nodes: plan.nodes.map(n => n.key === 'start' ? { ...n, originalId: randomUUID() } : n) }, doc([original])), /outside the source/);
});

test('Ariadne draws in his looks: card sizes, role headers, neutral fills, flat agentic steps and unbent connectors', () => {
  const process = buildDesignedDiagram(parseDiagramPlan({ title: 'Leave request', description: '', look: 'process', modelledOn: [], legend: [], nodes: [
    { ...shape, key: 'title', kind: 'text', label: 'Leave of Absence: Process and Technology Contribution', textSize: 'title' },
    { ...shape, key: 'ask', kind: 'process', label: 'Request leave', role: 'human', row: 1 },
    { ...shape, key: 'check', kind: 'decision', label: 'Complete?', row: 1, column: 1, icon: 'decision-tree' },
    { ...shape, key: 'tech', kind: 'process', label: 'Copilot Studio', colour: 'purple', row: 2 },
    { ...shape, key: 'note', kind: 'text', label: 'Proposed mapping only.', callout: 'assumption', row: 2, column: 1 },
  ], edges: [{ from: 'ask', to: 'check', label: '', role: 'primary' }] }));
  const [title, ask, check, tech, note] = process.nodes as [DiagramNode, DiagramNode, DiagramNode, DiagramNode, DiagramNode];
  // The measurements his own process diagrams use, not the 200 by 96 tinted boxes she drew before.
  assert.deepEqual([ask.width, ask.height, ask.fontSize, ask.fill, ask.stroke, ask.header], [140, 64, 14, '#ffffff', '#e0e0e0', 'Human']);
  assert.equal(ask.textAlign, undefined, 'an explicit alignment would hide the role tile');
  assert.deepEqual([check.fill, check.stroke, check.icon], ['#fffbeb', '#f1c21b', undefined]);
  assert.deepEqual([tech.fill, tech.stroke], ['#ffffff', '#8a3ffc'], 'colour goes on the border; the fill stays neutral');
  assert.equal(note.calloutType, 'assumption');
  assert.equal(title.fontSize, 36);
  assert.ok(title.width > 400 && check.x - (ask.x + ask.width) < 200, 'a wide title does not push the second column away');
  assert.equal(process.edges[0]!.waypoints.length, 0, 'a clear run between neighbours has no fixed bends');
  assert.equal(process.diagramType, undefined);

  const agentic = buildDesignedDiagram(parseDiagramPlan({ title: 'Agents', description: '', look: 'agentic', modelledOn: [], legend: [], nodes: [
    { ...shape, key: 'steward', kind: 'process', label: 'Digital Steward', stepType: 'digital_steward', role: 'agent' },
    { ...shape, key: 'gate', kind: 'process', label: 'Human decision', stepType: 'decision_gate', column: 1 },
  ], edges: [{ from: 'steward', to: 'gate', label: '', role: 'control' }] }));
  const [steward, gate] = agentic.nodes as [DiagramNode, DiagramNode];
  assert.equal(agentic.diagramType, 'ai-flow');
  assert.deepEqual([steward.flow?.stepType, steward.header, steward.width, steward.height], ['digital_steward', undefined, 170, 72]);
  assert.equal(gate.kind, 'decision', 'a gate is drawn as a decision whatever shape was asked for');
  assert.deepEqual([agentic.edges[0]!.flow?.edgeType, agentic.edges[0]!.dashed, agentic.edges[0]!.stroke], ['control', true, '#da1e28']);

  // A shape he drew keeps its own look and size when she is not asked to change it.
  const his = node('Original', { fill: '#262626', stroke: '#b28600', width: 190, height: 81, header: 'Pipeline' });
  const kept = buildDesignedDiagram(parseDiagramPlan({ title: 'Redraw', description: '', look: 'process', modelledOn: [], legend: [], edges: [],
    nodes: [{ ...shape, key: 'a', originalId: his.id, kind: 'process', label: 'Original' }] }), doc([his])).nodes[0]!;
  assert.deepEqual([kept.fill, kept.stroke, kept.width, kept.height, kept.header], ['#262626', '#b28600', 190, 81, 'Pipeline']);
});

test('his diagrams are sorted into looks, and one outside the workstream boundary shows its styling without its words', () => {
  const steps = [node('Assess', { flow: { stepType: 'digital_worker' } }), node('Decide', { flow: { stepType: 'human_task' } }), node('Act', { flow: { stepType: 'specialist_agent' } })];
  assert.equal(diagramLook(doc(steps)), 'agentic');
  const panels = Array.from({ length: 3 }, (_, i) => node(`Layer ${i}`, { kind: 'container' }));
  assert.equal(diagramLook(doc([...panels, node('Service'), node('Store'), node('Gateway')])), 'architecture');
  const a = node('Confidential client step', { header: 'Agent', stroke: '#8a3ffc', description: 'Private detail' });
  const b = node('Review');
  const flow = doc([a, b], [{ ...edge(a, b), label: 'Secret handoff' }]);
  assert.equal(diagramLook(flow), 'process');
  const source = { id: randomUUID(), title: 'Client process', project: 'other', revision: 1, document: flow, look: 'process' as const };
  const outside = JSON.stringify(styleExample({ ...source, inScope: false }));
  assert.doesNotMatch(outside, /Confidential|Client process|Secret handoff|Private detail/);
  assert.match(outside, /"role":"agent"/);
  assert.match(outside, /"colour":"purple"/);
  assert.match(JSON.stringify(styleExample({ ...source, inScope: true })), /Confidential client step.*Secret handoff/s);
});

test('a band lines up with the columns beneath it, and a panel that spans rows covers them', () => {
  const drawing = draw('architecture', [
    planned('context', 'container', 'Context', { columnSpan: 3 }),
    ...['People', 'Knowledge', 'Processes', 'Policies', 'Memory'].map((label, column) => planned(label, 'process', label, { parent: 'context', column })),
    planned('users', 'container', 'Users', { row: 1, rowSpan: 2 }), planned('staff', 'process', 'Staff', { parent: 'users' }),
    planned('runtime', 'container', 'Runtime', { row: 1, column: 1 }), planned('agents', 'process', 'Agents', { parent: 'runtime' }),
    planned('data', 'container', 'Data', { row: 1, column: 2 }), planned('lake', 'process', 'Lake', { parent: 'data' }),
    planned('bus', 'container', 'Service bus', { row: 2, column: 1, columnSpan: 2 }), planned('routing', 'process', 'Routing', { parent: 'bus' }),
  ]);
  const [context, users, runtime, data, bus] = ['Context', 'Users', 'Runtime', 'Data', 'Service bus']
    .map(label => named(drawing, label)) as [DiagramNode, DiagramNode, DiagramNode, DiagramNode, DiagramNode];
  // The band needs more room than the three panels under it, so their columns widen to it; the bus needs less than its two, and fills them.
  assert.deepEqual([context.x, right(context)], [users.x, right(data)]);
  assert.deepEqual([bus.x, right(bus)], [runtime.x, right(data)]);
  assert.deepEqual([users.y, bottom(users)], [runtime.y, bottom(bus)]);
  assertTidy(drawing);
});

test('a redraw restyles the shapes it carries over, a short band takes the free column and paragraphs stay at the top', () => {
  const his = node('Original', { fill: '#262626', stroke: '#b28600', width: 90, height: 30, textAlign: 'left' });
  const plan = sketch('architecture', [
    planned('band', 'container', 'Context', { columnSpan: 2 }), planned('a', 'process', 'Original', { parent: 'band', originalId: his.id }),
    planned('b', 'process', 'Left', { row: 1 }), planned('c', 'process', 'Middle', { row: 1, column: 1 }), planned('d', 'process', 'Right', { row: 1, column: 2 }),
    planned('notes', 'container', 'Principles', { column: 3, rowSpan: 6 }),
    planned('one', 'text', 'First', { parent: 'notes', description: 'Text' }), planned('two', 'text', 'Second', { parent: 'notes', row: 1, description: 'Text' }),
    ...[2, 3, 4, 5].map(row => planned(`step${row}`, 'process', `Step ${row}`, { row })),
  ]);
  const drawing = buildDesignedDiagram(parseDiagramPlan({ ...plan, redraw: true }), doc([his]));
  const [card, band, notes, one, two] = ['Original', 'Context', 'Principles', 'First', 'Second'].map(label => named(drawing, label)) as DiagramNode[];
  assert.equal(card!.id, his.id);
  assert.deepEqual([card!.fill, card!.textAlign, card!.width > 90], ['#ffffff', undefined, true]);
  // A band runs the whole width, over the side column, which starts beneath it.
  assert.equal(right(band!), right(notes!));
  assert.ok(notes!.y > bottom(band!));
  assert.ok(two!.y - bottom(one!) < 40);
  assert.equal(named(buildDesignedDiagram(parseDiagramPlan(plan), doc([his])), 'Original').fill, '#262626');
  // A card she opens into a panel of cards does not keep its old list as a description.
  const list = node('Tools', { description: 'One · Two' });
  const split = sketch('architecture', [planned('tools', 'container', 'Tools', { originalId: list.id }), planned('one', 'process', 'One', { parent: 'tools' })]);
  assert.equal(named(buildDesignedDiagram(parseDiagramPlan({ ...split, redraw: true }), doc([list])), 'Tools').description, undefined);
});

test('cards in a panel are one size, and a panel with fewer of them fills its width with equal spacing', () => {
  const channels = ['Web chat', 'Email', 'Voice', 'Telecommunications'];
  const drawing = draw('architecture', [
    planned('channels', 'container', 'Channels'), ...channels.map((label, column) => planned(label, 'process', label, { parent: 'channels', column })),
    planned('records', 'container', 'Records', { row: 1 }),
    planned('crm', 'process', 'CRM', { parent: 'records' }), planned('billing', 'process', 'Billing', { parent: 'records', column: 1 }),
  ]);
  const cards = channels.map(label => named(drawing, label));
  const [first, last, crm, billing] = [named(drawing, 'Web chat'), named(drawing, 'Telecommunications'), named(drawing, 'CRM'), named(drawing, 'Billing')];
  // One long word needs a wider card than the rest, and every card beside it takes that size.
  assert.deepEqual(cards.map(card => [card.width, card.height]), cards.map(() => [last.width, last.height]));
  assert.ok(first.width > named(draw('architecture', [planned('alone', 'process', 'Web chat')]), 'Web chat').width);
  // Two cards under four grow to fill their panel, with the space between them equal to the space either side.
  const records = named(drawing, 'Records');
  assert.deepEqual([crm.width, crm.height], [billing.width, billing.height]);
  assert.ok(crm.width > last.width);
  const spaces = [crm.x - records.x, billing.x - right(crm), right(records) - right(billing)];
  assert.ok(Math.max(...spaces) - Math.min(...spaces) <= 1);
});

test('a card keeps its size in a tall column, fills a wider panel, and is a bar only across columns or between stacked panels', () => {
  const drawing = draw('architecture', [
    planned('column', 'container', 'Experience', { rowSpan: 2 }), planned('teams', 'process', 'Teams', { parent: 'column' }),
    planned('web', 'process', 'Web', { parent: 'column', row: 1 }),
    planned('harness', 'container', 'Harness', { column: 1 }),
    ...[0, 1, 2].map(column => planned(`part${column}`, 'process', `Part ${column}`, { parent: 'harness', column })),
    planned('blueprints', 'process', 'Blueprints', { parent: 'harness', row: 1, columnSpan: 3 }),
    planned('lower', 'container', 'Lower', { column: 1, row: 1 }),
    planned('build', 'container', 'Build', { parent: 'lower' }),
    ...[0, 1, 2].map(column => planned(`step${column}`, 'process', `Step ${column}`, { parent: 'build', column })),
    planned('agents', 'process', 'Agents', { parent: 'lower', row: 1 }),
  ]);
  const [teams, web, part, blueprints, build, agents] = ['Teams', 'Web', 'Part 0', 'Blueprints', 'Build', 'Agents']
    .map(label => named(drawing, label)) as DiagramNode[];
  const column = named(drawing, 'Experience');
  assert.deepEqual([teams!.width, teams!.height], [140, 64]);
  // The space between two cards is the space below the last one, give or take the pixels left over from dividing it up.
  assert.ok(Math.abs((web!.y - bottom(teams!)) - (bottom(column) - bottom(web!))) <= 2);
  // The bar starts and ends with the cards above it.
  const [from, to] = [named(drawing, 'Part 0'), named(drawing, 'Part 2')];
  assert.deepEqual([blueprints!.x, right(blueprints!)], [from.x, right(to)]);
  const harness = named(drawing, 'Harness');
  assert.ok(part!.width > 140);
  assert.ok(Math.abs((from.x - harness.x) - (right(harness) - right(to))) <= 1);
  assert.equal(agents!.width, build!.width);
  assertTidy(drawing);
});

test('a flow reads one way, stages share their top and bottom, and every gap is the same even where a label needs room', () => {
  const stage = (key: string, label: string, over: object): object[] => [planned(key, 'container', label, over), planned(`${key}-card`, 'process', `${label} card`, { parent: key })];
  const link = (from: string, to: string, label = ''): object => ({ from, to, label, role: 'primary' });
  const drawing = draw('architecture', [
    ...stage('context', 'Context', { columnSpan: 3 }),
    ...stage('users', 'Users', { row: 1 }), ...stage('experience', 'Experience', { row: 2 }),
    ...stage('runtime', 'Runtime', { row: 1, column: 1 }), ...stage('bus', 'Bus', { row: 2, column: 1 }),
    ...stage('data', 'Data', { row: 1, column: 2 }), planned('lake', 'process', 'Lake', { parent: 'data', column: 1 }),
  ], [link('users', 'experience', 'Asks for access'), link('experience', 'runtime'), link('experience', 'bus'), link('runtime', 'data'), link('bus', 'data')]);
  const [context, users, experience, runtime, bus, data] = ['Context', 'Users', 'Experience', 'Runtime', 'Bus', 'Data']
    .map(label => named(drawing, label)) as [DiagramNode, DiagramNode, DiagramNode, DiagramNode, DiagramNode, DiagramNode];
  // Experience is the step after Users, so it takes its own column rather than sitting under it.
  // A pillar's cards are one column, however they were planned.
  assert.equal(named(drawing, 'Lake').x, named(drawing, 'Data card').x);
  assert.ok(experience.x > right(users));
  assert.deepEqual([users, experience, data].map(n => [n.y, bottom(n)]), [users, experience, data].map(() => [runtime.y, bottom(bus)]));
  const gap = experience.x - right(users);
  assert.ok(gap > 60, 'the label widened the gap');
  assert.deepEqual([runtime.x - right(experience), data.x - right(runtime), bus.y - bottom(runtime), runtime.y - bottom(context)], [gap, gap, gap, gap]);
  // A connector that turns does so half way across the gap.
  for (const edge of drawing.edges.filter(e => e.waypoints.length > 0 && e.sourceId === experience.id)) {
    assert.deepEqual(edge.waypoints.map(p => p.x), edge.waypoints.map(() => right(experience) + gap / 2));
  }
  assert.ok(drawing.edges.some(e => e.sourceId === experience.id && e.waypoints.length > 0));
  assertTidy(drawing);
});

test('panels stacked in a grid are one width, and a single row of them is sized to what each holds', () => {
  const panel = (key: string, cards: number, over: object): object[] => [planned(key, 'container', key, { parent: 'all', ...over }),
    ...Array.from({ length: cards }, (_, i) => planned(`${key}${i}`, 'process', `${key}${i}`, { parent: key, column: i }))];
  const grid = draw('architecture', [planned('all', 'container', 'All'), ...panel('A', 1, {}), ...panel('B', 3, { column: 1 }), ...panel('C', 2, { row: 1 }), ...panel('D', 1, { row: 1, column: 1 })]);
  assert.equal(new Set(['A', 'B', 'C', 'D'].map(label => named(grid, label).width)).size, 1);
  const row = draw('architecture', [planned('all', 'container', 'All'), ...panel('A', 1, {}), ...panel('B', 3, { column: 1 })]);
  assert.ok(named(row, 'A').width < named(row, 'B').width);
});

test('a band of panels is one row, stacked at most three deep, with one card size filling it', () => {
  const panel = (key: string, cards: number, over: object): object[] => [planned(key, 'container', key, { parent: 'base', ...over }),
    ...Array.from({ length: cards }, (_, row) => planned(`${key}${row}`, 'process', `${key}${row}`, { parent: key, row }))];
  const drawing = draw('architecture', [
    ...[0, 1].flatMap(column => [planned(`side${column}`, 'container', `Side ${column}`, { column }), planned(`s${column}`, 'process', `S${column}`, { parent: `side${column}` })]),
    planned('base', 'container', 'Base', { row: 1, columnSpan: 2 }),
    ...panel('A', 5, {}), ...panel('B', 1, { column: 1 }), ...panel('C', 2, { row: 1 }),
  ]);
  const [base, a, b, c] = ['Base', 'A', 'B', 'C'].map(label => named(drawing, label)) as [DiagramNode, DiagramNode, DiagramNode, DiagramNode];
  assert.deepEqual([a, b, c].map(n => [n.y, n.height]), [a, b, c].map(() => [a.y, a.height]));
  assert.ok(a.x < b.x && b.x < c.x);
  const cards = ['A0', 'A1', 'A2', 'A3', 'A4', 'B0', 'C0', 'C1'].map(label => named(drawing, label));
  assert.deepEqual(cards.map(n => [n.width, n.height]), cards.map(() => [cards[0]!.width, cards[0]!.height]));
  assert.equal(new Set(cards.slice(0, 5).map(n => n.y)).size, 3);
  assert.ok(Math.abs((a.x - base.x) - (right(base) - right(c))) <= 3);
});

test('a root title does not widen the tracks beneath it', () => {
  const cards = [planned('a', 'process', 'First', { row: 1 }), planned('b', 'process', 'Second', { row: 1, column: 1 })];
  const without = draw('process', cards);
  const withTitle = draw('process', [planned('title', 'text', 'A very long heading that extends across and beyond the columns beneath it', { textSize: 'title' }), ...cards]);
  assert.ok(named(withTitle, 'A very long heading that extends across and beyond the columns beneath it').width > right(named(withTitle, 'Second')) - named(withTitle, 'First').x);
  assert.equal(named(withTitle, 'Second').x - right(named(withTitle, 'First')), named(without, 'Second').x - right(named(without, 'First')));
});

test('cards sharing an architecture panel fill the same row height', () => {
  const drawing = draw('architecture', [
    planned('panel', 'container', 'Panel'),
    planned('tall', 'process', 'A card with a sufficiently long label to wrap onto several separate lines', { parent: 'panel' }),
    planned('short', 'process', 'Short', { parent: 'panel', column: 1 }),
    planned('third', 'process', 'Other', { parent: 'panel', row: 1 }),
  ]);
  const cards = ['A card with a sufficiently long label to wrap onto several separate lines', 'Short', 'Other'].map(label => named(drawing, label));
  assert.ok(cards[0]!.height > 64);
  assert.deepEqual(cards.map(card => card.height), cards.map(() => cards[0]!.height));
  assert.deepEqual(cards.map(card => card.width), cards.map(() => cards[0]!.width));
});

test('return paths use free local ports regardless of edge order', () => {
  const nodes = [planned('a', 'process', 'A'), planned('b', 'process', 'B', { column: 1 })];
  const forward = { from: 'a', to: 'b' };
  const feedback = { from: 'b', to: 'a', role: 'feedback' };
  for (const edges of [[forward, feedback], [feedback, forward]]) {
    const drawing = draw('process', nodes, edges);
    const outgoing = drawing.edges.find(edge => edge.sourceId === named(drawing, 'A').id)!;
    const returning = drawing.edges.find(edge => edge.sourceId === named(drawing, 'B').id)!;
    assert.deepEqual([outgoing.sourcePort, outgoing.targetPort], ['right', 'left']);
    assert.deepEqual([returning.sourcePort, returning.targetPort], ['bottom', 'bottom']);
    assert.equal(outgoing.waypoints.length, 0);
    assert.equal(returning.waypoints.length, 0);
  }
});

test('decision branches use separate exits and offset only the bent short label', () => {
  const drawing = draw('process', [
    planned('gate', 'decision', 'Ready?'),
    planned('yes', 'process', 'Proceed', { column: 1 }),
    planned('no', 'process', 'Revise', { row: 1, column: 1 }),
  ], [{ from: 'gate', to: 'yes', label: 'Yes' }, { from: 'gate', to: 'no', label: 'No' }]);
  const yes = drawing.edges.find(edge => edge.label === 'Yes')!;
  const no = drawing.edges.find(edge => edge.label === 'No')!;
  assert.notEqual(yes.sourcePort, no.sourcePort);
  assert.equal(yes.waypoints.length, 0);
  assert.equal(no.waypoints.length, 0);
  assert.equal(yes.labelOffset, undefined);
  assert.ok(no.labelOffset && (no.labelOffset.x !== 0 || no.labelOffset.y !== 0));
});

test('a connector blocked by a tall intervening card gets a local detour', () => {
  const obstacle = Array(30).fill('blocking').join(' ');
  const drawing = draw('process', [
    planned('a', 'process', 'A'), planned('obstacle', 'process', obstacle, { column: 1 }),
    planned('b', 'process', 'B', { column: 2 }),
  ], [{ from: 'a', to: 'b' }]);
  const middle = named(drawing, obstacle);
  const bends = drawing.edges[0]!.waypoints;
  assert.ok(bends.length > 0);
  assert.ok(bends.some(point => point.y < middle.y || point.y > bottom(middle)));
});

test('architecture connectors keep their original facing and feedback ports', () => {
  const drawing = draw('architecture', [planned('a', 'process', 'A'), planned('b', 'process', 'B', { column: 1 })],
    [{ from: 'a', to: 'b' }, { from: 'b', to: 'a', role: 'feedback' }]);
  assert.deepEqual(drawing.edges.map(edge => [edge.sourcePort, edge.targetPort]), [['right', 'left'], ['top', 'top']]);
});

test('a coloured top-level panel has a heavy border and a centred title, plain shapes inside it take its colour, and the key is kept hidden', () => {
  const drawing = draw('architecture', [
    planned('foundation', 'container', 'Foundation', { colour: 'purple' }),
    planned('security', 'container', 'Security', { parent: 'foundation' }),
    planned('sentinel', 'process', 'Sentinel', { parent: 'security' }), planned('vault', 'process', 'Key Vault', { parent: 'security', column: 1, colour: 'green' }),
    planned('other', 'container', 'Other', { column: 1 }), planned('misc', 'process', 'Miscellany', { parent: 'other' }),
  ], [], [{ colour: 'purple', label: 'Platform services' }]);
  const [foundation, security, sentinel, vault, other, misc] = drawing.nodes as [DiagramNode, DiagramNode, DiagramNode, DiagramNode, DiagramNode, DiagramNode];
  assert.deepEqual([foundation.stroke, foundation.strokeWidth, foundation.textAlign], ['#8a3ffc', 3, 'center']);
  assert.deepEqual([security.stroke, security.strokeWidth], ['#8a3ffc', undefined], 'a panel inside it takes the colour, not the weight');
  assert.deepEqual([sentinel.stroke, vault.stroke], ['#8a3ffc', '#198038'], 'a card with a colour of its own keeps it');
  assert.deepEqual([other.strokeWidth, misc.stroke], [undefined, '#e0e0e0'], 'nothing is coloured that was not asked to be');
  assert.deepEqual([drawing.legend?.visible, drawing.legend?.entries], [false, [{ colour: '#8a3ffc', label: 'Platform services' }]]);
});

test('a black card keeps the border the editor would repaint, and what she draws is a document the validator accepts', () => {
  const drawing = draw('architecture', [
    planned('estate', 'process', 'Existing estate', { colour: 'black' }),
    planned('group', 'container', '', { column: 1 }), planned('plain', 'process', 'Ordinary', { parent: 'group' }),
  ]);
  const [estate, , plain] = drawing.nodes as [DiagramNode, DiagramNode, DiagramNode];
  // The editor repaints a #ffffff card with a #161616 border as its grey default; the short form is left as drawn.
  assert.deepEqual([estate.fill, estate.stroke], ['#fff', '#161616']);
  assert.deepEqual([plain.fill, plain.stroke], ['#ffffff', '#e0e0e0']);
  assert.deepEqual(validateDiagramDocument(drawing, new Set()), drawing);
});

test('a note with body text is a paragraph block, tall enough for every line of it', () => {
  const points = ['Open by design.', 'Governed centrally.', 'Humans decide.', 'Evidence is kept.'];
  const [brief, full, bare] = draw('architecture', [
    planned('brief', 'text', 'Principles', { description: points[0] }),
    planned('full', 'text', 'Principles', { row: 1, description: points.join('\n') }),
    planned('bare', 'text', 'Principles', { row: 2 }),
  ]).nodes as [DiagramNode, DiagramNode, DiagramNode];
  // A caption is as wide as its words; a paragraph is set to a 360 measure however much it says.
  assert.ok(bare.width < 360 && brief.width >= 360);
  assert.equal(full.width, brief.width);
  // The editor draws the bold label, a blank line and then the description, each line 1.25 of the font size.
  assert.ok(full.height >= (points.length + 2) * full.fontSize * 1.25);
});

test('lanes share their columns and sit flush against each other', () => {
  const drawing = draw('process', [
    planned('requester', 'swimlane', 'Requester'), planned('procurement', 'swimlane', 'Procurement', { row: 1 }),
    planned('start', 'terminator', 'Start', { parent: 'requester' }),
    planned('raise', 'process', 'Raise the request', { parent: 'requester', column: 1, role: 'human' }),
    planned('amend', 'process', 'Add missing details', { parent: 'requester', column: 3, role: 'human' }),
    planned('check', 'process', 'Check the request', { parent: 'procurement', column: 2, role: 'human' }),
    planned('complete', 'decision', 'Complete?', { parent: 'procurement', column: 3 }),
  ]);
  const [requester, procurement, raise, amend, check, complete] = ['Requester', 'Procurement', 'Raise the request', 'Add missing details', 'Check the request', 'Complete?']
    .map(label => named(drawing, label)) as [DiagramNode, DiagramNode, DiagramNode, DiagramNode, DiagramNode, DiagramNode];
  assert.deepEqual([procurement.x, right(procurement), procurement.y], [requester.x, right(requester), bottom(requester)]);
  // One time axis: a step sits under the step that shares its column in the lane above, and between the steps either side of it.
  assert.equal(centreX(complete), centreX(amend));
  assert.ok(right(raise) < check.x && right(check) < amend.x);
  assertTidy(drawing);
});

test('a stage box sits on its row without pushing the branch beneath it away', () => {
  const lane = (staged: boolean): DiagramDocument => draw('process', [
    planned('procurement', 'swimlane', 'Procurement'),
    planned('check', 'process', 'Check the request', { parent: 'procurement', role: 'human' }),
    ...(staged ? [planned('due', 'container', 'Due diligence', { parent: 'procurement', column: 1 }),
      ...['Sanctions check', 'Financial health check', 'Insurance check'].map((label, row) => planned(label, 'process', label, { parent: 'due', row, role: 'human' }))] : []),
    planned('approved', 'decision', 'Approved?', { parent: 'procurement', column: 2 }),
    planned('reject', 'process', 'Reject the request', { parent: 'procurement', row: 1, column: 2, role: 'human' }),
  ]);
  const [staged, plain] = [lane(true), lane(false)];
  const drop = (document: DiagramDocument): number => named(document, 'Reject the request').y - bottom(named(document, 'Approved?'));
  const [due, approved] = [named(staged, 'Due diligence'), named(staged, 'Approved?')];
  // The stage is taller than the decision beside it, yet the branch under the decision is where it would be without the stage.
  assert.ok(due.height > approved.height);
  assert.equal(centreY(due), centreY(approved));
  assert.equal(drop(staged), drop(plain));
  assertTidy(staged);
});

test('a role given to a decision is ignored', () => {
  const [asked, bare] = draw('process', [
    planned('asked', 'decision', 'Complete?', { role: 'human' }), planned('bare', 'decision', 'Complete?', { row: 1 }),
  ]).nodes as [DiagramNode, DiagramNode];
  // His decisions carry no role: apart from where it sits, the shape is the one drawn without it.
  assert.equal(asked.header, undefined);
  assert.deepEqual({ ...asked, id: bare.id, y: bare.y }, bare);
});

test('an unlabelled box round everything in a panel is that panel, and its connectors go to the panel', () => {
  const lifted = parseDiagramPlan(sketch('architecture', [
    planned('bus', 'container', 'Service bus'), planned('frame', 'container', '', { parent: 'bus' }),
    planned('routing', 'process', 'Routing', { parent: 'frame' }), planned('events', 'process', 'Events', { parent: 'frame', column: 1 }),
    planned('caller', 'process', 'Caller', { column: 1 }),
  ], [{ from: 'caller', to: 'frame' }, { from: 'frame', to: 'bus' }]));
  assert.deepEqual(lifted.nodes.map(n => [n.key, n.parent]), [['bus', null], ['routing', 'bus'], ['events', 'bus'], ['caller', null]]);
  assert.deepEqual(lifted.edges.map(e => [e.from, e.to]), [['caller', 'bus']], 'a connector between the box and the panel it became joins nothing');
  // With a sibling beside it the box is a group of its own, and stays.
  const grouped = parseDiagramPlan(sketch('architecture', [
    planned('bus', 'container', 'Service bus'), planned('frame', 'container', '', { parent: 'bus' }),
    planned('routing', 'process', 'Routing', { parent: 'frame' }), planned('events', 'process', 'Events', { parent: 'bus', column: 1 }),
  ]));
  assert.deepEqual(grouped.nodes.map(n => [n.key, n.parent]), [['bus', null], ['frame', 'bus'], ['routing', 'frame'], ['events', 'bus']]);
});

test('a connector given once each way is one connector with a head at both ends, a repeat is drawn once, and differently labelled connectors stay two', () => {
  const ends = [planned('agents', 'process', 'Agents'), planned('bus', 'process', 'Bus', { column: 1 })];
  const joined = (...edges: object[]) => parseDiagramPlan(sketch('architecture', ends, edges)).edges.map(e => [e.from, e.to, e.label, e.twoWay]);
  assert.deepEqual(joined({ from: 'agents', to: 'bus' }, { from: 'bus', to: 'agents' }), [['agents', 'bus', '', true]]);
  assert.deepEqual(joined({ from: 'agents', to: 'bus', twoWay: true }, { from: 'bus', to: 'agents', twoWay: true }), [['agents', 'bus', '', true]]);
  assert.equal(joined({ from: 'agents', to: 'bus' }, { from: 'agents', to: 'bus' }).length, 1);
  assert.deepEqual(joined({ from: 'agents', to: 'bus', label: 'Asks' }, { from: 'bus', to: 'agents', label: 'Answers' }),
    [['agents', 'bus', 'Asks', false], ['bus', 'agents', 'Answers', false]]);
  assert.equal(joined({ from: 'agents', to: 'bus' }, { from: 'bus', to: 'agents', role: 'feedback' }).length, 2, 'a return path is a connector of its own');
  assert.deepEqual(draw('architecture', ends, [{ from: 'agents', to: 'bus' }, { from: 'bus', to: 'agents' }]).edges.map(e => e.arrows), ['both']);
});

test('two shapes in one cell are refused, and moved apart only once she has been asked to correct the plan', () => {
  const plan = sketch('architecture', [
    planned('wide', 'process', 'Wide', { columnSpan: 2 }), planned('next', 'process', 'Next', { column: 2 }),
    planned('late', 'process', 'Late', { column: 1, rowSpan: 2, columnSpan: 2 }),
  ]);
  assert.throws(() => parseDiagramPlan(plan), /same grid cell: Late/);
  // The later shape keeps its row, one cell in size, in the first free column from where it was put.
  assert.deepEqual(parseDiagramPlan(plan, true).nodes.map(n => [n.key, n.row, n.column, n.rowSpan, n.columnSpan]),
    [['wide', 0, 0, 1, 2], ['next', 0, 2, 1, 1], ['late', 0, 3, 1, 1]]);
});

test('harmless variation in her plan does not change the drawing', () => {
  const variant = (span: number, framed: boolean): DiagramDocument => draw('architecture', [
    planned('experience', 'container', 'Experience', { rowSpan: 3 }), planned('teams', 'process', 'Teams', { parent: 'experience' }),
    planned('runtime', 'container', 'Runtime', { column: 1 }), planned('agents', 'process', 'Agents', { parent: 'runtime' }),
    planned('bus', 'container', 'Service bus', { row: 1, column: 1 }), ...(framed ? [planned('frame', 'container', '', { parent: 'bus' })] : []),
    planned('routing', 'process', 'Routing', { parent: framed ? 'frame' : 'bus' }), planned('events', 'process', 'Events', { parent: framed ? 'frame' : 'bus', column: 1 }),
    planned('federated', 'container', 'Federated', { row: 2, column: 1 }), planned('partner', 'process', 'Partner', { parent: 'federated' }),
    planned('apps', 'container', 'Applications', { column: 2, rowSpan: span }),
    ...['SAP', 'Dynamics', 'Oracle', 'Salesforce', 'Slack', 'Workday'].map((label, row) => planned(label, 'process', label, { parent: 'apps', row })),
  ]);
  const geometry = (document: DiagramDocument) => document.nodes.map(n => [n.label, n.x, n.y, n.width, n.height]);
  const drawing = variant(3, false);
  // Applications needs more than two rows. The row beneath it is free, so it takes that rather than stretching the stack beside it.
  assert.deepEqual(geometry(variant(2, false)), geometry(drawing));
  assert.equal(bottom(named(drawing, 'Applications')), bottom(named(drawing, 'Federated')));
  // A box she draws round all of a panel's contents is the panel itself.
  assert.deepEqual(geometry(variant(3, true)), geometry(drawing));
  assertTidy(drawing);
});

test('an exemplar reaches her as the plan that draws it: panels by their edges with spans, lanes by their centres on shared columns', () => {
  const read = (document: DiagramDocument) => {
    const plan = parseDiagramPlan(styleExample({ id: randomUUID(), title: 'His own', project: null, revision: 1, document, look: diagramLook(document), inScope: true }));
    const label = (key: string | null): string | null => plan.nodes.find(n => n.key === key)?.label ?? null;
    return {
      cells: plan.nodes.map(n => [n.label, n.kind, label(n.parent), n.row, n.column, n.rowSpan, n.columnSpan]),
      edges: plan.edges.map(e => [label(e.from), label(e.to), e.twoWay]),
    };
  };
  // Drawn by hand: edges are a few units out, and Platform is a box behind two cards, not their container.
  const context = node('Context', { kind: 'container', width: 520, height: 120 });
  const users = node('Users', { kind: 'container', y: 140, height: 260 });
  const runtime = node('Runtime', { kind: 'container', x: 180, y: 144, width: 340, height: 120 });
  const bus = node('Service bus', { kind: 'container', x: 184, y: 280, width: 336, height: 120 });
  const agents = node('Agents', { parentId: runtime.id, x: 200, y: 190, width: 140, height: 60 });
  const platform = node('Platform', { y: 420, width: 520, height: 110 });
  const storage = node('Storage', { x: 20, y: 456, width: 140, height: 60 });
  const network = node('Network', { x: 180, y: 456, width: 140, height: 60 });
  const panels = read(doc([context, users, runtime, bus, agents, platform, storage, network], [{ ...edge(runtime, bus), arrows: 'both' }]));
  assert.deepEqual(panels.cells, [
    ['Context', 'container', null, 0, 0, 1, 2], ['Users', 'container', null, 1, 0, 2, 1],
    ['Runtime', 'container', null, 1, 1, 1, 1], ['Service bus', 'container', null, 2, 1, 1, 1], ['Agents', 'process', 'Runtime', 0, 0, 1, 1],
    ['Platform', 'container', null, 3, 0, 1, 2], ['Storage', 'process', 'Platform', 0, 0, 1, 1], ['Network', 'process', 'Platform', 0, 1, 1, 1],
  ]);
  assert.deepEqual(panels.edges, [['Runtime', 'Service bus', true]]);

  const requester = node('Requester', { kind: 'swimlane', width: 700, height: 100 });
  const procurement = node('Procurement', { kind: 'swimlane', y: 100, width: 700, height: 120 });
  const start = node('Start', { kind: 'terminator', parentId: requester.id, x: 50, y: 18, width: 140 });
  const raise = node('Raise the request', { parentId: requester.id, x: 250, y: 18, width: 140 });
  const complete = node('Complete?', { kind: 'decision', parentId: procurement.id, x: 264, y: 120, width: 120, height: 80 });
  const record = node('Record the supplier', { parentId: procurement.id, x: 450, y: 128, width: 180 });
  const lanes = read(doc([requester, procurement, start, raise, complete, record], [edge(start, raise), edge(raise, complete), edge(complete, record)]));
  // The first step of the second lane sits under the second step of the first, so it is in the second column; no step spans, whatever its size.
  assert.deepEqual(lanes.cells, [
    ['Requester', 'swimlane', null, 0, 0, 1, 1], ['Procurement', 'swimlane', null, 1, 0, 1, 1],
    ['Start', 'terminator', 'Requester', 0, 0, 1, 1], ['Raise the request', 'process', 'Requester', 0, 1, 1, 1],
    ['Complete?', 'decision', 'Procurement', 0, 1, 1, 1], ['Record the supplier', 'process', 'Procurement', 0, 2, 1, 1],
  ]);
});

test('her exemplars are the diagrams the user tagged Exemplar and any the request points at, and no others', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`CREATE TABLE canvases (id uuid PRIMARY KEY, title text, project text, canvas_type text, deleted_at timestamptz);
      CREATE TABLE canvas_diagrams (canvas_id uuid, revision integer, document jsonb);
      CREATE TABLE tags (id uuid PRIMARY KEY, slug text);
      CREATE TABLE canvas_tags (canvas_id uuid, tag_id uuid, source text);`);
    const [exemplar, other] = [randomUUID(), randomUUID()];
    await pg.query('INSERT INTO tags VALUES ($1, $2), ($3, $4)', [exemplar, 'exemplar', other, 'architecture']);
    // Finished diagrams, any of which the old pick of the most-edited would have taken.
    const document = JSON.stringify(doc(Array.from({ length: 6 }, (_, i) => node(`Step ${i}`))));
    const save = async (title: string, revision: number, tag?: string, source = 'user'): Promise<string> => {
      const id = randomUUID();
      await pg.query(`INSERT INTO canvases VALUES ($1, $2, null, 'diagram')`, [id, title]);
      await pg.query('INSERT INTO canvas_diagrams VALUES ($1, $2, $3)', [id, revision, document]);
      if (tag) await pg.query('INSERT INTO canvas_tags VALUES ($1, $2, $3)', [id, tag, source]);
      return id;
    };
    const tagged = await save('Tagged by him', 3, exemplar);
    await save('Tagged automatically', 40, exemplar, 'auto');
    await save('Tagged as something else', 50, other);
    await save('Most edited', 99);
    const pointed = await save('Pointed at', 1);
    const db = { query: (sql: string, params?: unknown[]) => pg.query(sql, params) } as unknown as Pool;
    const studied = async (referenceIds: string[]): Promise<string[]> => (await references(db, { referenceIds }, {}, null)).map(e => e.id);
    assert.deepEqual(await studied([]), [tagged]);
    assert.deepEqual(await studied([pointed]), [pointed, tagged]);
  } finally { await pg.close(); }
});

const node = (label: string, over: Partial<DiagramNode> = {}): DiagramNode => ({
  id: randomUUID(), kind: 'process', label, x: 0, y: 0, width: 160, height: 64,
  parentId: null, fill: '#fff', stroke: '#161616', textColor: '#161616', fontSize: 16, assetId: null, ...over,
});
const edge = (source: DiagramNode, target: DiagramNode): DiagramEdge => ({
  id: randomUUID(), sourceId: source.id, targetId: target.id, sourcePort: 'right', targetPort: 'left',
  route: 'orthogonal', waypoints: [], label: '', stroke: '#525252', dashed: false, arrows: 'end',
});
const doc = (nodes: DiagramNode[], edges: DiagramEdge[] = []): DiagramDocument => ({ ...emptyDiagram(), nodes, edges });
const centreY = (node: DiagramNode): number => node.y + node.height / 2;
const centreX = (node: DiagramNode): number => node.x + node.width / 2;
const right = (node: DiagramNode): number => node.x + node.width;
const bottom = (node: DiagramNode): number => node.y + node.height;
/** No shape leaves its parent, and no two overlap unless one holds the other. */
const assertTidy = (document: DiagramDocument): void => {
  const holders = (n: DiagramNode): DiagramNode[] => document.nodes.filter(p => p.id === n.parentId).flatMap(p => [p, ...holders(p)]);
  document.nodes.forEach((a, i) => {
    for (const p of holders(a)) assert.ok(a.x >= p.x && right(a) <= right(p) && a.y >= p.y && bottom(a) <= bottom(p), `${a.label} lies inside ${p.label}`);
    for (const b of document.nodes.slice(i + 1)) {
      if (holders(a).includes(b) || holders(b).includes(a)) continue;
      assert.ok(right(a) <= b.x || right(b) <= a.x || bottom(a) <= b.y || bottom(b) <= a.y, `${a.label} is clear of ${b.label}`);
    }
  });
};

test('feedback loops leave the main path in consecutive columns, independent of edge order', () => {
  for (const links of [
    [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }],
    [{ from: 'c', to: 'a' }, { from: 'b', to: 'c' }, { from: 'a', to: 'b' }],
  ]) assert.deepEqual([...rankFlowNodes(['a', 'b', 'c', 'd'], links).values()], [0, 1, 2, 0]);
  assert.deepEqual([...rankFlowNodes(['a'], [{ from: 'a', to: 'a' }, { from: 'missing', to: 'a' }]).values()], [0]);
});

test('mixed-height steps share a centreline and have an exact 80-unit horizontal gap', () => {
  const a = node('Start', { height: 52 });
  const b = node('Gate', { kind: 'decision', height: 90, width: 140 });
  const c = node('Finish', { height: 80 });
  const input = doc([a, b, c], [edge(a, b), edge(b, c), edge(c, a)]);
  const out = layoutGeneralDiagram(input);
  const [x, y, z] = out.nodes as [DiagramNode, DiagramNode, DiagramNode];
  assert.equal(centreY(x), centreY(y));
  assert.equal(centreY(y), centreY(z));
  assert.equal(y.x - x.x - x.width, 80);
  assert.equal(z.x - y.x - y.width, 80);
  assert.ok(out.edges[2]!.waypoints.every(point => point.y < Math.min(...out.nodes.map(node => node.y))));
  assert.deepEqual(layoutGeneralDiagram(out), out, 'repeated layout is stable');
  assert.deepEqual(input.nodes, [a, b, c], 'input is unchanged');
  assert.deepEqual(validateDiagramDocument(out, new Set()), out);
});

test('forks and joins are centred with equal sibling gaps, not pinned to the top branch', () => {
  const a = node('Start');
  const b = node('Branch A');
  const c = node('Branch B');
  const d = node('Join');
  const out = layoutGeneralDiagram(doc([a, b, c, d], [edge(a, b), edge(a, c), edge(b, d), edge(c, d)]));
  const [start, first, second, join] = out.nodes as [DiagramNode, DiagramNode, DiagramNode, DiagramNode];
  assert.equal(centreY(start), (centreY(first) + centreY(second)) / 2);
  assert.equal(centreY(join), centreY(start));
  assert.equal(first.x, second.x);
  assert.equal(second.y - first.y - first.height, 40);
});

test('unconnected architectural components form an aligned grid with 20/16-unit gaps', () => {
  const out = layoutGeneralDiagram(doc(Array.from({ length: 6 }, (_, i) => node(`Component ${i}`, { width: 140 }))));
  const [a, b, c, d] = out.nodes as [DiagramNode, DiagramNode, DiagramNode, DiagramNode];
  assert.equal(a.y, b.y);
  assert.equal(b.y, c.y);
  assert.equal(d.x, a.x);
  assert.equal(b.x - a.x - a.width, 20);
  assert.equal(d.y - a.y - a.height, 16);
});

test('nested semantic groups retain their children, padding and geometry across relayout', () => {
  const group = node('Group', { kind: 'container', width: 100, height: 100 });
  const inner = node('Inner', { kind: 'container', width: 100, height: 100, parentId: group.id });
  const a = node('A', { parentId: inner.id });
  const b = node('B', { parentId: inner.id });
  const out = layoutGeneralDiagram(doc([group, inner, a, b], [edge(a, b)]));
  for (const child of out.nodes.filter(node => node.parentId !== null)) {
    const parent = out.nodes.find(node => node.id === child.parentId)!;
    assert.ok(child.x >= parent.x + 20 && child.x + child.width <= parent.x + parent.width - 20);
    assert.ok(child.y >= parent.y + 60 && child.y + child.height <= parent.y + parent.height - 20);
  }
  assert.deepEqual(layoutGeneralDiagram(out), out);
  assert.deepEqual(validateDiagramDocument(out, new Set()), out);
});

test('self-links have a visible outside loop and long links route around intermediate columns', () => {
  const a = node('A'); const b = node('B'); const c = node('C');
  const out = layoutGeneralDiagram(doc([a, b, c], [edge(a, b), edge(b, c), edge(a, c), edge(a, a)]));
  assert.equal(out.edges[2]!.waypoints.length, 2);
  assert.equal(out.edges[3]!.waypoints.length, 3);
  assert.ok(out.edges[3]!.waypoints[0]!.x > out.nodes[0]!.x + a.width);
});

test('Tidy reads a messy page as a grid and redraws it aligned, evenly spaced and one size, keeping every shape', async () => {
  const { tidyDiagram } = await import('../src/services/diagramTidy.js');
  const panel = node('Platform', { kind: 'container', x: 0, y: 0, width: 520, height: 260, stroke: '#0f62fe' });
  const cards = [node('Ingest', { x: 24, y: 70, width: 150 }), node('Store', { x: 196, y: 78, width: 120 }), node('Serve', { x: 352, y: 64, width: 140 })]
    .map(c => ({ ...c, parentId: panel.id }));
  const user = node('Users', { x: 210, y: 330, width: 170, height: 70 });
  const outside = node('Untouched', { x: 900, y: 900 });
  const page = doc([panel, ...cards, user, outside], [edge(cards[0]!, cards[1]!), edge(cards[1]!, cards[2]!), edge(user, panel)]);

  const tidied = tidyDiagram(page, { look: 'architecture', nodeIds: [panel.id, user.id] });
  assertTidy(tidied);
  assert.deepEqual(tidied.nodes.map(n => [n.id, n.label]), page.nodes.map(n => [n.id, n.label]), 'every shape keeps its identity and text');
  assert.deepEqual(tidied.edges.map(e => e.id), page.edges.map(e => e.id), 'every connector is kept');
  const inside = tidied.nodes.filter(n => n.parentId === panel.id);
  assert.equal(new Set(inside.map(n => n.y)).size, 1, 'the cards share one row');
  assert.equal(new Set(inside.map(n => `${n.width.toString()}x${n.height.toString()}`)).size, 1, 'the cards are one size');
  const sorted = [...inside].sort((a, b) => a.x - b.x);
  assert.equal(sorted[1]!.x - right(sorted[0]!), sorted[2]!.x - right(sorted[1]!), 'the gaps are equal');
  assert.deepEqual([Math.min(...tidied.nodes.filter(n => n.id !== outside.id).map(n => n.x)), Math.min(...tidied.nodes.filter(n => n.id !== outside.id).map(n => n.y))], [0, 0], 'it stays where it was');
  assert.deepEqual(named(tidied, 'Untouched'), outside, 'shapes outside the selection do not move');

  assert.throws(() => tidyDiagram({ ...page, nodes: page.nodes.map(n => (n.id === user.id ? { ...n, locked: true } : n)) }), /"Users" is locked/);
});
