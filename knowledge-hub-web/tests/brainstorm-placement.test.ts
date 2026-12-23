import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, branchFrames, branchMove, cardTree, connectionStyle, estimateSize, inverseOps, mindMapLayout, prepareBranchChanges, type GraphState } from '../src/features/canvas/canvasGraph';
import { branchAction, dropBranches, selectionRoots } from '../src/features/canvas/branchEditing';
import { snapMovingBounds } from '../src/features/diagram/diagramAlignment';
import type { MapOp } from '../src/services/api';

const canvasId = 'canvas';
const add = (id: string, parent?: string, position?: { x: number; y: number }): MapOp => ({
  op: 'add', id, label: id, ...(position ?? {}),
  ...(parent !== undefined && { connectTo: { nodeId: parent, edgeId: `${parent}-${id}` } }),
});
const graph = (ops: MapOp[]): GraphState => applyOps({ nodes: [], edges: [] }, ops, canvasId);
function positioned(state: GraphState, ops: MapOp[]): GraphState {
  const next = applyOps(state, prepareBranchChanges(state, ops), canvasId);
  const tree = cardTree(next.nodes, next.edges, 'root');
  const positions = mindMapLayout(next.nodes, next.edges, n => estimateSize(n, tree.depth.get(n.id)));
  return { nodes: next.nodes.map(n => ({ ...n, ...positions.get(n.id) })), edges: next.edges };
}

function assertSeparated(state: GraphState): void {
  const tree = cardTree(state.nodes, state.edges, 'root');
  for (const [i, a] of state.nodes.entries()) {
    const sa = estimateSize(a, tree.depth.get(a.id));
    assert.ok(Number.isFinite(a.x) && Number.isFinite(a.y));
    for (const b of state.nodes.slice(i + 1)) {
      const sb = estimateSize(b, tree.depth.get(b.id));
      assert.ok(Math.abs(a.x - b.x) >= (sa.w + sb.w) / 2 || Math.abs(a.y - b.y) >= (sa.h + sb.h) / 2,
        `${a.id} overlaps ${b.id}`);
    }
  }
}

test('batch additions balance both sides without moving the centre', () => {
  const before = graph([add('root', undefined, { x: 0, y: 0 })]);
  const after = positioned(before, [add('right', 'root'), add('left', 'root'), add('second-right', 'root')]);
  assertSeparated(after);
  assert.deepEqual(after.nodes[0], before.nodes[0]);
  assert.ok(after.nodes.find(n => n.id === 'right')!.x > 0);
  assert.ok(after.nodes.find(n => n.id === 'left')!.x < 0);
  assert.deepEqual(before.nodes.map(n => [n.x, n.y]), [[0, 0]]);
});

test('tidy centres measured sibling stacks on both sides and excludes collapsed descendants', () => {
  const state = graph([add('root', undefined, { x: 70, y: 20 }), add('a', 'root'), add('b', 'root'),
    add('first', 'a'), add('next', 'a'), add('last', 'a'), add('hidden', 'last'), { op: 'update', id: 'last', collapsed: true }]);
  const layout = mindMapLayout(state.nodes, state.edges, n => ({ w: 150, h: n.id === 'next' ? 120 : 50 }));
  assert.deepEqual(layout.get('root'), { x: 70, y: 20 });
  assert.equal(layout.has('hidden'), false);
  const a = layout.get('a')!;
  const b = layout.get('b')!;
  assert.equal(a.x - 70, 70 - b.x);
  assert.equal(a.y, b.y);
  const [first, next, last] = ['first', 'next', 'last'].map(id => layout.get(id)!);
  assert.ok(first!.x > a.x && first!.x === next!.x && next!.x === last!.x);
  assert.equal(next!.y - first!.y, last!.y - next!.y);
  assert.ok(next!.y - first!.y >= 85);
  assert.equal(next!.y, a.y);
});

test('a shortcut never changes ancestry; moving a branch preserves its subtree, cross-link and one-step undo', () => {
  const start = positioned(graph([add('root', undefined, { x: 0, y: 0 })]), [
    add('a', 'root'), add('b', 'root'), add('topic', 'a'), add('child', 'topic'),
    { op: 'link', id: 'shortcut', sourceId: 'root', targetId: 'child', type: 'supports', label: 'evidence' },
    { op: 'update', id: 'b', collapsed: true },
  ]);
  const before = cardTree(start.nodes, start.edges, 'root');
  assert.equal(before.parent.get('child'), 'topic');
  assert.equal(branchMove(start, 'topic', 'child'), null);
  assert.equal(branchMove(start, 'root', 'child'), null);
  const move = branchMove(start, 'topic', 'b')!;
  const ops = prepareBranchChanges(start, [move]);
  const moved = positioned(start, ops);
  const tree = cardTree(moved.nodes, moved.edges, 'root');
  assert.equal(tree.parent.get('topic'), 'b');
  assert.equal(tree.parent.get('child'), 'topic');
  assert.equal(moved.nodes.find(n => n.id === 'b')!.collapsed, false);
  assert.equal(tree.colour.get('child'), tree.colour.get('b'));
  assert.notEqual(tree.colour.get('child'), before.colour.get('child'));
  assert.deepEqual(moved.edges.find(e => e.id === 'shortcut'), start.edges.find(e => e.id === 'shortcut'));
  assert.ok(connectionStyle(moved.edges.find(e => e.targetId === 'b')!, tree).width >
    connectionStyle(moved.edges.find(e => e.id === 'topic-child')!, tree).width);
  assertSeparated(moved);
  assert.deepEqual(positioned(moved, inverseOps(start, ops, canvasId)), start);
});

