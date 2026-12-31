/**
 * Pages, layers and locks. Shapes carry pageId/layerId; absent means the first
 * page or layer, so single-page diagrams are unchanged. The editor works on a
 * page view (the current page's visible shapes) and merges edits back into the
 * full document. Mirrors knowledge-hub-backend/src/services/diagramPages.ts.
 */
import type { DiagramDocument, DiagramLayer, DiagramNode, DiagramPage } from './diagramTypes';

export const DEFAULT_PAGE_NAME = 'Page 1';
export const DEFAULT_LAYER_NAME = 'Layer 1';
export const MAX_PAGES = 50;
export const MAX_LAYERS = 20;
export const MAX_PAGE_NAME_CHARS = 80;
/** Stand-ins for the implicit first page and layer of a diagram that has no explicit lists. */
export const DEFAULT_PAGE_ID = '__page';
export const DEFAULT_LAYER_ID = '__layer';

/** Trims a page or layer name to the stored limit, dropping control characters. */
export function cleanName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_PAGE_NAME_CHARS).trim();
}

/** Pages to show in the tab strip: the explicit list, or a single default page. */
export function displayPages(doc: DiagramDocument): DiagramPage[] {
  return doc.pages !== undefined && doc.pages.length > 0 ? doc.pages : [{ id: DEFAULT_PAGE_ID, name: DEFAULT_PAGE_NAME }];
}

export function displayLayers(doc: DiagramDocument): DiagramLayer[] {
  return doc.layers !== undefined && doc.layers.length > 0 ? doc.layers : [{ id: DEFAULT_LAYER_ID, name: DEFAULT_LAYER_NAME, visible: true, locked: false }];
}

export function documentPages(doc: DiagramDocument): DiagramPage[] {
  return doc.pages ?? [];
}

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
export function isNodeLocked(doc: DiagramDocument, node: DiagramNode): boolean {
  return node.locked === true || layerOf(doc, node)?.locked === true;
}

/** Puts a shape back on the first (default) layer. */
export function withoutLayer(node: DiagramNode): DiagramNode {
  const plain = { ...node };
  delete plain.layerId;
  return plain;
}

/** The current page's visible shapes (hidden layers hide their shapes' contents too). */
export function pageView(full: DiagramDocument, pageId: string | null): DiagramDocument {
  const paged = pageId !== null && full.pages !== undefined && full.pages.length > 0;
  const hidden = new Set((full.layers ?? []).filter(l => !l.visible).map(l => l.id));
  if (!paged && hidden.size === 0) return full;
  const byId = new Map(full.nodes.map(n => [n.id, n] as const));
  const visible = (node: DiagramNode): boolean => {
    for (let cur: DiagramNode | undefined = node, depth = 0; cur !== undefined && depth < 1000; depth += 1) {
      if (hidden.has(layerOf(full, cur)?.id ?? '')) return false;
      cur = cur.parentId === null ? undefined : byId.get(cur.parentId);
    }
    return true;
  };
  const nodes = full.nodes.filter(n => (!paged || pageIdOf(full, n) === pageId) && visible(n));
  if (nodes.length === full.nodes.length) return full;
  const ids = new Set(nodes.map(n => n.id));
  const edges = full.edges.filter(e => ids.has(e.sourceId) && ids.has(e.targetId));
  const targets = new Set([...ids, ...edges.map(e => e.id)]);
  const footnotes = full.footnotes?.filter(f => targets.has(f.targetId));
  const view: DiagramDocument = { ...full, nodes, edges };
  if (footnotes !== undefined && footnotes.length > 0) view.footnotes = footnotes; else delete view.footnotes;
  return view;
}

/**
 * Merges an edited page view back into the full document. Shapes outside the
 * previous view (other pages, hidden layers) are kept; shapes in the view take
 * the current page, and new shapes join the active layer.
 */
export function mergePageView(full: DiagramDocument, prevView: DiagramDocument, next: DiagramDocument, pageId: string | null, activeLayerId: string | null): DiagramDocument {
  const known = new Set(full.nodes.map(n => n.id));
  const layerForNew = activeLayerId !== null && next.layers !== undefined && next.layers[0]?.id !== activeLayerId
    && next.layers.some(l => l.id === activeLayerId) ? activeLayerId : null;
  const paged = pageId !== null && next.pages !== undefined && next.pages.some(p => p.id === pageId);
  const place = (n: DiagramNode): DiagramNode => {
    const onPage = paged && n.pageId !== pageId ? { ...n, pageId: pageId! } : n;
    return layerForNew !== null && !known.has(n.id) && n.layerId === undefined ? { ...onPage, layerId: layerForNew } : onPage;
  };
  if (prevView === full) {
    if (!paged && layerForNew === null) return next;
    return { ...next, nodes: next.nodes.map(place) };
  }
  const nodeScope = new Set(prevView.nodes.map(n => n.id));
  const edgeScope = new Set(prevView.edges.map(e => e.id));
  const noteScope = new Set((prevView.footnotes ?? []).map(f => f.id));
  const footnotes = [...(full.footnotes ?? []).filter(f => !noteScope.has(f.id)), ...(next.footnotes ?? [])];
  const merged: DiagramDocument = {
    ...next,
    nodes: [...full.nodes.filter(n => !nodeScope.has(n.id)), ...next.nodes.map(place)],
    edges: [...full.edges.filter(e => !edgeScope.has(e.id)), ...next.edges],
    footnotes,
  };
  if (footnotes.length === 0) delete merged.footnotes;
  return merged;
}

