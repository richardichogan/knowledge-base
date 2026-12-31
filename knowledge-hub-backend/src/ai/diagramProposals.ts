/**
 * ai/diagramProposals.ts — update_diagram edits Athena *proposes* to the
 * diagram open beside the chat. Nothing is saved here: the owner previews the
 * proposal as a card and applies it in the editor (undoable) or discards it.
 * A proposal stores update_diagram's arguments, so preview re-applies them to
 * the then-current document after checking the revision has not moved on.
 */
import { applyDiagramUpdate, resolveLibraryRefs } from './assetTools.js';
import { ConflictError, ValidationError } from '../types/errors.js';
import type { DiagramDocument, DiagramEdge, DiagramNode } from '../types/diagram.js';

export interface DiagramChangeProposal {
  diagramId: string;
  expectedRevision: number;
  summary: string[];
  changes: Array<Record<string, unknown>>;
}

const CHANGE_KEYS = [
  'title', 'diagramType', 'addLanes', 'addNodes', 'addEdges', 'updateNodes', 'updateEdges',
  'removeNodes', 'removeEdges', 'align', 'distribute', 'relayout', 'legend',
  'page', 'addPages', 'renamePages', 'removePages', 'addLayers', 'updateLayers', 'insertItems',
] as const;
const MAX_STEPS = 20;
const MAX_SUMMARY_LINES = 12;
const MAX_SHAPE_NAME_LENGTH = 60;
const MAX_TITLE_SUMMARY_LENGTH = 80;
const MAX_LISTED_SHAPES = 4;
const MAX_SHAPE_NAMES_BEFORE_OVERFLOW = 3;
const MAX_LISTED_CONNECTIONS = 4;
const MAX_LISTED_EDITED_CONNECTIONS = 3;

function changeStep(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(CHANGE_KEYS.filter(k => args[k] !== undefined).map(k => [k, args[k]]));
}

/** Applies stored (unresolved) steps; icons and library items are copied into the diagram afresh each time. */
async function applySteps(canvasId: string, current: DiagramDocument, steps: ReadonlyArray<Record<string, unknown>>): Promise<{ doc: DiagramDocument; problems: string[] }> {
  let doc = current;
  const problems: string[] = [];
  for (const step of steps) {
    const resolved = await resolveLibraryRefs(canvasId, step);
    problems.push(...resolved.problems);
    const applied = applyDiagramUpdate(doc, resolved.args);
    doc = applied.doc;
    problems.push(...applied.problems);
  }
  return { doc, problems };
}

async function validated(doc: DiagramDocument): Promise<DiagramDocument> {
  const { validateDiagramDocument } = await import('../services/diagramValidation.js');
  const assets = new Set(doc.nodes.flatMap(n => n.assetId !== null ? [n.assetId] : []));
  return validateDiagramDocument(doc, assets);
}

function lastTitle(steps: ReadonlyArray<Record<string, unknown>>): string | undefined {
  const titles = steps.map(s => s['title']).filter((t): t is string => typeof t === 'string' && t.trim() !== '');
  return titles.at(-1)?.trim();
}

const name = (n: DiagramNode): string => `"${(n.label.trim() || n.kind).slice(0, MAX_SHAPE_NAME_LENGTH)}"`;
const plural = (count: number, word: string): string => `${count.toString()} ${word}${count === 1 ? '' : 's'}`;
const list = (nodes: DiagramNode[]): string => nodes.length <= MAX_LISTED_SHAPES ? nodes.map(name).join(', ') : `${nodes.slice(0, MAX_SHAPE_NAMES_BEFORE_OVERFLOW).map(name).join(', ')} and ${(nodes.length - MAX_SHAPE_NAMES_BEFORE_OVERFLOW).toString()} more`;