test('previously placed topics rebalance with new siblings without changing the centre', () => {
  const before = graph([
    add('root', undefined, { x: 0, y: 0 }), add('left', 'root', { x: -300, y: 0 }),
    add('first', 'left', { x: -600, y: 0 }), add('obstacle', undefined, { x: -600, y: 80 }),
  ]);
  const after = positioned(before, [add('second', 'left')]);
  const first = after.nodes.find(n => n.id === 'first')!;
  const second = after.nodes.find(n => n.id === 'second')!;
  assert.equal(first.x, second.x);
  assert.equal(first.y, -second.y);
  assert.deepEqual(after.nodes[0], before.nodes[0]);
  assert.notEqual(after.nodes.find(n => n.id === 'obstacle')!.y, 80);
  assertSeparated(after);
});

test('nested boundaries and long summaries reserve space above the following sibling', () => {
  const state = positioned(graph([add('root')]), [add('a', 'root'), add('b', 'a'), add('c', 'a'), add('d', 'b'),
    ...['b', 'c', 'd'].map(id => ({ op: 'update' as const, id, branch: { boundary: true, summary: 'A long summary '.repeat(7) } }))]);
  const tree = cardTree(state.nodes, state.edges, 'root');
  const frames = branchFrames(state.nodes, tree, n => estimateSize(n, tree.depth.get(n.id)));
  const b = frames.find(f => f.id === 'b')!;
  const c = frames.find(f => f.id === 'c')!;
  const d = frames.find(f => f.id === 'd')!;
  assert.ok(b.y + b.h < c.y);
  assert.ok(d.y > b.y && d.y + d.h < b.textY);
});

test('multi-select moves subtrees only once; reorder and demotion undo as a single batch', () => {
  const state = graph([add('root'), add('a', 'root'), add('b', 'root'), add('c', 'root'), add('d', 'b')]);
  const tree = cardTree(state.nodes, state.edges, 'root');
  const roots = selectionRoots(tree, new Set(['b', 'd', 'c']));
  assert.deepEqual(roots, ['b', 'c']);
  assert.deepEqual(dropBranches(state, tree, roots, 'd', 'under'), []);
  for (const action of ['up', 'demote'] as const) {
    const ops = branchAction(state, tree, roots, action);
    const next = applyOps(state, ops, canvasId);
    const after = cardTree(next.nodes, next.edges, 'root');
    assert.deepEqual(after.children.get('b'), ['d']);
    if (action === 'up') assert.deepEqual(after.children.get('root'), ['b', 'c', 'a']);
    else assert.deepEqual(after.children.get('a'), ['b', 'c']);
    assert.deepEqual(applyOps(next, inverseOps(state, ops, canvasId), canvasId), state);
  }
});

test('duplicates retain collapsed content and linked references, not external cross-links', () => {
  const before = graph([add('root'), add('a', 'root'), add('b', 'root'),
    { op: 'add', id: 'source', refType: 'note', refId: 'note-1', connectTo: { nodeId: 'a', edgeId: 'a-source' } },
    { op: 'update', id: 'a', collapsed: true, branch: { marker: 'flag', priority: 1 } },
    { op: 'link', id: 'outside', sourceId: 'b', targetId: 'source' }]);
  const ops = branchAction(before, cardTree(before.nodes, before.edges, 'root'), ['a'], 'duplicate');
  const after = applyOps(before, ops, canvasId);
  assert.equal(after.nodes.filter(n => n.refId === 'note-1').length, 2);
  assert.equal(after.nodes.filter(n => n.branch?.marker === 'flag' && n.collapsed).length, 2);
  assert.equal(after.edges.filter(e => e.branchChildId === null).length, 1);
  assert.deepEqual(applyOps(after, inverseOps(before, ops, canvasId), canvasId), before);
});

test('card bounds use the diagram snapping algorithm at the current zoom', () => {
  const moving = { x: -95, y: -28, width: 190, height: 56 };
  const other = { x: 205, y: 100, width: 190, height: 56 };
  const result = snapMovingBounds(moving, [other], { x: 302, y: 37 }, { zoom: 1, gridSize: 10, shapeSnapping: true });
  assert.equal(result.delta.x, 300);
  assert.equal(result.delta.y, 38);
  assert.ok(result.guides.some(guide => guide.axis === 'x' && guide.value === 205));
  const free = snapMovingBounds(moving, [other], { x: 302, y: 37 }, { zoom: 1, gridSize: null, shapeSnapping: false });
  assert.deepEqual(free.delta, { x: 302, y: 37 });
});
