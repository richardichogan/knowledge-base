import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Add, Edit, TrashCan } from '@carbon/icons-react';
import { api, type DiagramLibraryItem, type DiagramLibraryKind } from '../../services/api';
import type { DiagramDocument } from './diagramTypes';

export const LIBRARY_MIME = 'application/x-kh-diagram-library';
const LIBRARY_KEY = ['diagram-library'] as const;
const MAX_ICON_RESULTS = 60;
const MAX_NAME_CHARS = 120;

export interface LibraryIcon { name: string; family: string; category: string; path: string }
/** What a library entry dragged onto the sheet carries. */
export type LibraryDrop = { type: 'icon'; icon: LibraryIcon } | { type: 'item'; id: string; name: string };

export function parseLibraryDrop(raw: string): LibraryDrop | null {
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (v['type'] === 'item' && typeof v['id'] === 'string' && typeof v['name'] === 'string') return { type: 'item', id: v['id'], name: v['name'] };
    const icon = v['icon'] as Record<string, unknown> | undefined;
    if (v['type'] === 'icon' && icon !== undefined && typeof icon['name'] === 'string' && typeof icon['path'] === 'string'
      && /^\/diagram-icons\/[a-z0-9-]+\.svg$/.test(icon['path'])) {
      return { type: 'icon', icon: { name: icon['name'], path: icon['path'], family: String(icon['family'] ?? ''), category: String(icon['category'] ?? '') } };
    }
  } catch { /* not a library drag */ }
  return null;
}

interface Props {
  disabled: boolean;
  selectionCount: number;
  pageEmpty: boolean;
  onInsertIcon: (icon: LibraryIcon) => Promise<void>;
  onInsertItem: (item: DiagramLibraryItem, newPage: boolean) => Promise<void>;
  onSave: (kind: DiagramLibraryKind, name: string, description: string) => Promise<void>;
}

function matches(text: string, words: string[]): boolean {
  const t = text.toLowerCase();
  return words.every(w => t.includes(w));
}

