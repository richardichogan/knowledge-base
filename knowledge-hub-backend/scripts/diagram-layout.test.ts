import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { rankFlowNodes } from '../src/services/aiFlow.js';
import { layoutGeneralDiagram } from '../src/services/diagramLayout.js';
import { validateDiagramDocument } from '../src/services/diagramValidation.js';
import { emptyDiagram, type DiagramDocument, type DiagramEdge, type DiagramNode } from '../src/types/diagram.js';
import { buildDesignedDiagram, parseDiagramPlan, type DiagramPlan } from '../src/services/diagramDesigner.js';
import { diagramLook, styleExample } from '../src/services/diagramCandidates.js';

const shape = { originalId: null, description: '', parent: null, row: 0, column: 0, colour: 'grey', role: null, stepType: null, icon: null, callout: null, textSize: 'body', footnote: false } as const;

test('Daedalus validates its grid, sizes readable groups and retains original shape identity', () => {
  const original = node('Original', { description: 'Original description' });
  const plan: DiagramPlan = { title: 'Reviewed flow', description: '', look: 'process', modelledOn: [], legend: [], nodes: [
    { ...shape, key: 'group', kind: 'container', label: 'Process' },
    { ...shape, key: 'start', originalId: original.id, kind: 'process', label: 'Start', description: 'Read the request', parent: 'group', colour: 'blue' },
    { ...shape, key: 'finish', kind: 'process', label: 'Finish', parent: 'group', column: 1, colour: 'green' },
  ], edges: [{ from: 'start', to: 'finish', label: '', role: 'primary' }] };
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