/** Gives a document an explicit page list, assigning existing shapes to the first page. */
export function withPages(doc: DiagramDocument, newId: () => string): DiagramDocument {
  if (doc.pages !== undefined && doc.pages.length > 0) return doc;
  const page = { id: newId(), name: DEFAULT_PAGE_NAME };
  return { ...doc, pages: [page], nodes: doc.nodes.map(n => ({ ...n, pageId: page.id })) };
}

export function withLayers(doc: DiagramDocument, newId: () => string): DiagramDocument {
  if (doc.layers !== undefined && doc.layers.length > 0) return doc;
  return { ...doc, layers: [{ id: newId(), name: DEFAULT_LAYER_NAME, visible: true, locked: false }] };
}

/** Next free "Page N" / "Layer N" name. */
export function nextName(prefix: string, taken: ReadonlyArray<{ name: string }>): string {
  const names = new Set(taken.map(t => t.name.trim().toLowerCase()));
  for (let i = taken.length + 1; ; i += 1) if (!names.has(`${prefix} ${i}`.toLowerCase())) return `${prefix} ${i}`;
}

/** Removes a page and everything on it; shapes that relied on it being first move to the new first page. */
export function removePage(full: DiagramDocument, pageId: string): DiagramDocument {
  const pages = full.pages ?? [];
  if (pages.length <= 1) return full;
  const gone = new Set(full.nodes.filter(n => pageIdOf(full, n) === pageId).map(n => n.id));
  const edges = full.edges.filter(e => !gone.has(e.sourceId) && !gone.has(e.targetId));
  const targets = new Set([...full.nodes.filter(n => !gone.has(n.id)).map(n => n.id), ...edges.map(e => e.id)]);
  const rest = pages.filter(p => p.id !== pageId);
  const footnotes = full.footnotes?.filter(f => targets.has(f.targetId));
  const next: DiagramDocument = {
    ...full, pages: rest, edges,
    nodes: full.nodes.filter(n => !gone.has(n.id)).map(n => {
      const placed = n.pageId === undefined ? { ...n, pageId: rest[0]!.id } : n;
      if (placed.linkPageId !== pageId) return placed;
      const unlinked = { ...placed };
      delete unlinked.linkPageId;
      return unlinked;
    }),
  };
  if (footnotes !== undefined && footnotes.length > 0) next.footnotes = footnotes; else delete next.footnotes;
  return next;
}

/** Copies a page's shapes and connectors (with new ids) onto a new page placed after it. */
export function duplicatePage(full: DiagramDocument, pageId: string, newId: () => string): { doc: DiagramDocument; pageId: string } {
  const pages = full.pages ?? [];
  const source = pages.find(p => p.id === pageId);
  if (source === undefined) return { doc: full, pageId };
  const copy = { id: newId(), name: `${source.name.slice(0, MAX_PAGE_NAME_CHARS - 7)} (copy)` };
  const ids = new Map<string, string>();
  const nodes = full.nodes.filter(n => pageIdOf(full, n) === pageId);
  for (const n of nodes) ids.set(n.id, newId());
  const copiedNodes = nodes.map(n => ({ ...n, id: ids.get(n.id)!, pageId: copy.id, parentId: n.parentId === null ? null : ids.get(n.parentId) ?? null }));
  const copiedEdges = full.edges.filter(e => ids.has(e.sourceId) && ids.has(e.targetId))
    .map(e => ({ ...e, id: newId(), sourceId: ids.get(e.sourceId)!, targetId: ids.get(e.targetId)! }));
  const at = pages.findIndex(p => p.id === pageId);
  return {
    doc: { ...full, pages: [...pages.slice(0, at + 1), copy, ...pages.slice(at + 1)], nodes: [...full.nodes, ...copiedNodes], edges: [...full.edges, ...copiedEdges] },
    pageId: copy.id,
  };
}

/** Repairs page and layer references in a loaded document. */
export function normalizePagesAndLayers(doc: DiagramDocument): DiagramDocument {
  const pages = Array.isArray(doc.pages) && doc.pages.length > 0 ? doc.pages : undefined;
  const layers = Array.isArray(doc.layers) && doc.layers.length > 0 ? doc.layers : undefined;
  const pageIds = new Set(pages?.map(p => p.id));
  const layerIds = new Set(layers?.map(l => l.id));
  const nodes = doc.nodes.map(n => {
    if ((n.pageId === undefined || pageIds.has(n.pageId)) && (n.layerId === undefined || layerIds.has(n.layerId))) return n;
    const { pageId, layerId, ...rest } = n;
    return { ...rest, ...(pageId !== undefined && pageIds.has(pageId) ? { pageId } : {}), ...(layerId !== undefined && layerIds.has(layerId) ? { layerId } : {}) };
  });
  const linked = nodes.map(n => {
    if (n.linkPageId === undefined || pageIds.has(n.linkPageId)) return n;
    const rest = { ...n };
    delete rest.linkPageId;
    return rest;
  });
  // Children follow their parent's page; connectors must stay on one page.
  const byId = new Map(linked.map(n => [n.id, n] as const));
  const pageOf = (n: DiagramNode | undefined): string | undefined => n?.pageId ?? pages?.[0]?.id;
  const fixed = linked.map(n => (n.parentId !== null && pageOf(byId.get(n.parentId)) !== pageOf(n) ? { ...n, parentId: null } : n));
  const fixedById = new Map(fixed.map(n => [n.id, n] as const));
  const edges = doc.edges.filter(e => pageOf(fixedById.get(e.sourceId)) === pageOf(fixedById.get(e.targetId)));
  const out: DiagramDocument = { ...doc, nodes: fixed, edges };
  if (pages !== undefined) out.pages = pages; else delete out.pages;
  if (layers !== undefined) out.layers = layers; else delete out.layers;
  return out;
}
