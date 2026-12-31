/**
 * features/canvas/CanvasEditor.tsx — a canvas in Think: a network of cards
 * (Think notes, documents, meetings, chats and your own ideas) joined by typed
 * connections.
 *
 *   Drag a branch to move it or drop it onto a new parent · drag from the dot on a card's edge
 *   (or Alt+drag) onto another card to connect them · click a connection to
 *   set its type/label · Tab adds a child · Enter adds a sibling ·
 *   F2 / double-click renames an idea · double-click a content card to preview
 *   it · Delete removes · ⌘Z undoes.
 *
 * New cards are placed automatically near what they connect to; changes show
 * instantly and are saved in order behind the scenes. The side panel has
 * Athena (who reads everything on the canvas), Preview, Suggestions and Details.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { InlineLoading } from '@carbon/react';
import { ZoomIn, ZoomOut, FitToScreen, Undo, Redo, Copy, Close, Add, TrashCan, ChartNetwork, Pin, Rocket, Subtract, Download, InProgress, Grid, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, CenterToFit, ChevronDown, ChevronRight } from '@carbon/icons-react';
import { UseCaseLauncher } from '../useCases/UseCaseLauncher';
import { api } from '../../services/api';
import { chatHref, requestChatLink } from '../../chat/chatLinks';
import { confirmDialog } from '../../services/appDialogs';
import type { BrainstormSettings, CanvasFullApi, CanvasNodeApi, MapOp, MapSuggestionApi } from '../../services/api';
import { fetchNotes } from '../../notes/noteStorage';
import type { NoteListItem } from '../../notes/types';
import { SideTabsPanel } from '../../components/SideTabsPanel';
import { CANVAS_SIDE_WIDTH, IconBtn, Segmented, SnapControls } from '../diagram/DiagramControls';
import { snapMovingBounds, type AlignmentGuide, type SpacingIndicator } from '../diagram/diagramAlignment';
import { isCanvasPanGesture } from '../diagram/canvasPan';
import { DrawingGuides } from '../diagram/DrawingGuides';
import { download, exportFileName } from '../diagram/diagramExport';
import { diagramMural } from '../diagram/diagramMural';
import { MURAL_QUERY, loadMuralStatus } from '../../components/MuralIntegration';
import { MuralExportDestination } from '../../components/MuralExportDestination';
import { SettingsLink } from '../../navigation/SettingsLink';
import { canvasExportBlob, canvasDiagramDocument } from './canvasExport';
import '../diagram/diagram.scss';
import { ThinkAthenaPanel } from '../../notes/ThinkAthenaPanel';
import type { AthenaPageContext } from '../../context/AthenaContext';
import {
  applyOps, inverseOps, prepareBranchChanges, mindMapLayout, cardTree, hiddenCards, descendants, branchPath, estimateSize, connectedIds, canvasMarkdown,
  branchFrames, branchBadge, branchWidth, connectionStyle, BRANCH_COLOURS,
  LINK_TYPES, linkStyle, DEFAULT_LINK_TYPE, type GraphState, type Point, type Size,
} from './canvasGraph';
import { branchAction, dropBranches, dropZone, selectionRoots, type BranchAction, type DropZone } from './branchEditing';
import { readCanvasItem, readPlainText } from './canvasClipboard';
import { CanvasPreviewTab, CanvasSuggestionsTab, CanvasDetailsTab } from './CanvasSidePanel';
import { KIND_LABEL, SUGGESTION_DRAG_TYPE, cardIcon, cardKindLabel, ideaCardType, hasFootnote } from './mapVisuals';
import { setActiveCanvas } from './activeCanvas';
import { ideaTitleChange } from './canvasTitle';
import { canvasCardStyle, canvasCardTier, hasBranchLine, showsKind } from './canvasStyle';

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 1.2;
const FIT_PADDING = 100;
const NOTES_GAP = 48;
const NOTES_MIN_WIDTH = 320;
const DRAG_THRESHOLD_PX = 5;
const WHEEL_ZOOM_SENSITIVITY = 0.006;
const UNDO_LIMIT = 100;
const MAX_PASTE_LINES = 30;
const ARROW_SIZE = 8;
const PRESET_TYPES = Object.keys(LINK_TYPES);
const MARKER_COLOURS = [...new Set([...BRANCH_COLOURS, ...Object.values(LINK_TYPES).map((s) => s.sheet), linkStyle('custom').sheet])];

interface Props {
  canvasId: string;
  /** Open a Think note (switches Think to the note). */
  onOpenNote: (noteId: string) => void;
  /** A note's content changed server-side (a summary was added to it). */
  onNoteChanged: (noteId: string) => void;
  /** The canvas was deleted. */
  onDeleted: () => void;
  /** Side-panel tab to show when the canvas opens (e.g. Suggestions for a new canvas). */
  openTab?: string | undefined;
}