/** Library tab: Microsoft icons, saved shapes and templates (including exemplar diagrams), searchable together. */
export function DiagramLibrary({ disabled, selectionCount, pageEmpty, onInsertIcon, onInsertItem, onSave }: Props): React.ReactElement {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<DiagramLibraryKind | null>(null);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

  const icons = useQuery({
    queryKey: ['diagram-icons'],
    staleTime: Infinity,
    queryFn: async (): Promise<LibraryIcon[]> => {
      const r = await fetch('/diagram-icons/catalog.json');
      if (!r.ok) throw new Error(`The icon catalogue returned HTTP ${r.status.toString()}`);
      const rows: unknown = await r.json();
      if (!Array.isArray(rows)) throw new Error('The icon catalogue is invalid');
      return rows.flatMap((row: unknown) => {
        const v = (row ?? {}) as Record<string, unknown>;
        return typeof v['name'] === 'string' && typeof v['path'] === 'string' && /^\/diagram-icons\/[a-z0-9-]+\.svg$/.test(v['path'])
          ? [{ name: v['name'], path: v['path'], family: String(v['family'] ?? 'Other'), category: String(v['category'] ?? v['family'] ?? 'Other') }]
          : [];
      });
    },
  });
  const items = useQuery({
    queryKey: LIBRARY_KEY,
    queryFn: async (): Promise<DiagramLibraryItem[]> => {
      const r = await api.listDiagramLibrary();
      if (!r.success) throw new Error(r.error.message);
      return r.data;
    },
  });

  const groups = useMemo(() => {
    const map = new Map<string, LibraryIcon[]>();
    for (const icon of icons.data ?? []) {
      const key = icon.family === icon.category ? icon.family : `${icon.family} · ${icon.category}`;
      map.set(key, [...(map.get(key) ?? []), icon]);
    }
    return [...map.entries()];
  }, [icons.data]);
  const iconHits = words.length === 0 ? [] : (icons.data ?? []).filter(i => matches(`${i.name} ${i.family} ${i.category}`, words));
  const itemHits = (items.data ?? []).filter(i => words.length === 0 || matches(`${i.name} ${i.description}`, words));
  const shapes = itemHits.filter(i => i.kind === 'shape');
  const templates = itemHits.filter(i => i.kind === 'template');

  async function run(key: string, work: () => Promise<void>): Promise<void> {
    setBusy(key); setError(null);
    try { await work(); }
    catch (err) { setError(err instanceof Error ? err.message : 'That did not work.'); }
    finally { setBusy(null); }
  }
  const refresh = (): Promise<void> => queryClient.invalidateQueries({ queryKey: LIBRARY_KEY });
  const off = disabled || busy !== null;

  const iconButton = (icon: LibraryIcon): React.ReactElement => (
    <li key={icon.path}>
      <button type="button" className="dg-library__icon" disabled={off} title={`${icon.name} — click to add, or drag onto the sheet`} draggable={!off}
        onDragStart={(e) => { e.dataTransfer.setData(LIBRARY_MIME, JSON.stringify({ type: 'icon', icon })); e.dataTransfer.effectAllowed = 'copy'; }}
        onClick={() => { void run(icon.path, () => onInsertIcon(icon)); }}>
        <img src={icon.path} alt="" loading="lazy" /><span>{icon.name}</span>
      </button>
    </li>
  );

  return (
    <div className="dg-library">
      <label className="dg-library__search">
        <span className="dg-library__label">Search the library</span>
        <input type="search" value={query} placeholder="Key Vault, process, Power Apps…" onChange={(e) => { setQuery(e.target.value); }}
          onKeyDown={(e) => { e.stopPropagation(); }} />
      </label>
      {disabled && <p className="dg-popover__hint" role="status">Athena is working on the saved diagram. The library is available when the turn finishes.</p>}
      {error !== null && <p className="dg-library__error" role="alert">{error}</p>}

      <section className="dg-library__section" aria-labelledby="dg-library-templates">
        <h3 id="dg-library-templates" className="dg-library__heading">Templates</h3>
        <ItemList items={templates} loading={items.isPending} failed={items.error} onRetry={() => { void items.refetch(); }}
          empty={words.length > 0 ? 'No templates match.' : 'No templates yet. Save a page as a template, or mark a diagram as an exemplar.'}
          disabled={off} busy={busy} pageEmpty={pageEmpty} run={run} refresh={refresh} onInsert={onInsertItem} />
        <SaveForm kind="template" open={saving === 'template'} disabled={off || pageEmpty} label="Save page as template"
          onOpen={() => { setSaving('template'); }} onClose={() => { setSaving(null); }}
          onSave={(name, description) => run('save', async () => { await onSave('template', name, description); await refresh(); setSaving(null); })} />
      </section>

      <section className="dg-library__section" aria-labelledby="dg-library-shapes">
        <h3 id="dg-library-shapes" className="dg-library__heading">My shapes</h3>
        <ItemList items={shapes} loading={items.isPending} failed={items.error} onRetry={() => { void items.refetch(); }}
          empty={words.length > 0 ? 'No saved shapes match.' : 'Select shapes and save them here to reuse them in any diagram.'}
          disabled={off} busy={busy} pageEmpty={pageEmpty} run={run} refresh={refresh} onInsert={onInsertItem} />
        <SaveForm kind="shape" open={saving === 'shape'} disabled={off || selectionCount === 0} label="Save selection as shape"
          onOpen={() => { setSaving('shape'); }} onClose={() => { setSaving(null); }}
          onSave={(name, description) => run('save', async () => { await onSave('shape', name, description); await refresh(); setSaving(null); })} />
      </section>

      <section className="dg-library__section" aria-labelledby="dg-library-icons">
        <h3 id="dg-library-icons" className="dg-library__heading">Microsoft icons</h3>
        {icons.isPending && <p className="dg-library__empty" role="status">Loading icons…</p>}
        {icons.error !== null && <p className="dg-library__error" role="alert">Could not load icons: {icons.error.message}{' '}
          <button type="button" className="dg-text-btn" onClick={() => { void icons.refetch(); }}>Retry</button></p>}
        {icons.data !== undefined && (words.length > 0 ? (
          iconHits.length === 0 ? <p className="dg-library__empty">No icons match.</p> : <>
            <ul className="dg-library__icons" aria-label="Matching icons">{iconHits.slice(0, MAX_ICON_RESULTS).map(iconButton)}</ul>
            {iconHits.length > MAX_ICON_RESULTS && <p className="dg-library__empty">Showing {MAX_ICON_RESULTS} of {iconHits.length}. Add words to narrow it down.</p>}
          </>
        ) : (
          <ul className="dg-library__groups">
            {groups.map(([name, list]) => (
              <li key={name}>
                <button type="button" className="dg-library__group" aria-expanded={openGroup === name}
                  onClick={() => { setOpenGroup(openGroup === name ? null : name); }}>
                  <span>{name}</span><span className="dg-library__count">{list.length}</span>
                </button>
                {openGroup === name && <ul className="dg-library__icons" aria-label={name}>{list.map(iconButton)}</ul>}
              </li>
            ))}
          </ul>
        ))}
        <p className="dg-popover__hint">For architecture diagrams, training and documentation. <a href="/diagram-icons/NOTICE.txt" target="_blank" rel="noreferrer">Sources and terms</a>.</p>
      </section>
    </div>
  );
}