/** Plain-language lines describing how one document differs from another. */
export function describeDiagramChanges(before: DiagramDocument, after: DiagramDocument): string[] {
  const was = new Map(before.nodes.map(n => [n.id, n]));
  const now = new Map(after.nodes.map(n => [n.id, n]));
  const lines: string[] = [];
  const added = after.nodes.filter(n => !was.has(n.id));
  const removed = before.nodes.filter(n => !now.has(n.id));
  if (added.length) lines.push(`Add ${plural(added.length, 'shape')}: ${list(added)}`);
  if (removed.length) lines.push(`Remove ${plural(removed.length, 'shape')}: ${list(removed)}`);
  const kept = after.nodes.flatMap(n => { const old = was.get(n.id); return old === undefined ? [] : [{ old, n }]; });
  for (const { old, n } of kept) if (old.label !== n.label) lines.push(`Rename ${name(old)} to ${name(n)}`);
  const changed = (test: (o: DiagramNode, n: DiagramNode) => boolean): DiagramNode[] => kept.filter(k => test(k.old, k.n)).map(k => k.n);
  const moved = changed((o, n) => o.x !== n.x || o.y !== n.y);
  const resized = changed((o, n) => o.width !== n.width || o.height !== n.height);
  const regrouped = changed((o, n) => o.parentId !== n.parentId);
  const restyled = changed((o, n) => o.fill !== n.fill || o.stroke !== n.stroke || o.strokeStyle !== n.strokeStyle || o.fontSize !== n.fontSize);
  const described = changed((o, n) => o.description !== n.description || JSON.stringify(o.flow) !== JSON.stringify(n.flow) || JSON.stringify(o.lane) !== JSON.stringify(n.lane));
  if (moved.length) lines.push(`Move ${plural(moved.length, 'shape')}: ${list(moved)}`);
  if (resized.length) lines.push(`Resize ${plural(resized.length, 'shape')}: ${list(resized)}`);
  if (regrouped.length) lines.push(`Change the group of ${list(regrouped)}`);
  if (restyled.length) lines.push(`Restyle ${list(restyled)}`);
  if (described.length) lines.push(`Update details of ${list(described)}`);
  const pageName = (doc: DiagramDocument, id: string | undefined): string => doc.pages?.find(p => p.id === (id ?? doc.pages?.[0]?.id))?.name ?? 'the first page';
  const repaged = changed((o, n) => (o.pageId ?? before.pages?.[0]?.id) !== (n.pageId ?? after.pages?.[0]?.id));
  const relayered = changed((o, n) => o.layerId !== n.layerId);
  const locked = changed((o, n) => o.locked !== true && n.locked === true);
  const unlocked = changed((o, n) => o.locked === true && n.locked !== true);
  if (repaged.length) lines.push(`Move ${list(repaged)} to ${pageName(after, repaged[0]!.pageId)}`);
  if (relayered.length) lines.push(`Move ${list(relayered)} to another layer`);
  const relinked = changed((o, n) => o.linkPageId !== n.linkPageId);
  if (relinked.length) lines.push(`Change the page link of ${list(relinked)}`);
  if (locked.length) lines.push(`Lock ${list(locked)}`);
  if (unlocked.length) lines.push(`Unlock ${list(unlocked)}`);
  const pagesWas = new Map((before.pages ?? []).map(p => [p.id, p.name]));
  const pagesNow = new Map((after.pages ?? []).map(p => [p.id, p.name]));
  const newPages = [...pagesNow].filter(([id]) => !pagesWas.has(id)).map(([, n]) => `"${n}"`);
  const gonePages = [...pagesWas].filter(([id]) => !pagesNow.has(id)).map(([, n]) => `"${n}"`);
  const renamedPages = [...pagesNow].filter(([id, n]) => pagesWas.has(id) && pagesWas.get(id) !== n).map(([id, n]) => `"${pagesWas.get(id) ?? ''}" to "${n}"`);
  if (newPages.length) lines.push(`Add page${newPages.length === 1 ? '' : 's'} ${newPages.join(', ')}`);
  if (gonePages.length) lines.push(`Remove page${gonePages.length === 1 ? '' : 's'} ${gonePages.join(', ')} and everything on ${gonePages.length === 1 ? 'it' : 'them'}`);
  if (renamedPages.length) lines.push(`Rename page ${renamedPages.join(', ')}`);
  if (JSON.stringify(before.layers) !== JSON.stringify(after.layers)) lines.push('Update the layers');

  const edgeWas = new Map(before.edges.map(e => [e.id, e]));
  const edgeNow = new Set(after.edges.map(e => e.id));
  const ends = (e: DiagramEdge, nodes: Map<string, DiagramNode>): string => {
    const a = nodes.get(e.sourceId); const b = nodes.get(e.targetId);
    return `${a ? name(a) : 'shape'} → ${b ? name(b) : 'shape'}`;
  };
  const newEdges = after.edges.filter(e => !edgeWas.has(e.id));
  const goneEdges = before.edges.filter(e => !edgeNow.has(e.id) && now.has(e.sourceId) && now.has(e.targetId));
  if (newEdges.length) lines.push(`Connect ${newEdges.slice(0, MAX_LISTED_CONNECTIONS).map(e => ends(e, now)).join(', ')}${newEdges.length > MAX_LISTED_CONNECTIONS ? ` and ${(newEdges.length - MAX_LISTED_CONNECTIONS).toString()} more` : ''}`);
  if (goneEdges.length) lines.push(`Remove connector${goneEdges.length === 1 ? '' : 's'} ${goneEdges.slice(0, MAX_LISTED_CONNECTIONS).map(e => ends(e, was)).join(', ')}`);
  const edited = after.edges.filter(e => {
    const o = edgeWas.get(e.id);
    return o !== undefined && (o.label !== e.label || o.dashed !== e.dashed || o.arrows !== e.arrows || o.route !== e.route || JSON.stringify(o.flow) !== JSON.stringify(e.flow));
  });
  if (edited.length) lines.push(`Change ${plural(edited.length, 'connector')}: ${edited.slice(0, MAX_LISTED_EDITED_CONNECTIONS).map(e => ends(e, now)).join(', ')}`);
  if (JSON.stringify(before.legend) !== JSON.stringify(after.legend)) lines.push('Update the legend');
  if (before.diagramType !== after.diagramType) lines.push(`Switch to a ${after.diagramType === 'ai-flow' ? 'AI flow' : 'general'} diagram`);
  return lines.length > MAX_SUMMARY_LINES ? [...lines.slice(0, MAX_SUMMARY_LINES - 1), `and ${(lines.length - MAX_SUMMARY_LINES + 1).toString()} more changes`] : lines;
}

