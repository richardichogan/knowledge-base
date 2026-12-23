import type { MapOp } from '../../services/api';
import { branchMove, copyTopic, descendants, type CardTree, type GraphState } from './canvasGraph';

export type BranchAction = 'up' | 'down' | 'promote' | 'demote' | 'duplicate';
export type DropZone = 'before' | 'after' | 'under';

export function selectionRoots(tree: CardTree, selected: Set<string>): string[] {
  return [...selected].filter(id => {
    for (let p = tree.parent.get(id); p; p = tree.parent.get(p)) if (selected.has(p)) return false;
    return tree.depth.has(id);
  });
}

export function dropZone(fraction: number, centre: boolean): DropZone {
  return centre ? 'under' : fraction < 0.25 ? 'before' : fraction > 0.75 ? 'after' : 'under';
}

export function dropBranches(state: GraphState, tree: CardTree, roots: string[], target: string, zone: DropZone): MapOp[] {
  const parent = zone === 'under' ? target : tree.parent.get(target);
  if (!parent || !roots.length || roots.includes(target) ||
    roots.some(id => !tree.parent.has(id) || id === parent || descendants(tree, id).includes(parent))) return [];
  const moves: MapOp[] = [];
  for (const id of roots) {
    const move = branchMove(state, id, parent);
    if (move) moves.push(move);
  }
  const siblings = tree.children.get(parent) ?? [];
  const ordered = siblings.filter(id => !roots.includes(id));
  const index = zone === 'under' ? ordered.length : ordered.indexOf(target) + Number(zone === 'after');
  ordered.splice(index, 0, ...roots);
  if (ordered.some((id, i) => id !== siblings[i])) moves.push({ op: 'order', ids: ordered });
  return moves;
}

function duplicate(state: GraphState, tree: CardTree, roots: string[]): MapOp[] {
  const ids = new Map(roots.flatMap(id => [id, ...descendants(tree, id)]).map(id => [id, crypto.randomUUID()]));
  const ops: MapOp[] = [];
  const byId = new Map(state.nodes.map(n => [n.id, n]));
  for (const [id, copyId] of ids) ops.push(copyTopic(byId.get(id)!, copyId));
  for (const edge of state.edges) {
    const sourceId = ids.get(edge.sourceId);
    const targetId = ids.get(edge.targetId);
    const child = edge.branchChildId && ids.get(edge.branchChildId);
    if (!child && !(sourceId && targetId)) continue;
    ops.push({ op: 'link', id: crypto.randomUUID(), sourceId: sourceId ?? edge.sourceId, targetId: targetId ?? edge.targetId,
      type: edge.type, ...(edge.label && { label: edge.label }), ...(child && { branchChildId: child }) });
  }
  for (const parent of new Set(roots.map(id => tree.parent.get(id)!))) {
    const siblings = tree.children.get(parent) ?? [];
    ops.push({ op: 'order', ids: siblings.flatMap(id => ids.has(id) ? [id, ids.get(id)!] : [id]) });
  }
  return ops;
}

export function branchAction(state: GraphState, tree: CardTree, roots: string[], action: BranchAction): MapOp[] {
  const parent = tree.parent.get(roots[0] ?? '');
  if (!parent || roots.some(id => !tree.parent.has(id))) return [];
  if (action === 'duplicate') return duplicate(state, tree, roots);
  if (roots.some(id => tree.parent.get(id) !== parent)) return [];
  const siblings = tree.children.get(parent) ?? [];
  const moving = siblings.filter(id => roots.includes(id));
  if (action === 'promote') return dropBranches(state, tree, moving, parent, 'after');
  if (action === 'demote') {
    const previous = siblings[siblings.indexOf(moving[0]!) - 1];
    return previous ? dropBranches(state, tree, moving, previous, 'under') : [];
  }
  const order = [...siblings];
  if (action === 'down') order.reverse();
  for (let i = 1; i < order.length; i++) {
    const id = order[i]!;
    if (roots.includes(id) && !roots.includes(order[i - 1]!)) {
      order[i] = order[i - 1]!;
      order[i - 1] = id;
    }
  }
  if (action === 'down') order.reverse();
  return order.some((id, i) => id !== siblings[i]) ? [{ op: 'order', ids: order }] : [];
}