export const CanvasEditor: React.FC<Props> = (props) => {
  const { data, isLoading, isError } = useQuery<CanvasFullApi>({
    queryKey: ['canvas', props.canvasId],
    queryFn: async () => {
      const r = await api.getCanvas(props.canvasId);
      if (!r.success) throw new Error(r.error.message);
      return r.data;
    },
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  if (isLoading) return <div className="mm-editor mm-editor--status"><InlineLoading description="Loading canvas…" /></div>;
  if (isError || data === undefined) return <div className="mm-editor mm-editor--status">Couldn’t load this canvas.</div>;
  return <CanvasSurface key={props.canvasId} {...props} initial={data} serverMap={data} />;
};

type Drag =
  | { kind: 'pan'; startX: number; startY: number; viewX: number; viewY: number }
  | { kind: 'card'; id: string; startX: number; startY: number; from: Point; moved: boolean; at: Point; group: Set<string>; roots: string[]; overId: string | null; zone: DropZone }
  | { kind: 'link'; id: string; at: Point; overId: string | null };

function markerId(colour: string): string {
  return `cv-arrow-${colour.replace('#', '')}`;
}

const CanvasSurface: React.FC<Props & { initial: CanvasFullApi; serverMap: CanvasFullApi }> = ({
  canvasId, initial, serverMap, onOpenNote, onNoteChanged, onDeleted, openTab,
}) => {
  const queryClient = useQueryClient();
  const [savedMap, setMapState] = useState<CanvasFullApi>(initial);
  const mapRef = useRef(savedMap);
  const setMap = useCallback((m: CanvasFullApi): void => { mapRef.current = m; setMapState(m); }, []);

  const [selection, setSelection] = useState<string[]>(initial.nodes.slice(0, 1).map(n => n.id));
  const setSelectedId = (id: string | null): void => { setSelection(id ? [id] : []); };
  const [mode, setMode] = useState<'map' | 'outline'>('map');
  const outline = mode === 'outline';
  const [focus, setFocus] = useState<string | null>(null);
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [guides, setGuides] = useState<AlignmentGuide[]>([]);
  const [spacing, setSpacing] = useState<SpacingIndicator[]>([]);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [rowDrop, setRowDrop] = useState<{ id: string; zone: DropZone } | null>(null);
  const rowDrag = useRef<string[]>([]);
  const [sizes, setSizes] = useState<Map<string, Size>>(new Map());
  const [athenaBusy, setAthenaBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<'png' | 'svg' | 'mural'>('png');
  const [exportBg, setExportBg] = useState<'white' | 'transparent'>('white');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [muralBoardUrl, setMuralBoardUrl] = useState<string | null>(null);
  const [muralResult, setMuralResult] = useState('');
  const muralQuery = useQuery({ queryKey: MURAL_QUERY, queryFn: loadMuralStatus, enabled: exportOpen, staleTime: 0 });
  const [tabRequest, setTabRequest] = useState<{ id: string; seq: number } | undefined>(openTab !== undefined ? { id: openTab, seq: 1 } : undefined);

  const containerRef = useRef<HTMLDivElement>(null);
  const spaceRef = useRef(false);
  const pointerOverCanvas = useRef(false);
  const cardEls = useRef(new Map<string, HTMLDivElement>());
  const undoStack = useRef<MapOp[][]>([]);
  const redoStack = useRef<MapOp[][]>([]);
  const newIdeaId = useRef<string | null>(null);
  /** Set while the card being named is dragged, so the drag doesn't end naming. */
  const draggingEdited = useRef(false);
  const pending = useRef(0);
  const needsReload = useRef(false);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const fitted = useRef(false);
  const userMovedView = useRef(false);

  const syncHistory = useCallback((): void => {
    setHistory({ canUndo: undoStack.current.length > 0, canRedo: redoStack.current.length > 0 });
  }, []);
  const requestTab = (id: string): void => { setTabRequest((t) => ({ id, seq: (t?.seq ?? 0) + 1 })); };
  const rootId = savedMap.nodes[0]?.id;
  const tree = useMemo(() => (rootId !== undefined ? cardTree(savedMap.nodes, savedMap.edges, rootId) : null), [savedMap.nodes, savedMap.edges, rootId]);
  const sizeOf = useCallback((n: CanvasNodeApi): Size => {
    const estimate = estimateSize(n, tree?.depth.get(n.id) ?? 1);
    const measured = sizes.get(n.id);
    return measured !== undefined && measured.w === estimate.w ? measured : estimate;
  }, [sizes, tree]);
  const map = useMemo(() => {
    const positions = mindMapLayout(savedMap.nodes, savedMap.edges, sizeOf);
    return { ...savedMap, nodes: savedMap.nodes.map(n => ({ ...n, ...positions.get(n.id) })) };
  }, [savedMap, sizeOf]);

  // ── Saving ─────────────────────────────────────────────────────────────────

  const acceptSavedMap = useCallback((next: CanvasFullApi): void => {
    setMap(next);
    queryClient.setQueryData(['canvas', canvasId], next);
    void queryClient.invalidateQueries({ queryKey: ['canvases'] });
  }, [canvasId, queryClient, setMap]);

  const reloadFromServer = useCallback(async (): Promise<void> => {
    try {
      const r = await api.getCanvas(canvasId);
      if (!r.success) throw new Error(r.error.message);
      acceptSavedMap(r.data);
      needsReload.current = false;
    } catch (err) {
      setError(`Couldn’t reload the saved canvas (${err instanceof Error ? err.message : 'error'}). Reopen it before editing.`);
    }
  }, [canvasId, acceptSavedMap]);

  // All editor writes share a queue. Never apply a dependent edit after its prerequisite failed.
  const enqueue = useCallback((write: () => Promise<CanvasFullApi>): Promise<void> => {
    pending.current++;
    const saved = chain.current.then(async () => {
      if (needsReload.current) throw new Error('An earlier edit was not saved');
      const next = await write();
      pending.current--;
      if (pending.current === 0) acceptSavedMap(next);
    });
    chain.current = saved.catch(async (err: unknown) => {
      pending.current--;
      if (!needsReload.current) setError(`Couldn’t save that change (${err instanceof Error ? err.message : 'error'}). Later queued edits were not applied.`);
      needsReload.current = true;
      undoStack.current = [];
      redoStack.current = [];
      syncHistory();
      if (pending.current === 0) await reloadFromServer();
    });
    return saved;
  }, [acceptSavedMap, reloadFromServer, syncHistory]);

  /** Applies changes on screen now and saves them in order. */
  const save = useCallback((rawOps: MapOp[], opts: { undoable?: boolean; history?: 'undo' | 'redo'; revision?: string } = {}): Promise<void> => {
    if (rawOps.length === 0) return Promise.resolve();
    const before = mapRef.current;
    const ops = opts.history ? rawOps : prepareBranchChanges(before, rawOps);
    if (ops.length > 200) {
      const message = 'This edit exceeds 200 changes. Select fewer branches and try again.';
      setError(message);
      if (opts.revision) return Promise.reject(new Error(message));
      return Promise.resolve();
    }
    const state: GraphState = { nodes: before.nodes, edges: before.edges };
    if (opts.history !== undefined) {
      // Undoing makes the change redoable; redoing makes it undoable again.
      const stack = opts.history === 'undo' ? redoStack : undoStack;
      stack.current.push(inverseOps(state, ops, canvasId));
      if (stack.current.length > UNDO_LIMIT) stack.current.shift();
      syncHistory();
    } else if (opts.undoable !== false) {
      undoStack.current.push(inverseOps(state, ops, canvasId));
      if (undoStack.current.length > UNDO_LIMIT) undoStack.current.shift();
      redoStack.current = [];
      syncHistory();
    }
    setMap({ ...before, ...applyOps(state, ops, canvasId) });
    return enqueue(async () => {
      const r = await api.applyCanvasOps(canvasId, ops, opts.revision);
      if (!r.success) throw new Error(r.error.message);
      return r.data;
    });
  }, [canvasId, enqueue, setMap, syncHistory]);
  const commit = useCallback((...args: Parameters<typeof save>): void => { void save(...args); }, [save]);

  function changeMetadata(patch: { title?: string; brainstormSettings?: BrainstormSettings }): void {
    setMap({ ...mapRef.current, ...patch });
    void enqueue(async () => {
      const r = await api.updateCanvas(canvasId, patch);
      if (!r.success) throw new Error(r.error.message);
      return { ...mapRef.current, ...r.data };
    });
  }

  const changeSettings = (patch: Partial<BrainstormSettings>): void => {
    changeMetadata({ brainstormSettings: { ...mapRef.current.brainstormSettings, ...patch } });
  };

  // Changes made elsewhere (e.g. Athena applied without the editor) arrive via the query.
  useEffect(() => {
    if (!editingId && pending.current === 0 && serverMap.updatedAt !== mapRef.current.updatedAt) setMap(serverMap);
  }, [serverMap, setMap, editingId]);

  useEffect(() => {
    setActiveCanvas({ canvasId, commit: async (ops, revision) => {
      await chain.current;
      if (editingId || needsReload.current || pending.current > 0) throw new Error('Finish saving the current changes before applying this proposal.');
      if (mapRef.current.updatedAt !== revision) throw new Error('The map changed after this proposal. Ask Athena to refresh it.');
      await save(ops, { revision });
    } });
    return () => { setActiveCanvas(null); };
  }, [canvasId, editingId, save]);

  const undo = useCallback((): void => {
    const inv = undoStack.current.pop();
    if (inv !== undefined) commit(inv, { history: 'undo' });
  }, [commit]);
  const redo = useCallback((): void => {
    const again = redoStack.current.pop();
    if (again !== undefined) commit(again, { history: 'redo' });
  }, [commit]);

  // ── Layout ─────────────────────────────────────────────────────────────────

  const byId = useMemo(() => new Map(map.nodes.map((n) => [n.id, n])), [map.nodes]);
  const collapsed = useMemo(() => (tree !== null ? hiddenCards(map.nodes, tree) : new Set<string>()), [map.nodes, tree]);
  const focusId = focus && byId.has(focus) && !collapsed.has(focus) ? focus : null;
  const visibleIds = useMemo(() => {
    const start = focusId ?? rootId;
    return start && tree ? [start, ...descendants(tree, start)].filter(id => !collapsed.has(id)) : [];
  }, [tree, focusId, rootId, collapsed]);
  const hidden = useMemo(() => {
    const visible = new Set(visibleIds);
    return new Set(map.nodes.filter(n => !visible.has(n.id)).map(n => n.id));
  }, [visibleIds, map.nodes]);
  const selectedIds = useMemo(() => new Set(selection.filter(id => byId.has(id) && !hidden.has(id))), [selection, byId, hidden]);
  const selectedId = [...selectedIds].at(-1) ?? null;
  const roots = tree ? selectionRoots(tree, selectedIds) : [];
  const frames = useMemo(() => branchFrames(map.nodes.filter(n => !hidden.has(n.id)), tree, sizeOf), [map.nodes, hidden, tree, sizeOf]);
  const path: string[] = [];
  for (let id: string | undefined = focusId ?? undefined; id; id = tree?.parent.get(id)) path.unshift(id);
  /** Footnote numbers, in card order. */
  const footnoteNumbers = useMemo(() => {
    const numbers = new Map<string, number>();
    for (const n of map.nodes) if (hasFootnote(n)) numbers.set(n.id, numbers.size + 1);
    return numbers;
  }, [map.nodes]);
  const posOf = useCallback((n: CanvasNodeApi): Point => {
    if (drag?.kind === 'card' && drag.group.has(n.id) && drag.moved) {
      return { x: n.x + drag.at.x - drag.from.x, y: n.y + drag.at.y - drag.from.y };
    }
    return { x: n.x, y: n.y };
  }, [drag]);

  // Measure cards so connections meet their edges exactly.
  useLayoutEffect(() => {
    let changed = false;
    const next = new Map(sizes);
    for (const [id, el] of cardEls.current) {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const prev = sizes.get(id);
      if (w > 0 && (prev === undefined || Math.abs(prev.w - w) > 0.5 || Math.abs(prev.h - h) > 0.5)) { next.set(id, { w, h }); changed = true; }
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Layout measurements must update connection geometry before paint.
    if (changed) setSizes(next);
  });

  const fit = useCallback((): void => {
    const el = containerRef.current;
    if (el === null || !visibleIds.length || outline) return;
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    for (const n of map.nodes) {
      if (hidden.has(n.id)) continue;
      const s = sizeOf(n);
      minX = Math.min(minX, n.x - s.w / 2); maxX = Math.max(maxX, n.x + s.w / 2);
      minY = Math.min(minY, n.y - s.h / 2); maxY = Math.max(maxY, n.y + s.h / 2);
    }
    for (const f of frames) {
      minX = Math.min(minX, f.x); maxX = Math.max(maxX, f.x + f.w);
      minY = Math.min(minY, f.y); maxY = Math.max(maxY, f.y + f.h);
    }
    const zoom = Math.max(MIN_ZOOM, Math.min(1, (el.clientWidth - FIT_PADDING) / (maxX - minX), (el.clientHeight - FIT_PADDING) / (maxY - minY)));
    setView({ zoom, x: el.clientWidth / 2 - ((minX + maxX) / 2) * zoom, y: el.clientHeight / 2 - ((minY + maxY) / 2) * zoom });
  }, [map.nodes, sizeOf, hidden, visibleIds, frames, outline]);

  const fitRef = useRef(fit);
  fitRef.current = fit;
  useLayoutEffect(() => {
    userMovedView.current = false;
    fitRef.current();
  }, [focusId, outline]);
  useEffect(() => {
    if (fitted.current || sizes.size === 0) return;
    fitted.current = true;
    fit();
    if (!containerRef.current?.contains(document.activeElement)) containerRef.current?.focus();
  }, [fit, sizes]);
  useEffect(() => {
    const el = containerRef.current;
    if (el === null) return undefined;
    const ro = new ResizeObserver(() => { if (!userMovedView.current && fitted.current) fitRef.current(); });
    ro.observe(el);
    return () => { ro.disconnect(); };
  }, []);

  /** Pans just enough to bring a card into view. */
  const reveal = useCallback((id: string): void => {
    const el = containerRef.current;
    const n = byId.get(id);
    if (el === null || n === undefined) return;
    if (outline) { el.querySelector(`[data-row-id="${id}"]`)?.scrollIntoView({ block: 'nearest' }); return; }
    const s = sizeOf(n);
    const margin = 40;
    const left = view.x + (n.x - s.w / 2) * view.zoom;
    const right = view.x + (n.x + s.w / 2) * view.zoom;
    const top = view.y + (n.y - s.h / 2) * view.zoom;
    const bottom = view.y + (n.y + s.h / 2) * view.zoom;
    const dx = left < margin ? margin - left : right > el.clientWidth - margin ? el.clientWidth - margin - right : 0;
    const dy = top < margin ? margin - top : bottom > el.clientHeight - margin ? el.clientHeight - margin - bottom : 0;
    if (dx !== 0 || dy !== 0) setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  }, [sizeOf, view, byId, outline]);
  const pendingReveal = useRef<string | null>(null);
  useEffect(() => { pendingReveal.current = selectedId; }, [selectedId, outline]);
  useEffect(() => {
    const id = pendingReveal.current;
    if (id === null || (!outline && !sizes.has(id))) return;
    pendingReveal.current = null;
    reveal(id);
  }, [sizes, selectedId, map.nodes, outline, reveal]);

  // A blank canvas starts by naming its first idea.
  useEffect(() => {
    const first = initial.nodes[0];
    if (initial.nodes.length === 1 && first !== undefined && first.refType === null && first.label === 'New idea') startEditing(first.id, '');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Card actions ───────────────────────────────────────────────────────────

  function startEditing(id: string, initialText?: string): void {
    const n = mapRef.current.nodes.find((x) => x.id === id);
    if (n === undefined) return;
    setSelectedId(id);
    setEditingId(id);
    setDraftLabel(initialText ?? n.label ?? '');
  }

  const finishing = useRef(false);
  function finishEditing(save: boolean): void {
    const id = editingId;
    if (id === null || finishing.current) return;
    const n = mapRef.current.nodes.find((x) => x.id === id);
    setEditingId(null);
    finishing.current = true;
    containerRef.current?.focus();
    finishing.current = false;
    if (n === undefined) return;
    const label = draftLabel.trim();
    const isNew = newIdeaId.current === id;
    newIdeaId.current = null;
    // Naming the first idea of an untitled canvas names the canvas too.
    if (save && label !== '' && mapRef.current.title === 'Untitled canvas' && mapRef.current.nodes[0]?.id === id) renameCanvas(label);
    if (ideaTitleChange(n.label, draftLabel, save) !== undefined) {
      // For a new idea, fold the title into the "add" so one ⌘Z removes it.
      commit([{ op: 'update', id, label }], { undoable: !isNew });
    }
  }

  /** A new idea card, connected to `from` (if any), ready to name. */
  function addIdea(from: string | null, after?: string): void {
    const id = crypto.randomUUID();
    setSelectedLinkId(null);
    const ops: MapOp[] = [{ op: 'add', id, label: '', ...(from !== null && { connectTo: { nodeId: from, edgeId: crypto.randomUUID(), type: DEFAULT_LINK_TYPE } }) }];
    const siblings = from && tree?.children.get(from);
    if (after && siblings && siblings.includes(after) && after !== siblings.at(-1)) {
      ops.push({ op: 'order', ids: siblings.flatMap(child => child === after ? [child, id] : [child]) });
    }
    commit(ops);
    newIdeaId.current = id;
    startEditing(id, '');
  }

  function addSibling(id: string): void {
    if (id === focusId) changeFocus(tree?.parent.get(id) ?? null);
    addIdea(tree?.parent.get(id) ?? rootId ?? null, id);
  }

  function removeCard(id: string): void {
    const next = tree?.parent.get(id) ?? connectedIds(mapRef.current.edges, id)[0] ?? null;
    commit([{ op: 'delete', id }]);
    setSelectedId(next);
  }

  function addContent(s: MapSuggestionApi, connectTo: string | null): void {
    const id = crypto.randomUUID();
    commit([{
      op: 'add', id, label: s.title, refType: s.refType, refId: s.refId, tags: [KIND_LABEL[s.kind]],
      ...(s.url !== null && { url: s.url }),
      ...(connectTo !== null && { connectTo: { nodeId: connectTo, edgeId: crypto.randomUUID(), type: DEFAULT_LINK_TYPE } }),
    }]);
    setSelectedId(id);
  }

  function connect(sourceId: string, targetId: string): void {
    if (sourceId === targetId) return;
    const existing = mapRef.current.edges.find((e) => (e.sourceId === sourceId && e.targetId === targetId) || (e.sourceId === targetId && e.targetId === sourceId));
    if (existing !== undefined) { setSelectedLinkId(existing.id); return; }
    const id = crypto.randomUUID();
    commit([{ op: 'link', id, sourceId, targetId, type: DEFAULT_LINK_TYPE }]);
    setSelectedLinkId(id);
  }

  function changeFocus(id: string | null): void {
    setFocus(id === rootId ? null : id);
    setSelectedId(id ?? focusId ?? rootId ?? null);
    setSelectedLinkId(null);
    containerRef.current?.focus();
  }

  function selectTopic(id: string, toggle: boolean): void {
    setSelectedLinkId(null);
    if (!toggle || id === rootId) setSelectedId(id);
    else setSelection(selectedIds.has(id) ? [...selectedIds].filter(k => k !== id) : [...selectedIds].filter(k => k !== rootId).concat(id));
  }

  function runBranchAction(action: BranchAction): void {
    if (!tree) return;
    const ops = branchAction(mapRef.current, tree, roots, action);
    if (!ops.length) return;
    if (focusId && roots.includes(focusId) && action !== 'duplicate') changeFocus(tree.parent.get(focusId) ?? null);
    commit(ops);
    if (action === 'duplicate' && ops[0]?.op === 'add' && ops.length <= 200) {
      if (roots.includes(focusId ?? '')) changeFocus(tree.parent.get(focusId!) ?? null);
      setSelectedId(ops[0].id);
    } else pendingReveal.current = selectedId;
    containerRef.current?.focus();
  }

  function toggleCollapse(id: string): void {
    const n = byId.get(id);
    if (n === undefined) return;
    if (!n.collapsed && tree !== null && selectedId !== null && descendants(tree, id).includes(selectedId)) setSelectedId(id);
    commit([{ op: 'update', id, collapsed: !n.collapsed }]);
  }

  // ── Keyboard ───────────────────────────────────────────────────────────────

  /** The nearest card in an arrow key's direction. */
  function nearestInDirection(key: string): string | null {
    const cur = selectedId !== null ? byId.get(selectedId) : undefined;
    if (cur === undefined) return visibleIds[0] ?? null;
    if (outline) {
      if (key === 'ArrowLeft') return cur.id === focusId ? null : tree?.parent.get(cur.id) ?? null;
      if (key === 'ArrowRight') return cur.collapsed ? null : tree?.children.get(cur.id)?.[0] ?? null;
      return visibleIds[visibleIds.indexOf(cur.id) + (key === 'ArrowDown' ? 1 : -1)] ?? null;
    }
    const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[key] as [number, number] | undefined;
    if (dir === undefined) return null;
    let best: string | null = null;
    let bestScore = Infinity;
    for (const n of map.nodes) {
      if (n.id === cur.id || hidden.has(n.id)) continue;
      const dx = n.x - cur.x;
      const dy = n.y - cur.y;
      const along = dx * dir[0] + dy * dir[1];
      if (along <= 0) continue;
      const across = Math.abs(dx * dir[1] - dy * dir[0]);
      const score = along + across * 2;
      if (score < bestScore) { bestScore = score; best = n.id; }
    }
    return best;
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (editingId !== null || e.target !== containerRef.current) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === ' ' && !mod && !e.altKey) {
      e.preventDefault();
      spaceRef.current = true;
      setSpaceDown(true);
      return;
    }
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (e.key === 'Escape') {
      if (focusId && !selectedLinkId && selectedIds.size <= 1) changeFocus(null);
      else { setSelectedId(null); setSelectedLinkId(null); }
      return;
    }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); runBranchAction('duplicate'); return; }
    if (e.altKey && e.key.startsWith('Arrow')) {
      e.preventDefault();
      runBranchAction(e.key === 'ArrowUp' ? 'up' : e.key === 'ArrowDown' ? 'down' : e.key === 'ArrowLeft' ? 'promote' : 'demote');
      return;
    }
    if (selectedLinkId !== null && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      commit([{ op: 'unlink', id: selectedLinkId }]);
      setSelectedLinkId(null);
      return;
    }
    if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); addIdea(selectedId ?? focusId ?? rootId ?? null); return; }
    const id = selectedId;
    if (id === null) {
      if (e.key.startsWith('Arrow')) { e.preventDefault(); setSelectedId(visibleIds[0] ?? null); }
      return;
    }
    if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) addSibling(id); return; }
    if (e.key === 'F2') { e.preventDefault(); if (byId.get(id)?.refType === null) startEditing(id); else requestTab('preview'); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (selectedIds.size === 1) removeCard(id); return; }
    if (e.key.startsWith('Arrow')) { e.preventDefault(); const next = nearestInDirection(e.key); if (next !== null) setSelectedId(next); return; }
    if (e.key.length === 1 && !mod && !e.altKey && byId.get(id)?.refType === null) { e.preventDefault(); startEditing(id, e.key); }
  }

  useEffect(() => {
    const reset = (): void => { spaceRef.current = false; setSpaceDown(false); };
    const keyDown = (event: KeyboardEvent): void => {
      if (event.code !== 'Space' || event.ctrlKey || event.metaKey || event.altKey || !pointerOverCanvas.current
        || !(event.target instanceof Element) || !containerRef.current?.contains(event.target)
        || event.target.closest('input, textarea, select, button, a, [contenteditable=""], [contenteditable="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      spaceRef.current = true;
      setSpaceDown(true);
    };
    const keyUp = (event: KeyboardEvent): void => { if (event.code === 'Space' || event.key === ' ') reset(); };
    window.addEventListener('keydown', keyDown, true);
    window.addEventListener('keyup', keyUp, true);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('keydown', keyDown, true);
      window.removeEventListener('keyup', keyUp, true);
      window.removeEventListener('blur', reset);
    };
  }, []);

  // Paste: a hub item ("copy to canvas") becomes a card; text lines become idea cards — connected to the selection.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      if (editingId !== null || document.activeElement !== containerRef.current) return;
      const item = readCanvasItem(e);
      e.preventDefault();
      if (item !== null) {
        const refType = (['discover_item', 'spark', 'note', 'content_item', 'ai_session'] as const).find((t) => t === item.refType);
        addContent({ kind: refType === 'note' ? 'note' : 'document', refType: refType ?? 'content_item', refId: item.id, title: item.label, excerpt: '', date: null, url: item.url ?? null, via: 'search' }, selectedId);
        return;
      }
      const lines = readPlainText(e).split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter((l) => l !== '');
      if (lines.length > MAX_PASTE_LINES) { setError(`Paste up to ${MAX_PASTE_LINES} topics at a time. Nothing was added.`); return; }
      const parent = selectedId ?? focusId;
      commit(lines.map((label) => ({
        op: 'add' as const, id: crypto.randomUUID(), label,
        ...(parent !== null && { connectTo: { nodeId: parent, edgeId: crypto.randomUUID(), type: DEFAULT_LINK_TYPE } }),
      })));
    };
    window.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('paste', onPaste); };
  });

  // ── Pointer: pan, move cards, draw connections ─────────────────────────────

  function toWorld(clientX: number, clientY: number): Point {
    const rect = containerRef.current?.getBoundingClientRect();
    return { x: (clientX - (rect?.left ?? 0) - view.x) / view.zoom, y: (clientY - (rect?.top ?? 0) - view.y) / view.zoom };
  }

  function cardAt(clientX: number, clientY: number): string | null {
    const el = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-card-id]');
    return el?.dataset['cardId'] ?? null;
  }

  function onDoubleClick(e: React.MouseEvent<HTMLDivElement>): void {
    if (outline) return;
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (target?.closest('.mm-no-drag, [data-handle]')) return;
    const id = cardAt(e.clientX, e.clientY);
    if (id === null) return;
    const node = mapRef.current.nodes.find(card => card.id === id);
    if (!node) return;
    setSelectedId(id);
    if (node.refType === null) startEditing(id);
    else requestTab('preview');
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>): void {
    if (outline) return;
    const target = e.target as HTMLElement;
    if (isCanvasPanGesture(e.button, spaceRef.current)) {
      if (target.closest('input, textarea, select, button, a, [contenteditable=""], [contenteditable="true"]')) return;
      e.preventDefault();
      containerRef.current?.focus();
      containerRef.current?.setPointerCapture(e.pointerId);
      userMovedView.current = true;
      setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, viewX: view.x, viewY: view.y });
      return;
    }
    if (e.button !== 0) return;
    if (target.closest('.mm-no-drag') !== null) return;
    const cardEl = target.closest<HTMLElement>('[data-card-id]');
    const grabbingEdited = cardEl !== null && cardEl.dataset['cardId'] === editingId;
    if (grabbingEdited) { draggingEdited.current = true; e.preventDefault(); } else containerRef.current?.focus();
    containerRef.current?.setPointerCapture(e.pointerId);
    if (cardEl === null) {
      setSelectedLinkId(null);
      setSelectedId(null);
      return;
    }
    const id = cardEl.dataset['cardId'] ?? '';
    if (e.ctrlKey || e.metaKey) { selectTopic(id, true); return; }
    const moving = selectedIds.has(id) ? roots : [id];
    if (!selectedIds.has(id)) setSelectedId(id);
    setSelectedLinkId(null);
    const at = toWorld(e.clientX, e.clientY);
    if (e.altKey || target.closest('[data-handle]') !== null) { setDrag({ kind: 'link', id, at, overId: null }); return; }
    const n = byId.get(id);
    if (n !== undefined) setDrag({ kind: 'card', id, startX: e.clientX, startY: e.clientY, from: { x: n.x, y: n.y }, moved: false,
      at: { x: n.x, y: n.y }, roots: moving, group: new Set(moving.flatMap(k => [k, ...(tree ? descendants(tree, k) : [])])), overId: null, zone: 'under' });
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>): void {
    if (drag === null) return;
    if (drag.kind === 'pan') {
      setView((v) => ({ ...v, x: drag.viewX + e.clientX - drag.startX, y: drag.viewY + e.clientY - drag.startY }));
      return;
    }
    if (drag.kind === 'link') {
      const over = cardAt(e.clientX, e.clientY);
      setDrag({ ...drag, at: toWorld(e.clientX, e.clientY), overId: over !== drag.id ? over : null });
      return;
    }
    const moved = drag.moved || Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > DRAG_THRESHOLD_PX;
    if (!moved) return;
    const node = byId.get(drag.id);
    if (node === undefined) return;
    const size = sizeOf(node);
    const raw = { x: (e.clientX - drag.startX) / view.zoom, y: (e.clientY - drag.startY) / view.zoom };
    const settings = mapRef.current.brainstormSettings;
    const result = snapMovingBounds(
      { x: drag.from.x - size.w / 2, y: drag.from.y - size.h / 2, width: size.w, height: size.h },
      map.nodes.filter(n => !drag.group.has(n.id) && !hidden.has(n.id)).map(n => {
        const s = sizeOf(n);
        return { x: n.x - s.w / 2, y: n.y - s.h / 2, width: s.w, height: s.h };
      }),
      raw, { zoom: view.zoom, gridSize: settings.snapToGrid && !e.altKey ? settings.gridSize : null, shapeSnapping: settings.snapToShapes && !e.altKey },
    );
    const over = document.elementsFromPoint(e.clientX, e.clientY)
      .map(el => el.getAttribute('data-card-id')).find(id => id !== null && !drag.group.has(id));
    const overId = over && drag.id !== rootId ? over : null;
    const rect = overId ? cardEls.current.get(overId)?.getBoundingClientRect() : undefined;
    const zone = rect ? dropZone((e.clientY - rect.top) / rect.height, overId === rootId || overId === focusId) : 'under';
    setGuides(e.altKey || overId ? [] : result.guides);
    setSpacing(e.altKey || overId ? [] : result.indicators);
    setDrag({ ...drag, moved, overId, zone, at: { x: drag.from.x + result.delta.x, y: drag.from.y + result.delta.y } });
  }

  function onPointerUp(e: React.PointerEvent<HTMLDivElement>): void {
    if (containerRef.current?.hasPointerCapture(e.pointerId)) containerRef.current.releasePointerCapture(e.pointerId);
    const d = drag;
    setDrag(null);
    setGuides([]);
    setSpacing([]);
    if (d === null || d.kind === 'pan') return;
    if (d.kind === 'link') { if (d.overId !== null) connect(d.id, d.overId); return; }
    const edited = draggingEdited.current && d.id === editingId;
    draggingEdited.current = false;
    if (d.moved && d.overId !== null && tree) {
      commit(dropBranches(mapRef.current, tree, d.roots, d.overId, d.zone));
      pendingReveal.current = d.id;
    } else if (d.moved && d.id === rootId) {
      commit([{ op: 'position', id: d.id, x: Math.round(d.at.x), y: Math.round(d.at.y) }]);
    } else if (d.moved && tree) {
      const parent = tree.parent.get(d.id);
      const siblings = (parent ? tree.children.get(parent) ?? [] : []).flatMap(id => {
        const n = byId.get(id);
        return n && !d.group.has(id) && Math.abs(n.x - d.at.x) < sizeOf(n).w / 2 ? [n] : [];
      });
      const nearest = siblings.sort((a, b) => Math.abs(a.y - d.at.y) - Math.abs(b.y - d.at.y))[0];
      if (nearest) commit(dropBranches(mapRef.current, tree, d.roots, nearest.id, d.at.y < nearest.y ? 'before' : 'after'));
    }
    if (edited) cardEls.current.get(d.id)?.querySelector('textarea')?.focus();
    else if (!d.moved) { selectTopic(d.id, false); requestTab('properties'); }
  }

  function onWheel(e: React.WheelEvent<HTMLDivElement>): void {
    if (outline) return;
    userMovedView.current = true;
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect === undefined) return;
    if (e.ctrlKey || e.metaKey) {
      const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, view.zoom * Math.exp(-e.deltaY * WHEEL_ZOOM_SENSITIVITY)));
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      setView((v) => ({ zoom, x: mx - ((mx - v.x) / v.zoom) * zoom, y: my - ((my - v.y) / v.zoom) * zoom }));
    } else {
      setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    }
  }

  // Native non-passive listener so ⌘/pinch-zoom doesn't zoom the page.
  useEffect(() => {
    const el = containerRef.current;
    if (el === null) return undefined;
    const block = (e: WheelEvent): void => { if (e.ctrlKey || e.metaKey) e.preventDefault(); };
    el.addEventListener('wheel', block, { passive: false });
    return () => { el.removeEventListener('wheel', block); };
  }, []);

  function zoomBy(factor: number): void {
    userMovedView.current = true;
    const el = containerRef.current;
    if (el === null) return;
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, view.zoom * factor));
    const cx = el.clientWidth / 2;
    const cy = el.clientHeight / 2;
    setView((v) => ({ zoom, x: cx - ((cx - v.x) / v.zoom) * zoom, y: cy - ((cy - v.y) / v.zoom) * zoom }));
  }

  // ── Canvas-level actions ───────────────────────────────────────────────────

  function renameCanvas(title: string): void {
    const t = title.trim();
    if (t === '' || t === mapRef.current.title) return;
    changeMetadata({ title: t });
  }

  function changePin(noteId: string, pin: boolean): void {
    void enqueue(async () => {
      const r = await (pin ? api.linkCanvasNote(canvasId, noteId) : api.unlinkCanvasNote(canvasId, noteId));
      if (!r.success) throw new Error(r.error.message);
      return r.data;
    });
  }

  async function toNote(nodeId: string, noteId?: string): Promise<void> {
    await chain.current; // every change saved first
    const r = await api.canvasBranchToNote(canvasId, nodeId, noteId);
    if (!r.success) { setError(r.error.message); return; }
    onNoteChanged(r.data.noteId);
    void queryClient.invalidateQueries({ queryKey: ['notes-list'] });
    if (r.data.created) await reloadFromServer();
  }

  async function deleteCanvas(): Promise<void> {
    if (!await confirmDialog(`Move the canvas “${map.title}” to the recycle bin? Its cards, connections and linked notes will remain available for restoration.`, {
      title: 'Move canvas to recycle bin', confirmLabel: 'Move to recycle bin', tone: 'danger',
    })) return;
    await api.deleteCanvas(canvasId);
    void queryClient.invalidateQueries({ queryKey: ['canvases'] });
    onDeleted();
  }

  function openCard(node: CanvasNodeApi): void {
    if (node.refType === 'note' && node.refId !== null) { onOpenNote(node.refId); return; }
    if (node.refType === 'ai_session' && node.refId !== null) {
      requestChatLink(chatHref({ session: node.refId }));
      return;
    }
    if (node.url !== null && /^https?:\/\//.test(node.url)) { window.open(node.url, '_blank', 'noopener'); return; }
    if (node.refType === 'content_item') window.open('/library', '_blank', 'noopener');
    else if (node.refType === 'discover_item') window.open('/discover', '_blank', 'noopener');
  }

  async function copyMarkdown(): Promise<void> {
    await navigator.clipboard.writeText(canvasMarkdown(map.title, map.nodes, map.edges));
    setCopied(true);
    window.setTimeout(() => { setCopied(false); }, 1500);
  }

  async function runExport(destination?: string): Promise<void> {
    if (exporting) return;
    setExportError('');
    setMuralResult('');
    setExporting(true);
    try {
      if (exportFormat === 'mural') {
        const payload = await diagramMural(canvasDiagramDocument(map, sizeOf), new Map(), {
          boardUrl: destination ?? muralBoardUrl ?? muralQuery.data?.boardUrl ?? '', title: mapRef.current.title.slice(0, 300), footnotes: false, legend: false,
        });
        const response = await api.exportMuralDiagram(payload);
        if (!response.success) throw new Error(response.error.message);
        setMuralResult(response.data.boardUrl);
      } else {
        const blob = await canvasExportBlob(map, sizeOf, exportFormat, exportBg);
        download(blob, exportFileName(mapRef.current.title, exportFormat));
        setExportOpen(false);
      }
    } catch (err) {
      setExportError(`Export failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setExporting(false);
    }
  }

  // ── Athena context ─────────────────────────────────────────────────────────

  const selected = selectedId !== null ? byId.get(selectedId) : undefined;
  const onCanvas = useMemo(() => new Set(map.nodes.flatMap((n) => (n.refId !== null ? [n.refId] : []))), [map.nodes]);
  const pinnedNoteIds = useMemo(() => new Set(map.linkedNotes.map((n) => n.id)), [map.linkedNotes]);
  const athenaContext = useMemo<AthenaPageContext>(() => ({
    type: 'canvas',
    title: map.title,
    id: `map:${canvasId}`,
    detail: JSON.stringify({ mode, focusId, topics: map.nodes.length, connections: map.edges.length, editingId, revision: map.updatedAt }),
    ...(selectedId !== null && { selectedId }),
    selectedIds: { nodes: [...selectedIds], edges: selectedLinkId ? [selectedLinkId] : [] },
    saveState: editingId ? 'editing' : pending.current ? 'saving' : error ? 'error' : 'saved',
    ...(map.project !== null && { projectId: map.project }),
  }), [canvasId, map, mode, focusId, editingId, selectedId, selectedIds, selectedLinkId, error]);

  // ── Render ─────────────────────────────────────────────────────────────────

  const links = map.edges.flatMap((e) => {
    if (hidden.has(e.sourceId) || hidden.has(e.targetId)) return [];
    const a = byId.get(e.sourceId);
    const b = byId.get(e.targetId);
    if (a === undefined || b === undefined) return [];
    const style = connectionStyle(e, tree);
    const { d, mid } = branchPath(posOf(a), sizeOf(a), posOf(b), sizeOf(b), style.directed ? ARROW_SIZE : 0,
      e.branchChildId !== null && hasBranchLine(a, a.id === rootId), e.branchChildId !== null && hasBranchLine(b, b.id === rootId));
    return [{ edge: e, d, mid, style }];
  });
  const selectedLink = links.find((l) => l.edge.id === selectedLinkId);
  const draftFrom = drag?.kind === 'link' ? byId.get(drag.id) : undefined;
  // Subsample grid points before they merge at low zoom; snapping stays exact.
  const gridStep = map.brainstormSettings.gridSize * view.zoom;
  const visibleGridStep = gridStep * 2 ** Math.max(0, Math.ceil(Math.log2(12 / gridStep)));
  const parent = tree?.parent.get(roots[0] ?? '');
  const siblings = parent ? tree?.children.get(parent) ?? [] : [];
  const sameParent = !!parent && roots.every(id => tree?.parent.get(id) === parent);
  const canMoveUp = sameParent && siblings.some((id, i) => roots.includes(id) && i > 0 && !roots.includes(siblings[i - 1]!));
  const canMoveDown = sameParent && siblings.some((id, i) => roots.includes(id) && i < siblings.length - 1 && !roots.includes(siblings[i + 1]!));
  const editor = (n: CanvasNodeApi): React.ReactElement => (
    <textarea
      className="cv-card__input mm-no-drag"
      autoFocus aria-label="Topic title" rows={1} maxLength={500} value={draftLabel} placeholder="New idea"
      onFocus={ev => { const v = ev.currentTarget.value; ev.currentTarget.setSelectionRange(v.length, v.length); }}
      onChange={ev => { setDraftLabel(ev.target.value); }}
      onBlur={() => { if (!draggingEdited.current) finishEditing(true); }}
      onKeyDown={ev => {
        ev.stopPropagation();
        if (ev.nativeEvent.isComposing) return;
        if (ev.key === 'Escape') { ev.preventDefault(); finishEditing(false); return; }
        if ((ev.key === 'Enter' || ev.key === 'Tab') && !ev.shiftKey) {
          ev.preventDefault();
          const named = draftLabel.trim() !== '';
          finishEditing(true);
          if (named && ev.key === 'Tab') addIdea(n.id);
          else if (named) addSibling(n.id);
        }
      }}
    />
  );

  return (
    <div className="mm-editor">
      <div className="mm-main">
        <CanvasHeader map={map} onDelete={() => { void deleteCanvas(); }} onRename={renameCanvas}
          onPin={(id) => { changePin(id, true); }} onUnpin={(id) => { changePin(id, false); }} onOpenNote={onOpenNote}
          tools={(
            <div className="dg-header__actions kh-command-row" role="toolbar" aria-label="Brainstorm tools">
              <Segmented<'map' | 'outline'> compact label="Brainstorm view" value={mode} options={[{ value: 'map', label: 'Map' }, { value: 'outline', label: 'Outline' }]}
                onChange={value => { setMode(value); setSelectedLinkId(null); containerRef.current?.focus(); }} />
              <div className="dg-header__group kh-command-row">
                <IconBtn label="Undo (⌘Z)" disabled={!history.canUndo} onClick={undo}><Undo size={16} /></IconBtn>
                <IconBtn label="Redo (⇧⌘Z)" disabled={!history.canRedo} onClick={redo}><Redo size={16} /></IconBtn>
              </div>
              <div className="dg-header__group kh-command-row">
                <IconBtn label="Add child topic (Tab)" onClick={() => { addIdea(selectedId ?? focusId ?? rootId ?? null); }}><Add size={16} /></IconBtn>
              </div>
              {!outline && <><div className="dg-header__group kh-command-row">
                <IconBtn label={map.brainstormSettings.grid ? 'Hide grid' : 'Show grid'} pressed={map.brainstormSettings.grid}
                  onClick={() => { changeSettings({ grid: !mapRef.current.brainstormSettings.grid }); }}><Grid size={16} /></IconBtn>
                <SnapControls grid={map.brainstormSettings.snapToGrid} shapes={map.brainstormSettings.snapToShapes} gridSize={map.brainstormSettings.gridSize}
                  onGridSize={gridSize => { if (gridSize === 5 || gridSize === 10 || gridSize === 20 || gridSize === 40) changeSettings({ gridSize }); }}
                  onToggle={kind => { changeSettings(kind === 'grid' ? { snapToGrid: !mapRef.current.brainstormSettings.snapToGrid } : { snapToShapes: !mapRef.current.brainstormSettings.snapToShapes }); }}
                  hint="Grid visibility is separate. Hold Alt during a card drag to bypass snapping and guides. Alt+drag starts a connection." />
              </div>
              <div className="dg-header__group kh-command-row">
                <IconBtn label="Zoom out" onClick={() => { zoomBy(1 / ZOOM_STEP); }}><ZoomOut size={16} /></IconBtn>
                <span className="mm-zoom-readout" aria-live="polite">{Math.round(view.zoom * 100)}%</span>
                <IconBtn label="Zoom in" onClick={() => { zoomBy(ZOOM_STEP); }}><ZoomIn size={16} /></IconBtn>
                <IconBtn label={focusId ? 'Fit focused branch' : 'Fit the whole brainstorm'} onClick={() => { userMovedView.current = false; fit(); }}><FitToScreen size={16} /></IconBtn>
              </div></>}
              <div className="dg-header__group kh-command-row">
                {!outline && <IconBtn label="Tidy and centre the full map" onClick={() => { changeFocus(null); userMovedView.current = false; fit(); }}><ChartNetwork size={16} /></IconBtn>}
                <IconBtn label={copied ? 'Copied as Markdown' : 'Copy as Markdown'} pressed={copied} onClick={() => { void copyMarkdown(); }}><Copy size={16} /></IconBtn>
              </div>
            </div>
          )}
          exportControl={(
            <div className="dg-anchor">
              <button type="button" className={`dg-text-btn${exportOpen ? ' dg-text-btn--active' : ''}`} aria-expanded={exportOpen} aria-haspopup="dialog"
                onClick={() => { setExportOpen((v) => !v); setExportError(''); setMuralResult(''); }}>
                <Download size={16} /> Export
              </button>
              {exportOpen && createPortal(
                <div className="dg-popover dg-popover--end dg-export" role="dialog" aria-label="Export brainstorm"
                  onKeyDown={(e) => { if (e.key === 'Escape') setExportOpen(false); }}>
                  <div className="dg-export__header">
                    <h2 className="dg-export__title">Export brainstorm</h2>
                    <IconBtn label="Close export" onClick={() => { setExportOpen(false); }}><Close size={16} /></IconBtn>
                  </div>
                  <div className="dg-export__body">
                    <section className="dg-popover__section">
                      <h3 className="dg-popover__heading">Format</h3>
                      <Segmented label="Export format" value={exportFormat} onChange={(v) => { setExportFormat(v); setExportError(''); setMuralResult(''); }}
                        options={[{ value: 'png', label: 'PNG' }, { value: 'svg', label: 'SVG' }, { value: 'mural', label: 'Mural' }]} />
                      {exportFormat !== 'mural' && <p className="dg-popover__hint">Exports what is shown: cards inside a collapsed branch are left out, and footnotes are listed under Notes.</p>}
                      {exportFormat === 'mural' && (
                        <div className="mural-integration">
                          <p className="dg-export__description">Continue in Mural with the cards as editable shapes and the connections as connectors.</p>
                          <p className="dg-popover__hint">Cards inside a collapsed branch and footnotes are not sent. Each export adds a new copy, not a synced brainstorm.</p>
                          {muralQuery.isPending && <p className="dg-popover__hint" role="status">Checking Mural connection...</p>}
                          {muralQuery.isError && <p className="connection-tokens__error" role="alert">Could not check Mural. <button type="button" className="dg-text-btn" onClick={() => { void muralQuery.refetch(); }}>Retry</button></p>}
                          {muralQuery.data !== undefined && !muralQuery.data.connected && <p className="dg-popover__hint"><SettingsLink to="/my-work?sync=1">Set up or reconnect Mural in Connections and sync</SettingsLink></p>}
                          {muralQuery.data?.connected === true && (
                            <MuralExportDestination value={muralBoardUrl ?? muralQuery.data.boardUrl} title={map.title}
                              disabled={exporting || map.nodes.length === 0}
                              onChange={(url) => { setMuralBoardUrl(url); setMuralResult(''); }}
                              onCreated={(url) => runExport(url)} />
                          )}
                          {muralResult !== '' && <p className="dg-popover__hint mural-integration__result" role="status">Brainstorm exported. <a href={muralResult} target="_blank" rel="noreferrer">Open board in Mural</a></p>}
                        </div>
                      )}
                    </section>
                    {exportFormat !== 'mural' && (
                      <section className="dg-popover__section">
                        <h3 className="dg-popover__heading">Background</h3>
                        <Segmented label="Export background" value={exportBg} onChange={setExportBg} options={[{ value: 'white', label: 'White' }, { value: 'transparent', label: 'Transparent' }]} />
                      </section>
                    )}
                  </div>
                  <div className="dg-export__actions">
                    {exportError !== '' && <p className="connection-tokens__error" role="alert">{exportError}</p>}
                    <button type="button" className="dg-primary-btn"
                      disabled={exporting || map.nodes.length === 0 || (exportFormat === 'mural' && (muralQuery.data?.connected !== true || (muralBoardUrl ?? muralQuery.data.boardUrl).trim() === ''))}
                      onClick={() => { void runExport(); }}>
                      {exporting ? <><InProgress size={16} className="dg-spin" /> Exporting…</> : <><Download size={16} /> {exportFormat === 'mural' ? 'Send to Mural' : `Export ${exportFormat.toUpperCase()}`}</>}
                    </button>
                    {map.nodes.length === 0 && <p className="dg-popover__hint">Add a card to export the brainstorm.</p>}
                  </div>
                </div>, document.body,
              )}
            </div>
          )} />
        <div className="mm-branch-tools" role="toolbar" aria-label="Branch actions">
          {path.length > 0 && <nav className="mm-crumbs" aria-label="Focused branch">
            {path.map((id, index) => <React.Fragment key={id}>
              {index > 0 && <ChevronRight size={14} />}
              <button type="button" className="dg-text-btn" aria-current={id === focusId ? 'location' : undefined}
                onClick={() => { changeFocus(id); }}>{index ? byId.get(id)?.label || 'Untitled' : 'Full map'}</button>
            </React.Fragment>)}
          </nav>}
          <button type="button" className="dg-text-btn" disabled={!focusId && (!parent || selectedIds.size !== 1)}
            onClick={() => { changeFocus(selectedId === focusId || !selectedId || selectedIds.size !== 1 ? null : selectedId); }}>
            <CenterToFit size={16} />{focusId && (selectedId === focusId || !selectedId || selectedIds.size !== 1) ? 'Exit focus' : 'Focus'}
          </button>
          <div className="dg-header__group kh-command-row">
            <IconBtn label="Move up (Alt+Up)" disabled={!canMoveUp} onClick={() => { runBranchAction('up'); }}><ArrowUp size={16} /></IconBtn>
            <IconBtn label="Move down (Alt+Down)" disabled={!canMoveDown} onClick={() => { runBranchAction('down'); }}><ArrowDown size={16} /></IconBtn>
            <IconBtn label="Promote (Alt+Left)" disabled={!sameParent || parent === rootId} onClick={() => { runBranchAction('promote'); }}><ArrowLeft size={16} /></IconBtn>
            <IconBtn label="Demote under previous sibling (Alt+Right)" disabled={!sameParent || roots.includes(siblings[0] ?? '')} onClick={() => { runBranchAction('demote'); }}><ArrowRight size={16} /></IconBtn>
            <IconBtn label="Duplicate branches (Ctrl/Cmd+D)" disabled={!parent} onClick={() => { runBranchAction('duplicate'); }}><Copy size={16} /></IconBtn>
          </div>
          <span className="mm-selection" role="status">{selectedIds.size > 1 ? `${selectedIds.size} selected` : selected?.label || ''}</span>
        </div>
        <div
          ref={containerRef}
          className={`mm-surface${outline ? ' mm-surface--outline' : ''}${drag?.kind === 'pan' ? ' mm-surface--panning' : spaceDown ? ' mm-surface--pan-ready' : ''}${!map.brainstormSettings.grid ? ' mm-surface--no-grid' : ''}`}
          style={{ backgroundSize: `${visibleGridStep}px ${visibleGridStep}px`, backgroundPosition: `${view.x - visibleGridStep / 2}px ${view.y - visibleGridStep / 2}px` }}
          tabIndex={0}
          role="application"
          aria-label={`${outline ? 'Outline' : 'Mind map'} ${map.title}. Tab adds a child, Enter adds a sibling, F2 edits. Ctrl or Command click selects branches. Alt and arrows move branches. Delete removes a topic.`}
          aria-description="Hold Space and drag to pan the canvas. Middle mouse drag also pans."
          onKeyDown={onKeyDown}
          onPointerEnter={() => { pointerOverCanvas.current = true; }}
          onPointerLeave={() => { pointerOverCanvas.current = false; }}
          onPointerDownCapture={event => {
            if (isCanvasPanGesture(event.button, spaceRef.current)) { onPointerDown(event); event.stopPropagation(); }
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => { setDrag(null); setGuides([]); setSpacing([]); draggingEdited.current = false; }}
          onDoubleClick={onDoubleClick}
          onWheel={onWheel}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes(SUGGESTION_DRAG_TYPE)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setDropTargetId(cardAt(e.clientX, e.clientY));
          }}
          onDragLeave={() => { setDropTargetId(null); }}
          onDrop={(e) => {
            const raw = e.dataTransfer.getData(SUGGESTION_DRAG_TYPE);
            setDropTargetId(null);
            if (raw === '') return;
            e.preventDefault();
            const onto = cardAt(e.clientX, e.clientY);
            addContent(JSON.parse(raw) as MapSuggestionApi, onto ?? selectedId ?? focusId ?? rootId ?? null);
          }}
        >
          {outline && <div className="mm-outline" role="tree" aria-label={map.title} aria-multiselectable>
            {visibleIds.map(id => {
              const n = byId.get(id)!;
              const level = (tree?.depth.get(id) ?? 0) - (tree?.depth.get(focusId ?? '') ?? 0);
              const children = tree?.children.get(id)?.length ?? 0;
              const badge = branchBadge(n);
              return <div key={id} role="treeitem" aria-level={level + 1} data-row-id={id} data-card-id={id}
                aria-selected={selectedIds.has(id)} aria-expanded={children && id !== rootId ? !n.collapsed : undefined}
                className={`mm-row${rowDrop?.id === id ? ` mm-row--${rowDrop.zone}` : ''}`}
                style={{ '--mm-level': level, '--cv-branch': tree?.colour.get(id) } as React.CSSProperties}
                draggable={id !== rootId && id !== focusId && editingId !== id}
                onClick={e => {
                  if ((e.target as HTMLElement).closest('button, textarea')) return;
                  selectTopic(id, e.ctrlKey || e.metaKey); containerRef.current?.focus(); requestTab('properties');
                }}
                onDoubleClick={e => {
                  if ((e.target as HTMLElement).closest('button, textarea')) return;
                  if (n.refType === null) startEditing(id); else requestTab('preview');
                }}
                onDragStart={e => {
                  rowDrag.current = selectedIds.has(id) ? roots : [id];
                  if (!selectedIds.has(id)) setSelectedId(id);
                  e.dataTransfer.setData('application/x-athena-branch', id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={e => {
                  if (!rowDrag.current.length) return;
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  setRowDrop({ id, zone: dropZone((e.clientY - rect.top) / rect.height, id === rootId || id === focusId) });
                }}
                onDrop={e => {
                  if (!tree || rowDrop?.id !== id || !rowDrag.current.length) return;
                  e.preventDefault(); e.stopPropagation();
                  commit(dropBranches(mapRef.current, tree, rowDrag.current, id, rowDrop.zone));
                  rowDrag.current = []; setRowDrop(null);
                }}
                onDragEnd={() => { rowDrag.current = []; setRowDrop(null); }}>
                {children > 0 && id !== rootId ? <IconBtn label={n.collapsed ? 'Expand branch' : 'Collapse branch'} onClick={() => { toggleCollapse(id); }}>
                  {n.collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}</IconBtn> : <span className="mm-row__dot" />}
                <div className="mm-row__body">
                  {editingId === id ? editor(n) : <strong>{n.label || 'Untitled'}</strong>}
                  {n.body && <p>{n.body}</p>}
                  {n.branch?.summary && <p className="mm-row__summary">{n.branch.summary}</p>}
                </div>
                {showsKind(n, id === rootId) && <span>{cardKindLabel(n, id === rootId)}</span>}
                {n.branch?.boundary && <span>Boundary</span>}
                {badge && <span className="mm-badge">{badge}</span>}
              </div>;
            })}
          </div>}
          <div className="mm-world" aria-hidden={outline} style={{ transform: `translate(${view.x.toString()}px, ${view.y.toString()}px) scale(${view.zoom.toString()})` }}>
            <svg className="mm-lines" width="1" height="1" aria-hidden="true">
              <defs>
                {[...new Set([...MARKER_COLOURS, ...links.map(l => l.style.sheet)])].map((c) => (
                  <marker key={c} id={markerId(c)} viewBox="0 0 10 10" refX="1" refY="5" markerWidth={ARROW_SIZE} markerHeight={ARROW_SIZE} markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                    <path d="M0,0 L10,5 L0,10 z" fill={c} />
                  </marker>
                ))}
              </defs>
              {frames.map(f => <g key={f.id} className="mm-frame">
                {f.boundary && <rect x={f.x} y={f.y} width={f.w} height={f.h} rx={4} stroke={f.colour} fill={f.colour} fillOpacity={0.035} />}
                {f.lines.map((line, i) => <text key={i} x={f.x + f.w / 2} y={f.textY + 13 + 18 * i} textAnchor="middle">{line}</text>)}
              </g>)}
              {links.map((l) => (
                <g key={l.edge.id}>
                  <path
                    className={`cv-link${l.edge.id === selectedLinkId ? ' cv-link--selected' : ''}`}
                    d={l.d}
                    strokeWidth={l.style.width}
                    stroke={l.style.sheet}
                    strokeDasharray={l.style.dashed ? '6 5' : undefined}
                    markerEnd={l.style.directed ? `url(#${markerId(l.style.sheet)})` : undefined}
                  />
                  <path
                    className="mm-link-hit mm-no-drag"
                    d={l.d}
                    onPointerDown={(ev) => {
                      if (isCanvasPanGesture(ev.button, spaceRef.current)) return;
                      ev.stopPropagation(); setSelectedLinkId(l.edge.id); containerRef.current?.focus();
                    }}
                  />
                </g>
              ))}
              {drag?.kind === 'link' && draftFrom !== undefined && (
                <line className="cv-link cv-link--draft" x1={draftFrom.x} y1={draftFrom.y} x2={drag.at.x} y2={drag.at.y} />
              )}
              <DrawingGuides guides={guides} spacing={spacing} view={view}
                width={containerRef.current?.clientWidth ?? 0} height={containerRef.current?.clientHeight ?? 0} />
            </svg>

            {links.filter((l) => l.edge.id !== selectedLinkId && (l.edge.type !== DEFAULT_LINK_TYPE || l.edge.label !== null)).map((l) => (
              <span key={l.edge.id} className="cv-link-label" style={{ left: l.mid.x, top: l.mid.y, color: l.style.sheet }}>
                {l.edge.type !== DEFAULT_LINK_TYPE ? l.edge.type : ''}{l.edge.type !== DEFAULT_LINK_TYPE && l.edge.label !== null ? ' · ' : ''}{l.edge.label}
              </span>
            ))}

            {map.nodes.map((n) => {
              if (hidden.has(n.id)) return null;
              const p = posOf(n);
              const s = sizeOf(n);
              const isIdea = n.refType === null;
              const isRoot = n.id === map.nodes[0]?.id;
              const Icon = cardIcon(n, isRoot);
              const type = ideaCardType(n, isRoot);
              const footnote = footnoteNumbers.get(n.id);
              const below = !isRoot && tree !== null ? descendants(tree, n.id).length : 0;
              const outerSide = p.x < (map.nodes[0]?.x ?? 0) ? 'left' : 'right';
              const pinned = n.refType === 'note' && n.refId !== null && pinnedNoteIds.has(n.refId);
              const depth = tree?.depth.get(n.id) ?? 1;
              const appearance = canvasCardStyle(n, isRoot, pinned, depth);
              const showKind = showsKind(n, isRoot);
              const receiving = drag?.kind === 'card' && drag.overId === n.id;
              const badge = branchBadge(n);
              const classes = [
                'cv-card', isIdea ? 'cv-card--idea' : 'cv-card--content', `cv-card--${n.refType ?? 'idea'}`, isRoot ? 'cv-card--root' : '', pinned ? 'cv-card--pinned' : '',
                selectedIds.has(n.id) ? 'cv-card--selected' : '',
                hasBranchLine(n, isRoot) ? 'cv-card--branch' : '',
                drag?.kind === 'card' && drag.group.has(n.id) && drag.moved ? 'cv-card--dragging' : '',
                receiving || (drag?.kind === 'link' && drag.overId === n.id) || dropTargetId === n.id ? 'cv-card--target' : '',
              ].filter(Boolean).join(' ');
              return (
                <div
                  key={n.id}
                  ref={(el) => { if (el !== null) cardEls.current.set(n.id, el); else cardEls.current.delete(n.id); }}
                  data-card-id={n.id}
                  className={classes}
                  style={{
                    left: p.x - s.w / 2, top: p.y - s.h / 2,
                    '--cv-width': `${canvasCardTier(depth).width}px`,
                    '--cv-fill': appearance.fill === 'none' ? 'transparent' : appearance.fill,
                    '--cv-border': appearance.stroke === 'none' ? 'transparent' : appearance.stroke,
                    '--cv-branch': tree?.colour.get(n.id),
                    '--cv-line': `${branchWidth(depth)}px`,
                    '--cv-border-width': `${appearance.strokeWidth}px`,
                    '--cv-border-style': appearance.strokeStyle,
                    '--cv-text': n.style?.textColor,
                    '--cv-font-size': `${appearance.fontSize}px`,
                    ...(type !== null && { '--cv-tint': type.tint, '--cv-icon': type.colour, '--cv-ink': type.ink } as React.CSSProperties),
                  } as React.CSSProperties}
                >
                  {showKind && !isRoot && <span className="cv-card__tile" aria-hidden="true"><Icon size={16} /></span>}
                  <div className="cv-card__body">
                    {showKind && <div className="cv-card__kind">
                      {isRoot && <Icon size={14} />}
                      <span>{cardKindLabel(n, isRoot)}</span>
                      {pinned && <span className="cv-card__pin" title="This canvas is pinned to this note"><Pin size={12} /></span>}
                    </div>}
                    {badge && <span className="mm-badge">{badge}</span>}
                    {!outline && editingId === n.id ? editor(n) : (
                      <p className="cv-card__title">{n.label !== null && n.label !== '' ? n.label : <em>Untitled</em>}</p>
                    )}
                    {n.body !== null && n.body.trim() !== '' && <p className="cv-card__note">{n.body}</p>}
                  </div>
                  <span className="cv-card__handle mm-handle" data-handle title="Drag to another card to connect" />
                  {receiving && <span className="cv-card__destination" role="status">Move {drag.zone} {n.label || 'Untitled'}</span>}
                  {n.id === selectedId && editingId === null && drag === null && (
                    <>
                      <button type="button" className={`cv-card__add cv-card__add--${outerSide} mm-no-drag`}
                        title="Add child topic (Tab)" aria-label="Add child topic" onClick={() => { addIdea(n.id); }}><Add size={16} /></button>
                      {!isRoot && <button type="button" className="cv-card__add cv-card__add--sibling mm-no-drag"
                        title="Add sibling topic (Enter)" aria-label="Add sibling topic" onClick={() => { addSibling(n.id); }}><Add size={16} /></button>}
                    </>
                  )}
                  {footnote !== undefined && (
                    <button type="button" className="cv-card__footnote mm-no-drag" title={`Footnote ${footnote.toString()}`} aria-label={`Show footnote ${footnote.toString()}`}
                      onPointerDown={(ev) => { ev.stopPropagation(); }}
                      onClick={(ev) => { ev.stopPropagation(); setSelectedId(n.id); requestTab('properties'); }}>
                      {footnote}
                    </button>
                  )}
                  {below > 0 && (
                    <button type="button" className={`cv-card__collapse cv-card__collapse--${outerSide}${n.collapsed ? ' cv-card__collapse--collapsed' : ''} mm-no-drag`}
                      title={n.collapsed ? `Expand: show ${below.toString()} hidden card${below === 1 ? '' : 's'}` : 'Collapse the cards below this one'}
                      aria-label={n.collapsed ? `Expand ${below.toString()} hidden card${below === 1 ? '' : 's'}` : 'Collapse the cards below this one'}
                      aria-expanded={!n.collapsed}
                      onPointerDown={(ev) => { ev.stopPropagation(); }}
                      onClick={(ev) => { ev.stopPropagation(); toggleCollapse(n.id); }}>
                      {n.collapsed ? below : <Subtract size={12} />}
                    </button>
                  )}
                </div>
              );
            })}

            {map.nodes.some(n => !hidden.has(n.id) && hasFootnote(n)) && (() => {
              const visible = map.nodes.filter((n) => !hidden.has(n.id));
              const left = Math.min(...visible.map((n) => n.x - sizeOf(n).w / 2));
              const right = Math.max(...visible.map((n) => n.x + sizeOf(n).w / 2));
              const bottom = Math.max(...visible.map((n) => n.y + sizeOf(n).h / 2), ...frames.map(f => f.y + f.h));
              return (
                <section className="cv-notes" aria-label="Footnotes" style={{ left, top: bottom + NOTES_GAP, width: Math.max(right - left, NOTES_MIN_WIDTH) }}>
                  <h3 className="cv-notes__heading">Notes</h3>
                  <ol className="cv-notes__list">
                    {visible.filter(hasFootnote).map((n) => (
                      <li key={n.id}>
                        <button type="button" className="cv-notes__item mm-no-drag" onPointerDown={(ev) => { ev.stopPropagation(); }}
                          onClick={() => { setSelectedId(n.id); requestTab('properties'); }}>
                          <span className="cv-notes__marker">{footnoteNumbers.get(n.id)}</span>
                          <span className="cv-notes__text"><strong>{n.label !== null && n.label !== '' ? n.label : 'Untitled'}:</strong> {n.footnote}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                </section>
              );
            })()}

            {selectedLink !== undefined && (
              <LinkEditor
                key={selectedLink.edge.id}
                at={selectedLink.mid}
                type={selectedLink.edge.type}
                label={selectedLink.edge.label}
                onChange={(patch) => { commit([{ op: 'update_link', id: selectedLink.edge.id, ...patch }]); }}
                onDelete={() => { commit([{ op: 'unlink', id: selectedLink.edge.id }]); setSelectedLinkId(null); }}
                onDone={() => { setSelectedLinkId(null); containerRef.current?.focus(); }}
              />
            )}
          </div>

          {error !== null && (
            <div className="mm-error mm-no-drag" role="alert" onPointerDown={(e) => { e.stopPropagation(); }}>
              {error}
              <button type="button" className="mm-icon-btn" aria-label="Dismiss" onClick={() => { setError(null); }}><Close size={14} /></button>
            </div>
          )}
        </div>
      </div>

      <SideTabsPanel
        storageKey="canvas-side"
        label="Canvas side panel"
        defaultTab="suggestions"
        width={CANVAS_SIDE_WIDTH}
        selectTab={tabRequest}
        tabs={[
          {
            id: 'athena', label: 'Athena', dot: athenaBusy ? 'busy' : 'idle', keepMounted: true, fill: true,
            content: <ThinkAthenaPanel pageContext={athenaContext} onBusyChange={setAthenaBusy} />,
          },
          { id: 'preview', label: 'Preview', content: <CanvasPreviewTab canvasId={canvasId} node={selected} onOpen={openCard} /> },
          {
            id: 'suggestions', label: 'Suggestions',
            content: (
              <CanvasSuggestionsTab
                canvasId={canvasId}
                node={selected ?? map.nodes[0]}
                contextLabels={(selected !== undefined ? connectedIds(map.edges, selected.id) : []).map((id) => byId.get(id)?.label ?? '').join(' ')}
                onCanvas={onCanvas}
                onAdd={(s) => { addContent(s, selectedId ?? map.nodes[0]?.id ?? null); }}
              />
            ),
          },
          {
            id: 'properties', label: 'Properties',
            content: (
              <CanvasDetailsTab
                map={map}
                node={selected}
                isRoot={selected !== undefined && selected.id === map.nodes[0]?.id}
                depth={selected !== undefined ? tree?.depth.get(selected.id) ?? 1 : 1}
                footnoteNumber={selected !== undefined ? footnoteNumbers.get(selected.id) : undefined}
                onUpdate={(id, patch) => { commit([{ op: 'update', id, ...patch }]); }}
                onDelete={removeCard}
                onSelect={(id) => { setSelectedId(id); }}
                onRetype={(edgeId, type) => { commit([{ op: 'update_link', id: edgeId, type }]); }}
                onUnlink={(edgeId) => { commit([{ op: 'unlink', id: edgeId }]); }}
                onOpen={openCard}
                onToNote={toNote}
                onDeleteCanvas={() => { void deleteCanvas(); }}
              />
            ),
          },
        ]}
      />
    </div>
  );
};

// ── Connection editor (type, label, delete) ───────────────────────────────────

interface LinkEditorProps {
  at: Point;
  type: string;
  label: string | null;
  onChange: (patch: { type?: string; label?: string }) => void;
  onDelete: () => void;
  onDone: () => void;
}

const LinkEditor: React.FC<LinkEditorProps> = ({ at, type, label, onChange, onDelete, onDone }) => {
  const [custom, setCustom] = useState(PRESET_TYPES.includes(type) ? '' : type);
  return (
    <div
      className="cv-link-editor mm-no-drag"
      style={{ left: at.x, top: at.y }}
      onPointerDown={(e) => { e.stopPropagation(); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onDone(); }}
    >
      <div className="cv-link-editor__types">
        {PRESET_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            className={`cv-type-chip${t === type ? ' cv-type-chip--active' : ''}`}
            style={{ borderColor: linkStyle(t).colour, color: t === type ? 'var(--cds-background)' : linkStyle(t).colour, background: t === type ? linkStyle(t).colour : 'transparent' }}
            onClick={() => { onChange({ type: t }); }}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="cv-link-editor__row">
        <input
          className="cv-link-editor__input"
          placeholder="Custom type"
          value={custom}
          onChange={(e) => { setCustom(e.target.value); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && custom.trim() !== '') onChange({ type: custom.trim() }); }}
          onBlur={() => { if (custom.trim() !== '' && custom.trim().toLowerCase() !== type) onChange({ type: custom.trim() }); }}
        />
        <input
          className="cv-link-editor__input"
          placeholder="Label (optional)"
          defaultValue={label ?? ''}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          onBlur={(e) => { if (e.target.value !== (label ?? '')) onChange({ label: e.target.value }); }}
        />
      </div>
      <div className="cv-link-editor__row cv-link-editor__row--end">
        <button type="button" className="kb-import-btn kb-import-btn--danger" onClick={onDelete}><TrashCan size={14} /> Remove</button>
        <button type="button" className="kb-import-btn" onClick={onDone}>Done</button>
      </div>
    </div>
  );
};

// ── Header: title + pinned notes ──────────────────────────────────────────────

interface HeaderProps {
  map: CanvasFullApi;
  onDelete: () => void;
  onRename: (title: string) => void;
  onPin: (noteId: string) => void;
  onUnpin: (noteId: string) => void;
  onOpenNote: (noteId: string) => void;
  tools: React.ReactNode;
  exportControl: React.ReactNode;
}

const CanvasHeader: React.FC<HeaderProps> = ({ map, onDelete, onRename, onPin, onUnpin, onOpenNote, tools, exportControl }) => {
  const [title, setTitle] = useState(map.title);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [useCaseOpen, setUseCaseOpen] = useState(false);
  const [previousTitle, setPreviousTitle] = useState(map.title);
  if (previousTitle !== map.title) {
    setPreviousTitle(map.title);
    setTitle(map.title);
  }
  const { data: notes = [] } = useQuery<NoteListItem[]>({ queryKey: ['notes-list'], queryFn: fetchNotes, staleTime: 30_000, enabled: picking });
  const pinned = new Set(map.linkedNotes.map((n) => n.id));
  const q = query.trim().toLowerCase();
  const matches = notes.filter((n) => !pinned.has(n.id) && (q === '' || n.title.toLowerCase().includes(q))).slice(0, 12);

  return (
    <div className="dg-header mm-header">
      <div className="dg-header__row">
        <div className="dg-header__main">
          <input className="dg-header__title" value={title} aria-label="Canvas title"
            onChange={(e) => { setTitle(e.target.value); }}
            onBlur={() => { onRename(title); }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        </div>
        <div className="dg-header__toolbar">
          {tools}
          <div className="dg-header__panels">
            {exportControl}
            <IconBtn label="Make a use case from this canvas" onClick={() => { setUseCaseOpen(true); }}><Rocket size={16} /></IconBtn>
            <IconBtn label="Delete canvas" danger onClick={onDelete}><TrashCan size={16} /></IconBtn>
          </div>
        </div>
      </div>
      <div className="mm-header__notes">
        {map.linkedNotes.length === 0 && (
          <span className="mm-header__nudge">Not pinned to a note yet — pinning connects this canvas to your notes and the knowledge graph.</span>
        )}
        {map.linkedNotes.map((n) => (
          <span key={n.id} className="mm-chip">
            <Pin size={12} className="mm-chip__icon" />
            <button type="button" className="mm-chip__open" title="Open note" onClick={() => { onOpenNote(n.id); }}>{n.title}</button>
            <button type="button" className="mm-chip__remove" title="Unpin note" aria-label={`Unpin ${n.title}`} onClick={() => { onUnpin(n.id); }}><Close size={12} /></button>
          </span>
        ))}
        <div className="mm-picker-anchor">
          <button type="button" className={`mm-chip mm-chip--add${map.linkedNotes.length === 0 ? ' mm-chip--nudge' : ''}`} onClick={() => { setPicking((v) => !v); setQuery(''); }}>
            <Pin size={12} /> Pin to note
          </button>
          {picking && (
            <div className="mm-picker" role="dialog" aria-label="Pin to a note">
              <input className="mm-picker__search" autoFocus placeholder="Search notes…" value={query}
                onChange={(e) => { setQuery(e.target.value); }}
                onKeyDown={(e) => { if (e.key === 'Escape') setPicking(false); }} />
              <ul className="mm-picker__list">
                {matches.map((n) => (
                  <li key={n.id}><button type="button" className="mm-picker__item" onClick={() => { onPin(n.id); setPicking(false); }}>{n.title}</button></li>
                ))}
                {matches.length === 0 && <li className="mm-picker__empty">No matching notes</li>}
              </ul>
            </div>
          )}
        </div>
      </div>
      {useCaseOpen && (
        <UseCaseLauncher onClose={() => { setUseCaseOpen(false); }} launch={{
          title: map.title, sources: [{ sourceType: 'canvas', sourceId: map.id }], sourceLabel: `Canvas “${map.title}”`,
        }} />
      )}
    </div>
  );
};
