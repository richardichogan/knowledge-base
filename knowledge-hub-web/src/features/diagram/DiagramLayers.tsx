import React, { useState } from 'react';
import { Add, Locked, TrashCan, Unlocked, View, ViewOff } from '@carbon/icons-react';
import type { DiagramLayer } from './diagramTypes';
import { MAX_LAYERS, MAX_PAGE_NAME_CHARS } from './diagramPages';

interface Props {
  layers: DiagramLayer[];
  activeId: string;
  counts: ReadonlyMap<string, number>;
  selectionCount: number;
  disabled?: boolean;
  onActivate: (id: string) => void;
  onAdd: () => void;
  onChange: (id: string, patch: Partial<Omit<DiagramLayer, 'id'>>) => void;
  onDelete: (id: string) => void;
  onMoveSelection: (id: string) => void;
}

/** Layers tab: show/hide and lock per layer, the active layer for new shapes, and moving the selection. */
export function DiagramLayers({ layers, activeId, counts, selectionCount, disabled = false, onActivate, onAdd, onChange, onDelete, onMoveSelection }: Props): React.ReactElement {
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <div className="dg-layers">
      <p className="dg-popover__hint">New shapes go on the active layer. Hidden layers are left out of exports and presentations; locked layers can’t be moved or edited.</p>
      <ul className="dg-layers__list" aria-label="Layers">
        {[...layers].reverse().map((layer) => {
          const active = layer.id === activeId;
          const count = counts.get(layer.id) ?? 0;
          return (
            <li key={layer.id} className={`dg-layers__row${active ? ' dg-layers__row--active' : ''}${layer.visible ? '' : ' dg-layers__row--hidden'}`}>
              <button type="button" className="dg-btn" aria-pressed={!layer.visible} disabled={disabled}
                aria-label={layer.visible ? `Hide ${layer.name}` : `Show ${layer.name}`} title={layer.visible ? 'Hide layer' : 'Show layer'}
                onClick={() => { onChange(layer.id, { visible: !layer.visible }); }}>{layer.visible ? <View size={16} /> : <ViewOff size={16} />}</button>
              <button type="button" className="dg-btn" aria-pressed={layer.locked} disabled={disabled}
                aria-label={layer.locked ? `Unlock ${layer.name}` : `Lock ${layer.name}`} title={layer.locked ? 'Unlock layer' : 'Lock layer'}
                onClick={() => { onChange(layer.id, { locked: !layer.locked }); }}>{layer.locked ? <Locked size={16} /> : <Unlocked size={16} />}</button>
              {renaming === layer.id ? (
                <input className="dg-layers__input" aria-label="Layer name" defaultValue={layer.name} maxLength={MAX_PAGE_NAME_CHARS} autoFocus
                  onFocus={(e) => { e.currentTarget.select(); }}
                  onBlur={(e) => { onChange(layer.id, { name: e.currentTarget.value }); setRenaming(null); }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') e.currentTarget.blur();
                    else if (e.key === 'Escape') { e.currentTarget.value = layer.name; e.currentTarget.blur(); }
                  }} />
              ) : (
                <button type="button" className="dg-layers__name" aria-pressed={active} disabled={disabled}
                  title={active ? 'Active layer — double-click to rename' : 'Make active — double-click to rename'}
                  onClick={() => { onActivate(layer.id); }} onDoubleClick={() => { setRenaming(layer.id); }}
                  onKeyDown={(e) => { if (e.key === 'F2') { e.preventDefault(); e.stopPropagation(); setRenaming(layer.id); } }}>
                  <span className="dg-layers__label">{layer.name}</span>
                  <span className="dg-layers__meta">{active ? 'Active · ' : ''}{count === 1 ? '1 shape' : `${count.toString()} shapes`}</span>
                </button>
              )}
              <button type="button" className="dg-btn dg-btn--danger" aria-label={`Delete ${layer.name}`} title="Delete layer (shapes move to the bottom layer)"
                disabled={disabled || layers.length <= 1} onClick={() => { onDelete(layer.id); }}><TrashCan size={16} /></button>
            </li>
          );
        })}
      </ul>
      <div className="dg-layers__actions">
        <button type="button" className="dg-text-btn" disabled={disabled || layers.length >= MAX_LAYERS} onClick={onAdd}><Add size={16} /> Add layer</button>
        <button type="button" className="dg-text-btn" disabled={disabled || selectionCount === 0} onClick={() => { onMoveSelection(activeId); }}
          title="Move the selected shapes to the active layer">Move selection here</button>
      </div>
    </div>
  );
}
