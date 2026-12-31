/**
 * features/canvas/CanvasSidePanel.tsx — the Preview, Suggestions and Details
 * tabs beside a canvas (Athena is the fourth tab, in CanvasEditor).
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { InlineLoading } from '@carbon/react';
import { Add, Renew, Launch, DocumentAdd, TrashCan, Close, ArrowRight, ArrowLeft, ListNumbered, ChevronDown, Checkmark } from '@carbon/icons-react';
import { api } from '../../services/api';
import type { BranchDetails, CanvasCardStyle, CanvasFullApi, CanvasNodeApi, MapSuggestionApi } from '../../services/api';
import { Segmented, Swatches } from '../diagram/DiagramControls';
import { DIAGRAM_FILLS, DIAGRAM_STROKES, DIAGRAM_TEXT_COLOURS } from '../diagram/diagramPalette';
import { canvasCardStyle } from './canvasStyle';
import { renderMarkdown } from '../../utils/markdown';
import { BRANCH_COLOURS, LINK_TYPES, linkStyle, connectedIds } from './canvasGraph';
import { ideaTitleChange } from './canvasTitle';
import { KIND_LABEL, SUGGESTION_DRAG_TYPE, suggestionIcon, cardKindLabel, CARD_TYPES, ideaCardType, hasFootnote } from './mapVisuals';

function formatDate(iso: string | null): string {
  if (iso === null) return '';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// ── Preview ───────────────────────────────────────────────────────────────────

interface PreviewProps {
  canvasId: string;
  node: CanvasNodeApi | undefined;
  onOpen: (node: CanvasNodeApi) => void;
}

export const CanvasPreviewTab: React.FC<PreviewProps> = ({ canvasId, node, onOpen }) => {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['canvas-card-content', canvasId, node?.id ?? ''],
    queryFn: async () => {
      if (node === undefined) return null;
      const r = await api.getCanvasCardContent(canvasId, node.id);
      if (!r.success) throw new Error(r.error.message);
      return r.data;
    },
    enabled: node !== undefined,
    staleTime: 60_000,
  });

  if (node === undefined) return <p className="cv-side__hint">Select a card to read it here.</p>;
  return (
    <div className="cv-preview">
      <div className="cv-preview__head">
        <p className="cv-preview__kind">{data?.kind ?? cardKindLabel(node)}{data?.date != null ? ` · ${formatDate(data.date)}` : ''}</p>
        <h3 className="cv-preview__title">{node.label !== null && node.label !== '' ? node.label : data?.title ?? 'Untitled'}</h3>
        {node.refType !== null && (
          <button type="button" className="kb-import-btn" onClick={() => { onOpen(node); }}><Launch size={16} /> Open</button>
        )}
      </div>
      {node.body !== null && node.body.trim() !== '' && (
        <p className="cv-preview__annotation"><span>Your note:</span> {node.body}</p>
      )}
      {isLoading && <InlineLoading description="Loading content…" />}
      {isError && <p className="cv-side__hint">Couldn’t load the content.</p>}
      {data != null && node.refType !== null && (
        data.text.trim() === ''
          ? <p className="cv-side__hint">No text content for this item.</p>
          : (
            <div
              className="cv-preview__body ai-bubble-text--md"
              // eslint-disable-next-line react/no-danger
              dangerouslySetInnerHTML={{ __html: renderMarkdown(data.text) }}
            />
          )
      )}
    </div>
  );
};

// ── Suggestions ───────────────────────────────────────────────────────────────

interface SuggestionsProps {
  canvasId: string;
  node: CanvasNodeApi | undefined;
  contextLabels: string;
  /** Items already on the canvas (hidden from the list). */
  onCanvas: Set<string>;
  onAdd: (s: MapSuggestionApi) => void;
}