/**
 * Builds (or extends) the proposal for the open diagram. Further update_diagram
 * calls in the same turn stack onto the pending proposal so they apply together.
 */
export async function proposeDiagramChanges(
  args: Record<string, unknown>,
  pending: DiagramChangeProposal | undefined,
): Promise<{ error: string; problems?: string[] } | { proposal: DiagramChangeProposal }> {
  const id = typeof args['diagramId'] === 'string' ? args['diagramId'].trim() : '';
  if (id === '') return { error: 'diagramId is required.' };
  const { getCanvasType, getDiagram } = await import('../services/diagramService.js');
  if (await getCanvasType(id) !== 'diagram') return { error: 'Diagram not found.' };
  const current = await getDiagram(id);
  const step = changeStep(args);
  if (Object.keys(step).length === 0) return { error: 'No diagram changes were given.' };
  const earlier = pending !== undefined && pending.expectedRevision === current.revision ? pending.changes : [];
  const steps = [...earlier, step].slice(-MAX_STEPS);
  const { doc, problems } = await applySteps(id, current.document, steps);
  if (problems.length) return { error: 'Nothing was proposed. Resolve these shape/connector references and retry the complete edit.', problems };
  try { await validated(doc); }
  catch (err) { if (err instanceof ValidationError) return { error: `That change would make an invalid diagram: ${err.message}` }; throw err; }
  const title = lastTitle(steps);
  const summary = [...(title !== undefined ? [`Rename the diagram to "${title.slice(0, MAX_TITLE_SUMMARY_LENGTH)}"`] : []), ...describeDiagramChanges(current.document, doc)];
  if (summary.length === 0) return { error: 'Those changes would not alter the diagram.' };
  return { proposal: { diagramId: id, expectedRevision: current.revision, summary, changes: steps } };
}

/** Re-applies a proposal to the stored diagram for the editor to commit. */
export async function previewDiagramChanges(id: string, body: unknown): Promise<{ revision: number; document: DiagramDocument; title?: string }> {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const revision = b['revision'];
  const changes = b['changes'];
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) throw new ValidationError('revision must be a whole number', { revision: 'invalid' });
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > MAX_STEPS || !changes.every(c => typeof c === 'object' && c !== null && !Array.isArray(c))) {
    throw new ValidationError(`changes must be a list of 1-${MAX_STEPS.toString()} change sets`, { changes: 'invalid' });
  }
  const { getDiagram, requireCanvasType } = await import('../services/diagramService.js');
  await requireCanvasType(id, 'diagram');
  const current = await getDiagram(id);
  if (current.revision !== revision) {
    throw new ConflictError('The diagram changed after Athena proposed this. Ask her again.', 'DIAGRAM_REVISION_CONFLICT', { revision: String(current.revision) });
  }
  const steps = (changes as Array<Record<string, unknown>>).map(changeStep);
  const { doc, problems } = await applySteps(id, current.document, steps);
  if (problems.length) throw new ValidationError(`The proposal no longer fits the diagram: ${problems[0]!}`, { changes: 'stale' });
  const title = lastTitle(steps);
  return { revision: current.revision, document: await validated(doc), ...(title !== undefined ? { title } : {}) };
}
