/**
 * services/diagramPages.ts
 * Pages and layers of a diagram document. Shapes carry pageId/layerId; absent
 * means the first page or layer, so single-page diagrams need no migration.
 * Mirrors knowledge-hub-web/src/features/diagram/diagramPages.ts.
 */
import { randomUUID } from 'node:crypto';
import type { DiagramDocument, DiagramLayer, DiagramNode, DiagramPage } from '../types/diagram.js';

export const DEFAULT_PAGE_NAME = 'Page 1';
export const DEFAULT_LAYER_NAME = 'Layer 1';

export function firstPageId(doc: DiagramDocument): string | null {
  return doc.pages?.[0]?.id ?? null;
}

export function pageIdOf(doc: DiagramDocument, node: DiagramNode): string | null {
  return node.pageId ?? firstPageId(doc);
}

export function layerOf(doc: DiagramDocument, node: DiagramNode): DiagramLayer | undefined {
  return doc.layers?.find(l => l.id === node.layerId) ?? doc.layers?.[0];
}

/** Locked itself, or on a locked layer. */
export function isLocked(doc: DiagramDocument, node: DiagramNode): boolean {
  return node.locked === true || layerOf(doc, node)?.locked === true;
}

const findNamed = <T extends { id: string; name: string }>(list: readonly T[], ref: string): T | undefined =>
  list.find(item => item.id === ref) ?? list.find(item => item.name.trim().toLowerCase() === ref.trim().toLowerCase());

export function findPage(doc: DiagramDocument, ref: string): DiagramPage | undefined {
  return findNamed(doc.pages ?? [], ref);
}

export function findLayer(doc: DiagramDocument, ref: string): DiagramLayer | undefined {
  return findNamed(doc.layers ?? [], ref);
}

/** Gives the document an explicit page list, assigning existing shapes to the first page. */
export function ensurePages(doc: DiagramDocument): DiagramDocument {
  if (doc.pages !== undefined) return doc;
  const page = { id: randomUUID(), name: DEFAULT_PAGE_NAME };
  return { ...doc, pages: [page], nodes: doc.nodes.map(n => ({ ...n, pageId: page.id })) };
}

export function ensureLayers(doc: DiagramDocument): DiagramDocument {
  if (doc.layers !== undefined) return doc;
  return { ...doc, layers: [{ id: randomUUID(), name: DEFAULT_LAYER_NAME, visible: true, locked: false }] };
}

/** The shapes on one page, with the connectors and footnotes that belong to them. */
export function pageDocument(doc: DiagramDocument, pageId: string | null): DiagramDocument {
  if (pageId === null || doc.pages === undefined) return doc;
  const nodes = doc.nodes.filter(n => pageIdOf(doc, n) === pageId);
  const ids = new Set(nodes.map(n => n.id));
  const edges = doc.edges.filter(e => ids.has(e.sourceId));
  const targets = new Set([...ids, ...edges.map(e => e.id)]);
  const footnotes = doc.footnotes?.filter(f => targets.has(f.targetId));
  return { ...doc, nodes, edges, ...(footnotes !== undefined ? { footnotes } : {}) };
}

/** One page as a standalone single-page document, without page or layer assignments. */
export function singlePage(doc: DiagramDocument, pageId: string): DiagramDocument {
  const page = pageDocument(doc, pageId);
  const rest = { ...page };
  delete rest.pages;
  delete rest.layers;
  return { ...rest, nodes: page.nodes.map(({ pageId: _p, layerId: _l, linkPageId: _k, ...node }) => node) };
}

/** Runs a whole-document operation on one page only and merges the result back. */
export function withPage(doc: DiagramDocument, pageId: string | null, change: (page: DiagramDocument) => DiagramDocument): DiagramDocument {
  if (pageId === null || doc.pages === undefined) return change(doc);
  const before = pageDocument(doc, pageId);
  const after = change(before);
  const nodeIds = new Set(before.nodes.map(n => n.id));
  const edgeIds = new Set(before.edges.map(e => e.id));
  const noteIds = new Set((before.footnotes ?? []).map(f => f.id));
  const footnotes = [...(doc.footnotes ?? []).filter(f => !noteIds.has(f.id)), ...(after.footnotes ?? [])];
  const merged: DiagramDocument = {
    ...doc, ...after,
    nodes: [...doc.nodes.filter(n => !nodeIds.has(n.id)), ...after.nodes.map(n => ({ ...n, pageId }))],
    edges: [...doc.edges.filter(e => !edgeIds.has(e.id)), ...after.edges],
    footnotes,
  };
  if (footnotes.length === 0) delete merged.footnotes;
  return merged;
}