function ItemList({ items, loading, failed, onRetry, empty, disabled, busy, pageEmpty, run, refresh, onInsert }: {
  items: DiagramLibraryItem[]; loading: boolean; failed: Error | null; onRetry: () => void; empty: string;
  disabled: boolean; busy: string | null; pageEmpty: boolean;
  run: (key: string, work: () => Promise<void>) => Promise<void>; refresh: () => Promise<void>;
  onInsert: (item: DiagramLibraryItem, newPage: boolean) => Promise<void>;
}): React.ReactElement {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  if (loading) return <p className="dg-library__empty" role="status">Loading…</p>;
  if (failed !== null) return <p className="dg-library__error" role="alert">Could not load the library: {failed.message} <button type="button" className="dg-text-btn" onClick={onRetry}>Retry</button></p>;
  if (items.length === 0) return <p className="dg-library__empty">{empty}</p>;
  return (
    <ul className="dg-library__items">
      {items.map(item => {
        const saved = item.source === 'saved';
        return (
          <li key={item.id} className="dg-library__item">
            <button type="button" className="dg-library__thumb" disabled={disabled} draggable={!disabled}
              title={`Add ${item.name}${item.kind === 'template' && !pageEmpty ? ' beside this page’s shapes' : ''} — or drag onto the sheet`}
              aria-label={`Add ${item.name}`}
              onDragStart={(e) => { e.dataTransfer.setData(LIBRARY_MIME, JSON.stringify({ type: 'item', id: item.id, name: item.name })); e.dataTransfer.effectAllowed = 'copy'; }}
              onClick={() => { void run(item.id, () => onInsert(item, false)); }}>
              {item.document !== undefined ? <Thumbnail doc={item.document} /> : <span className="dg-library__nothumb" />}
            </button>
            <div className="dg-library__body">
              {renaming === item.id ? (
                <input className="dg-layers__input" aria-label="Name" defaultValue={item.name} maxLength={MAX_NAME_CHARS} autoFocus
                  onFocus={(e) => { e.currentTarget.select(); }}
                  onBlur={(e) => {
                    const name = e.currentTarget.value.trim();
                    setRenaming(null);
                    if (name !== '' && name !== item.name) void run(item.id, async () => {
                      const r = await api.updateDiagramLibraryItem(item.id, { name });
                      if (!r.success) throw new Error(r.error.message);
                      await refresh();
                    });
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') e.currentTarget.blur();
                    else if (e.key === 'Escape') { e.currentTarget.value = item.name; e.currentTarget.blur(); }
                  }} />
              ) : <span className="dg-library__name" title={item.description || item.name}>{item.name}</span>}
              <span className="dg-library__meta">
                {saved ? '' : 'Exemplar · '}{item.shapes === 1 ? '1 shape' : `${item.shapes.toString()} shapes`}{busy === item.id ? ' · Adding…' : ''}
              </span>
              <div className="dg-library__actions">
                {item.kind === 'template' && <button type="button" className="dg-text-btn" disabled={disabled}
                  onClick={() => { void run(item.id, () => onInsert(item, true)); }}>New page</button>}
                {saved && <button type="button" className="dg-btn" disabled={disabled} aria-label={`Rename ${item.name}`} title="Rename"
                  onClick={() => { setRenaming(item.id); }}><Edit size={16} /></button>}
                {saved && (confirming === item.id ? (
                  <button type="button" className="dg-text-btn dg-library__confirm" disabled={disabled} autoFocus onBlur={() => { setConfirming(null); }}
                    onClick={() => { setConfirming(null); void run(item.id, async () => { await api.deleteDiagramLibraryItem(item.id); await refresh(); }); }}>Delete?</button>
                ) : (
                  <button type="button" className="dg-btn dg-btn--danger" disabled={disabled} aria-label={`Delete ${item.name}`} title="Delete from the library"
                    onClick={() => { setConfirming(item.id); }}><TrashCan size={16} /></button>
                ))}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function SaveForm({ kind, open, disabled, label, onOpen, onClose, onSave }: {
  kind: DiagramLibraryKind; open: boolean; disabled: boolean; label: string;
  onOpen: () => void; onClose: () => void; onSave: (name: string, description: string) => Promise<void>;
}): React.ReactElement {
  if (!open) return <button type="button" className="dg-text-btn dg-library__save" disabled={disabled} onClick={onOpen}><Add size={16} /> {label}</button>;
  return <SaveFields kind={kind} disabled={disabled} onClose={onClose} onSave={onSave} />;
}

function SaveFields({ kind, disabled, onClose, onSave }: {
  kind: DiagramLibraryKind; disabled: boolean; onClose: () => void; onSave: (name: string, description: string) => Promise<void>;
}): React.ReactElement {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  return (
    <form className="dg-library__form" onSubmit={(e) => { e.preventDefault(); if (name.trim() !== '') void onSave(name.trim(), description.trim()); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose(); }}>
      <label className="dg-properties__field">{kind === 'shape' ? 'Shape name' : 'Template name'}
        <input value={name} maxLength={MAX_NAME_CHARS} autoFocus required onChange={(e) => { setName(e.target.value); }} />
      </label>
      <label className="dg-properties__field">Description (optional)
        <textarea value={description} maxLength={2000} rows={2} onChange={(e) => { setDescription(e.target.value); }} />
      </label>
      <div className="dg-library__actions">
        <button type="submit" className="dg-text-btn" disabled={disabled || name.trim() === ''}>Save</button>
        <button type="button" className="dg-text-btn" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

/** A small outline of an item's shapes and connectors. */
function Thumbnail({ doc }: { doc: DiagramDocument }): React.ReactElement {
  const nodes = doc.nodes;
  if (nodes.length === 0) return <span className="dg-library__nothumb" />;
  const minX = Math.min(...nodes.map(n => n.x));
  const minY = Math.min(...nodes.map(n => n.y));
  const w = Math.max(1, Math.max(...nodes.map(n => n.x + n.width)) - minX);
  const h = Math.max(1, Math.max(...nodes.map(n => n.y + n.height)) - minY);
  const pad = Math.max(w, h) * 0.04;
  const byId = new Map(nodes.map(n => [n.id, n]));
  const stroke = Math.max(w, h) / 120;
  return (
    <svg viewBox={`${(minX - pad).toString()} ${(minY - pad).toString()} ${(w + pad * 2).toString()} ${(h + pad * 2).toString()}`} aria-hidden="true" focusable="false">
      {doc.edges.map(e => {
        const a = byId.get(e.sourceId); const b = byId.get(e.targetId);
        if (a === undefined || b === undefined) return null;
        return <line key={e.id} x1={a.x + a.width / 2} y1={a.y + a.height / 2} x2={b.x + b.width / 2} y2={b.y + b.height / 2} stroke="#8d8d8d" strokeWidth={stroke} />;
      })}
      {nodes.map(n => (
        <rect key={n.id} x={n.x} y={n.y} width={n.width} height={n.height} rx={stroke * 2}
          fill={n.kind === 'image' ? '#e0e0e0' : n.fill === 'none' || n.fill === 'transparent' ? 'none' : n.fill}
          stroke={n.stroke === 'none' ? '#c6c6c6' : n.stroke} strokeWidth={stroke} />
      ))}
    </svg>
  );
}
