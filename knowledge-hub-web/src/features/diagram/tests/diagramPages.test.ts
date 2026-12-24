import assert from 'node:assert/strict';
import { test } from 'node:test';
import { duplicatePage, isNodeLocked, mergePageView, pageView, removePage } from '../diagramPages';
import { emptyDiagram, type DiagramDocument, type DiagramNode } from '../diagramTypes';

const node = (id: string, extra: Partial<DiagramNode> = {}): DiagramNode => ({
  id, x: 0, y: 0, width: 100, height: 50, kind: 'process', label: id, parentId: null,
  fill: '#fff', stroke: '#161616', textColor: '#161616', fontSize: 16, assetId: null, ...extra,
});

const twoPages = (): DiagramDocument => ({
  ...emptyDiagram(),
  pages: [{ id: 'p1', name: 'Overview' }, { id: 'p2', name: 'Detail' }],
  layers: [{ id: 'l1', name: 'Layer 1', visible: true, locked: false }, { id: 'l2', name: 'Notes', visible: false, locked: true }],
  nodes: [node('a'), node('b', { pageId: 'p2' }), node('c', { pageId: 'p2' }), node('hidden', { layerId: 'l2' })],
  edges: [{ id: 'e', sourceId: 'b', targetId: 'c', label: '' } as DiagramDocument['edges'][number]],
});

test('a page view shows only that page and its visible layers, and edits merge back without touching other pages', () => {
  const full = twoPages();
  const first = pageView(full, 'p1');
  assert.deepEqual(first.nodes.map(n => n.id), ['a']);
  const second = pageView(full, 'p2');
  assert.deepEqual(second.nodes.map(n => n.id), ['b', 'c']);
  assert.deepEqual(second.edges.map(e => e.id), ['e']);

  const edited = { ...second, nodes: [...second.nodes.map(n => (n.id === 'b' ? { ...n, label: 'B2' } : n)), node('new')] };
  const merged = mergePageView(full, second, edited, 'p2', 'l1');
  assert.deepEqual(merged.nodes.map(n => n.id).sort(), ['a', 'b', 'c', 'hidden', 'new']);
  assert.equal(merged.nodes.find(n => n.id === 'b')!.label, 'B2');
  assert.equal(merged.nodes.find(n => n.id === 'new')!.pageId, 'p2');
  assert.equal(merged.nodes.find(n => n.id === 'new')!.layerId, undefined, 'the first layer is the implicit default');
  assert.ok(merged.nodes.some(n => n.id === 'hidden'), 'a shape on a hidden layer survives an edit to its page');
  assert.ok(isNodeLocked(merged, merged.nodes.find(n => n.id === 'hidden')!));
});

test('duplicating a page copies its shapes and connectors with new ids; deleting it removes only that page', () => {
  let n = 0;
  const { doc, pageId } = duplicatePage(twoPages(), 'p2', () => `id${(n += 1).toString()}`);
  assert.deepEqual(doc.pages!.map(p => p.name), ['Overview', 'Detail', 'Detail (copy)']);
  const copy = pageView(doc, pageId);
  assert.equal(copy.nodes.length, 2);
  assert.equal(copy.edges.length, 1);
  assert.ok(copy.nodes.every(x => !['b', 'c'].includes(x.id)));
  const removed = removePage(doc, 'p2');
  assert.deepEqual(removed.nodes.map(x => x.id).sort(), ['a', 'hidden', ...copy.nodes.map(x => x.id)].sort());
  assert.deepEqual(removed.edges.map(e => e.id), copy.edges.map(e => e.id));
});