export const CanvasSuggestionsTab: React.FC<SuggestionsProps> = ({ canvasId, node, contextLabels, onCanvas, onAdd }) => {
  const label = node?.label ?? '';
  const body = node?.body ?? '';
  const { data, isFetching, refetch, isError } = useQuery({
    // Keyed on the card's text, so suggestions refresh when it changes — not on every canvas edit.
    queryKey: ['canvas-suggestions', canvasId, node?.id ?? 'first', label, body, contextLabels],
    queryFn: async () => {
      const r = await api.getCanvasSuggestions(canvasId, node !== undefined ? { nodeId: node.id, label, body, contextLabels } : {});
      if (!r.success) throw new Error(r.error.message);
      return r.data;
    },
    enabled: node === undefined || label.trim() !== '',
    staleTime: 5 * 60_000,
    placeholderData: (prev) => prev,
  });
  const items = (data ?? []).filter((s) => !onCanvas.has(s.refId));

  return (
    <div className="mm-suggest">
      <div className="mm-suggest__head">
        <p className="mm-suggest__for">Related to <strong>{label !== '' ? label : 'this canvas'}</strong></p>
        <button type="button" className="mm-icon-btn" title="Refresh" aria-label="Refresh suggestions" onClick={() => { void refetch(); }}>
          <Renew size={16} />
        </button>
      </div>
      <p className="mm-suggest__hint">Drag onto the canvas (onto a card to connect to it), or + to add it connected to the selected card.</p>
      {isFetching && items.length === 0 && <InlineLoading description="Finding related content…" />}
      {isError && <p className="mm-suggest__empty">Couldn’t load suggestions.</p>}
      {!isFetching && !isError && items.length === 0 && (
        <p className="mm-suggest__empty">Nothing related found. Select another card, or give an idea card a more specific title.</p>
      )}
      <ul className="mm-suggest__list">
        {items.map((s) => {
          const Icon = suggestionIcon(s.kind);
          return (
            <li
              key={`${s.refType}:${s.refId}`}
              className="mm-suggest__item"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(SUGGESTION_DRAG_TYPE, JSON.stringify(s));
                e.dataTransfer.effectAllowed = 'copy';
              }}
            >
              <div className="mm-suggest__body">
                <p className="mm-suggest__title">{s.title}</p>
                <p className="mm-suggest__meta">
                  {KIND_LABEL[s.kind]}{s.date !== null ? ` · ${formatDate(s.date)}` : ''}{s.via === 'graph' ? ' · knowledge graph' : ''}
                </p>
                {s.excerpt !== '' && <p className="mm-suggest__excerpt">{s.excerpt}</p>}
              </div>
              <span className="mm-suggest__icon" title={KIND_LABEL[s.kind]}><Icon size={16} /></span>
              <button type="button" className="mm-icon-btn mm-suggest__add" title="Add, connected to the selected card" aria-label={`Add ${s.title}`} onClick={() => { onAdd(s); }}>
                <Add size={16} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

// ── Card type dropdown ────────────────────────────────────────────────────────

const CardTypeSelect: React.FC<{ value: string; onChange: (id: string) => void }> = ({ value, onChange }) => {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const labelId = useId();
  const current = CARD_TYPES.find((t) => t.id === value) ?? CARD_TYPES[0];
  const CurrentIcon = current.icon;

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent): void => { if (rootRef.current !== null && !rootRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => { document.removeEventListener('pointerdown', close); };
  }, [open]);

  function show(): void { setActive(Math.max(0, CARD_TYPES.findIndex((t) => t.id === value))); setOpen(true); }
  function choose(id: string): void { setOpen(false); buttonRef.current?.focus(); if (id !== value) onChange(id); }
  function onKeyDown(e: React.KeyboardEvent): void {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(CARD_TYPES.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(CARD_TYPES.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const t = CARD_TYPES[active]; if (t !== undefined) choose(t.id); }
    else if (e.key === 'Tab') setOpen(false);
  }

  return (
    <div className="mm-field cv-type-select" ref={rootRef}>
      <span className="mm-field__label" id={labelId}>Card type</span>
      <button ref={buttonRef} type="button" className="cv-type-select__button"
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-labelledby={labelId}
        aria-activedescendant={open ? `${listId}-${active.toString()}` : undefined}
        onClick={() => { if (open) setOpen(false); else show(); }} onKeyDown={onKeyDown}>
        <span className="cv-type-select__tile" style={{ '--cv-tint': current.tint, '--cv-icon': current.colour } as React.CSSProperties} aria-hidden="true"><CurrentIcon size={16} /></span>
        <span className="cv-type-select__label">{current.label}</span>
        <ChevronDown size={16} className="cv-type-select__chevron" aria-hidden="true" />
      </button>
      {open && (
        <ul className="cv-type-select__menu" role="listbox" id={listId} aria-labelledby={labelId}>
          {CARD_TYPES.map((t, i) => {
            const Icon = t.icon;
            return (
              <li key={t.id} id={`${listId}-${i.toString()}`} role="option" aria-selected={t.id === value}
                className={`cv-type-select__option${i === active ? ' cv-type-select__option--active' : ''}`}
                onPointerEnter={() => { setActive(i); }}
                onPointerDown={(e) => { e.preventDefault(); }}
                onClick={() => { choose(t.id); }}>
                <span className="cv-type-select__tile" style={{ '--cv-tint': t.tint, '--cv-icon': t.colour } as React.CSSProperties} aria-hidden="true"><Icon size={16} /></span>
                <span className="cv-type-select__label">{t.label}</span>
                {t.id === value && <Checkmark size={16} className="cv-type-select__check" aria-hidden="true" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

function CanvasCardStyleControls({ node, isRoot, pinned, depth, onChange }: {
  node: CanvasNodeApi; isRoot: boolean; pinned: boolean; depth: number; onChange: (style: CanvasCardStyle | null) => void;
}): React.ReactElement {
  const style = canvasCardStyle(node, isRoot, pinned, depth);
  const pick = (patch: CanvasCardStyle): void => { onChange({ ...node.style, ...patch }); };
  return (
    <section className="cv-card-style" aria-label="Card appearance">
      <h3 className="cv-card-style__heading">Appearance</h3>
      <Swatches exact label="Background colour" colours={DIAGRAM_FILLS} value={style.fill} onPick={(fill) => { pick({ fill }); }} />
      <Swatches exact label="Border colour" colours={DIAGRAM_STROKES} value={style.stroke} onPick={(stroke) => { pick({ stroke }); }} />
      <div className="mm-field">
        <span className="mm-field__label">Border style</span>
        <Segmented label="Border style" value={style.strokeStyle}
          options={[{ value: 'solid', label: 'Solid' }, { value: 'dashed', label: 'Dashed' }, { value: 'dotted', label: 'Dotted' }]}
          onChange={(strokeStyle) => { pick({ strokeStyle }); }} />
      </div>
      <label className="mm-field">
        <span className="mm-field__label">Border thickness</span>
        <select className="mm-field__input" value={style.strokeWidth} onChange={(e) => { pick({ strokeWidth: Number(e.target.value) }); }}>
          {[0.5, 1, 1.25, 1.5, 2, 3, 4, 6].map((width) => <option key={width} value={width}>{width} px</option>)}
          {![0.5, 1, 1.25, 1.5, 2, 3, 4, 6].includes(style.strokeWidth) && <option value={style.strokeWidth}>{style.strokeWidth} px</option>}
        </select>
      </label>
      <Swatches exact label="Text colour" colours={DIAGRAM_TEXT_COLOURS} value={style.textColor} onPick={(textColor) => { pick({ textColor }); }} />
      <label className="mm-field">
        <span className="mm-field__label">Title size</span>
        <select className="mm-field__input" value={style.fontSize} onChange={(e) => { pick({ fontSize: Number(e.target.value) }); }}>
          {style.fontSize % 1 !== 0 && <option value={style.fontSize}>{style.fontSize} px</option>}
          {Array.from({ length: 27 }, (_, i) => i + 10).map((size) => <option key={size} value={size}>{size} px</option>)}
        </select>
      </label>
      <button type="button" className="kb-import-btn" disabled={node.style == null || Object.keys(node.style).length === 0}
        onClick={() => { onChange(null); }}>Reset appearance</button>
    </section>
  );
}

// ── Details ───────────────────────────────────────────────────────────────────

interface DetailsProps {
  map: CanvasFullApi;
  node: CanvasNodeApi | undefined;
  isRoot: boolean;
  depth: number;
  footnoteNumber: number | undefined;
  onUpdate: (id: string, patch: { label?: string; body?: string; cardType?: string; footnote?: string; style?: CanvasCardStyle | null; branch?: BranchDetails | null }) => void;
  onDelete: (id: string) => void;
  onSelect: (id: string) => void;
  onRetype: (edgeId: string, type: string) => void;
  onUnlink: (edgeId: string) => void;
  onOpen: (node: CanvasNodeApi) => void;
  onToNote: (nodeId: string, noteId?: string) => Promise<void>;
  onDeleteCanvas: () => void;
}

const PRESET_TYPES = Object.keys(LINK_TYPES);

export const CanvasDetailsTab: React.FC<DetailsProps> = ({ map, node, isRoot, depth, footnoteNumber, onUpdate, onDelete, onSelect, onRetype, onUnlink, onOpen, onToNote, onDeleteCanvas }) => {
  const [label, setLabel] = useState(node?.label ?? '');
  const [body, setBody] = useState(node?.body ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [footnote, setFootnote] = useState(node?.footnote ?? '');
  const [addingFootnote, setAddingFootnote] = useState(false);
  const [previousNode, setPreviousNode] = useState(() => ({ id: node?.id, label: node?.label, body: node?.body, footnote: node?.footnote }));
  if (previousNode.id !== node?.id || previousNode.label !== node?.label || previousNode.body !== node?.body || previousNode.footnote !== node?.footnote) {
    if (previousNode.id !== node?.id || previousNode.label !== node?.label || previousNode.body !== node?.body) {
      setLabel(node?.label ?? ''); setBody(node?.body ?? ''); setDone(null);
    }
    if (previousNode.id !== node?.id || previousNode.footnote !== node?.footnote) setFootnote(node?.footnote ?? '');
    if (previousNode.id !== node?.id) setAddingFootnote(false);
    setPreviousNode({ id: node?.id, label: node?.label, body: node?.body, footnote: node?.footnote });
  }

  if (node === undefined) {
    return (
      <div className="mm-details">
        <p className="mm-details__hint">Select a card to see and edit its details and connections.</p>
        <dl className="mm-details__facts">
          <dt>Cards</dt><dd>{map.nodes.length}</dd>
          <dt>Connections</dt><dd>{map.edges.length}</dd>
          <dt>Pinned to</dt><dd>{map.linkedNotes.length === 0 ? 'No notes yet' : map.linkedNotes.map((n) => n.title).join(', ')}</dd>
          <dt>Updated</dt><dd>{new Date(map.updatedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</dd>
        </dl>
        <button type="button" className="kb-import-btn kb-import-btn--danger" onClick={onDeleteCanvas}><TrashCan size={16} /> Delete canvas</button>
      </div>
    );
  }

  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const connections = map.edges.filter((e) => e.sourceId === node.id || e.targetId === node.id);

  async function run(key: string, fn: () => Promise<void>, doneText: string): Promise<void> {
    setBusy(key);
    try { await fn(); setDone(doneText); } finally { setBusy(null); }
  }

  const type = ideaCardType(node, isRoot);
  const showFootnote = hasFootnote(node) || addingFootnote;
  function changeBranch<K extends keyof BranchDetails>(key: K, value: BranchDetails[K]): void {
    if (!node) return;
    const branch = { ...node.branch };
    if (value === undefined) delete branch[key];
    else branch[key] = value;
    onUpdate(node.id, { branch: Object.keys(branch).length ? branch : null });
  }

  return (
    <div className="mm-details">
      {type !== null && (
        <CardTypeSelect value={type.id} onChange={(id) => { onUpdate(node.id, { cardType: id }); }} />
      )}
      <label className="mm-field">
        <span className="mm-field__label">{cardKindLabel(node, isRoot)} — title</span>
        <input
          className="mm-field__input"
          value={label}
          onChange={(e) => { setLabel(e.target.value); }}
          onBlur={() => {
            if (node.refType === null) {
              const next = ideaTitleChange(node.label, label, true);
              if (next !== undefined) onUpdate(node.id, { label: next });
            } else if (label.trim() !== '' && label !== (node.label ?? '')) onUpdate(node.id, { label });
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        />
      </label>
      <label className="mm-field">
        <span className="mm-field__label">Your note on this card</span>
        <textarea
          className="mm-field__input mm-field__textarea"
          rows={4}
          placeholder="Why it’s here, what it shows, questions it raises…"
          value={body}
          onChange={(e) => { setBody(e.target.value); }}
          onBlur={() => { if (body !== (node.body ?? '')) onUpdate(node.id, { body }); }}
        />
      </label>
      {showFootnote ? (
        <div className="mm-field">
          <label className="mm-field__label" htmlFor="cv-footnote">{footnoteNumber !== undefined ? `Footnote ${footnoteNumber.toString()}` : 'New footnote'}</label>
          <textarea
            id="cv-footnote"
            className="mm-field__input mm-field__textarea"
            rows={3}
            autoFocus={addingFootnote && !hasFootnote(node)}
            placeholder="Source, caveat or detail, listed under Notes below the brainstorm"
            value={footnote}
            onChange={(e) => { setFootnote(e.target.value); }}
            onBlur={() => {
              if (footnote.trim() !== (node.footnote ?? '')) onUpdate(node.id, { footnote: footnote.trim() });
              if (footnote.trim() === '') setAddingFootnote(false);
            }}
          />
          {hasFootnote(node) && (
            <button type="button" className="kb-import-btn cv-details__footnote-remove"
              onClick={() => { setFootnote(''); setAddingFootnote(false); onUpdate(node.id, { footnote: '' }); }}>
              <TrashCan size={16} /> Remove footnote
            </button>
          )}
        </div>
      ) : (
        <button type="button" className="kb-import-btn" onClick={() => { setAddingFootnote(true); }}><ListNumbered size={16} /> Add footnote</button>
      )}
      <section className="cv-card-style" aria-label="Branch">
        <h3 className="cv-card-style__heading">Branch</h3>
        <label className="dg-check">
          <input type="checkbox" className="dg-check__input" checked={node.branch?.boundary ?? false}
            onChange={e => { changeBranch('boundary', e.target.checked); }} />
          <span className="dg-check__label">Show branch boundary</span>
        </label>
        <label className="mm-field">
          <span className="mm-field__label">Summary below branch</span>
          <input key={`${node.id}:${node.branch?.summary ?? ''}`} className="mm-field__input" defaultValue={node.branch?.summary ?? ''} maxLength={120}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            onBlur={e => {
              const summary = e.currentTarget.value.trim();
              if (summary !== (node.branch?.summary ?? '')) changeBranch('summary', summary || undefined);
            }} />
        </label>
        <Swatches exact label="Branch colour" colours={['none', ...BRANCH_COLOURS]} value={node.branch?.colour ?? 'none'}
          onPick={colour => { changeBranch('colour', colour === 'none' ? undefined : colour); }} />
        <div className="mm-field">
          <span className="mm-field__label">Marker</span>
          <Segmented<'none' | 'flag' | 'question' | 'done'> label="Marker" value={node.branch?.marker ?? 'none'}
            options={[{ value: 'none', label: 'None' }, { value: 'flag', label: 'Flag' }, { value: 'question', label: 'Question' }, { value: 'done', label: 'Done' }]}
            onChange={marker => { changeBranch('marker', marker === 'none' ? undefined : marker); }} />
        </div>
        <div className="mm-field">
          <span className="mm-field__label">Priority</span>
          <Segmented label="Priority" value={String(node.branch?.priority ?? 'none')}
            options={[{ value: 'none', label: 'None' }, { value: '1', label: 'P1' }, { value: '2', label: 'P2' }, { value: '3', label: 'P3' }]}
            onChange={p => { changeBranch('priority', p === '1' ? 1 : p === '2' ? 2 : p === '3' ? 3 : undefined); }} />
        </div>
      </section>
      <CanvasCardStyleControls node={node} isRoot={isRoot} depth={depth}
        pinned={node.refType === 'note' && map.linkedNotes.some((note) => note.id === node.refId)}
        onChange={(style) => { onUpdate(node.id, { style }); }} />
      {node.refType !== null && (
        <button type="button" className="kb-import-btn cv-details__open" onClick={() => { onOpen(node); }}><Launch size={16} /> Open {cardKindLabel(node).toLowerCase()}</button>
      )}

      <div className="cv-details__connections">
        <p className="mm-field__label">Connections ({connections.length})</p>
        {connections.length === 0 && <p className="mm-details__hint">None yet — drag from the dot on the card’s edge to another card.</p>}
        <ul className="cv-conn-list">
          {connections.map((e) => {
            const outgoing = e.sourceId === node.id;
            const other = byId.get(outgoing ? e.targetId : e.sourceId);
            const style = linkStyle(e.type);
            const relation = e.branchChildId === null ? 'Cross-link' : e.branchChildId === node.id ? 'Parent' : 'Child';
            return (
              <li key={e.id} className="cv-conn">
                <span className="cv-conn__dir" title={outgoing ? 'From this card' : 'To this card'}>{outgoing ? <ArrowRight size={14} /> : <ArrowLeft size={14} />}</span>
                <input
                  className="cv-conn__type"
                  list="cv-link-types"
                  defaultValue={e.type}
                  key={`${e.id}:${e.type}`}
                  style={{ color: style.colour, borderColor: style.colour }}
                  aria-label="Connection type"
                  onBlur={(ev) => { const t = ev.target.value.trim(); if (t !== '' && t !== e.type) onRetype(e.id, t); }}
                  onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur(); }}
                />
                <button type="button" className="cv-conn__other" onClick={() => { if (other !== undefined) onSelect(other.id); }}>
                  <span className="cv-conn__relation">{relation}</span>
                  {other?.label ?? 'Untitled'}
                </button>
                <button type="button" className="mm-icon-btn" title="Remove connection" aria-label="Remove connection" onClick={() => { onUnlink(e.id); }}><Close size={14} /></button>
              </li>
            );
          })}
        </ul>
        <datalist id="cv-link-types">{PRESET_TYPES.map((t) => <option key={t} value={t} />)}</datalist>
      </div>

      <div className="mm-details__actions">
        <p className="mm-field__label">Summarise this card and its connections into a note</p>
        <button type="button" className="kb-import-btn" disabled={busy !== null}
          onClick={() => { void run('new', () => onToNote(node.id), 'New note created and pinned to this canvas.'); }}>
          <DocumentAdd size={16} /> {busy === 'new' ? 'Creating…' : 'New note'}
        </button>
        {map.linkedNotes.map((n) => (
          <button key={n.id} type="button" className="kb-import-btn" disabled={busy !== null}
            onClick={() => { void run(n.id, () => onToNote(node.id, n.id), `Added to “${n.title}”.`); }}>
            <Add size={16} /> {busy === n.id ? 'Adding…' : `Add to “${n.title}”`}
          </button>
        ))}
        {done !== null && <p className="mm-details__done">{done}</p>}
      </div>

      <button type="button" className="kb-import-btn kb-import-btn--danger" onClick={() => { onDelete(node.id); }}>
        <TrashCan size={16} /> Remove card from canvas
      </button>
      <p className="mm-details__hint">{connectedIds(map.edges, node.id).length > 0 ? 'Removing a card also removes its connections. ⌘Z undoes it.' : '⌘Z undoes it.'}</p>
    </div>
  );
};
