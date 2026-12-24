import React, { useEffect, useRef, useState } from 'react';
import { Add, OverflowMenuVertical } from '@carbon/icons-react';
import type { DiagramPage } from './diagramTypes';
import { MAX_PAGE_NAME_CHARS, MAX_PAGES } from './diagramPages';

interface Props {
  pages: DiagramPage[];
  currentId: string;
  disabled?: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, delta: -1 | 1) => void;
}

/** The page strip under the diagram sheet: switch, add, rename (double-click), and a menu per page. */
export function DiagramPageTabs({ pages, currentId, disabled = false, onSelect, onAdd, onRename, onDuplicate, onDelete, onMove }: Props): React.ReactElement {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menuFor, setMenuForState] = useState<string | null>(null);
  const [menuX, setMenuX] = useState(0);
  const stripRef = useRef<HTMLDivElement>(null);
  const menuIndex = menuFor === null ? -1 : pages.findIndex(p => p.id === menuFor);
  const menuPage = menuIndex < 0 ? undefined : pages[menuIndex];

  useEffect(() => {
    if (menuFor === null) return undefined;
    const close = (e: PointerEvent): void => {
      if (!(e.target instanceof Element) || e.target.closest('.dg-pages__menu, .dg-pages__more') === null) setMenuForState(null);
    };
    window.addEventListener('pointerdown', close);
    return () => { window.removeEventListener('pointerdown', close); };
  }, [menuFor]);

  const focusTab = (id: string): void => {
    stripRef.current?.querySelector<HTMLButtonElement>(`[data-page="${CSS.escape(id)}"]`)?.focus();
  };

  const menuLeft = (id: string): number => {
    const strip = stripRef.current;
    const tab = strip?.querySelector(`[data-page="${CSS.escape(id)}"]`);
    if (strip == null || tab == null) return 0;
    return Math.max(0, tab.getBoundingClientRect().left - strip.getBoundingClientRect().left);
  };
  const setMenuFor = (id: string | null): void => { if (id !== null) setMenuX(menuLeft(id)); setMenuForState(id); };

  const onTabKey = (e: React.KeyboardEvent, index: number): void => {
    const page = pages[index]!;
    const go = (to: number): void => { const p = pages[to]; if (p !== undefined) { onSelect(p.id); focusTab(p.id); } };
    if (['ArrowRight', 'ArrowLeft', 'Home', 'End', 'F2', 'Delete', 'Backspace'].includes(e.key)) e.stopPropagation();
    if (e.key === 'ArrowRight') { e.preventDefault(); if (e.altKey) onMove(page.id, 1); else go(index + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (e.altKey) onMove(page.id, -1); else go(index - 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(pages.length - 1); }
    else if (e.key === 'F2') { e.preventDefault(); setRenaming(page.id); }
    else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); setMenuFor(page.id); }
  };

  return (
    <div className="dg-pages" ref={stripRef}>
      <div className="dg-pages__tabs" role="tablist" aria-label="Pages">
        {pages.map((page, index) => {
          const current = page.id === currentId;
          return (
            <div key={page.id} className={`dg-pages__tab${current ? ' dg-pages__tab--current' : ''}`}>
              {renaming === page.id ? (
                <input
                  className="dg-pages__input" aria-label="Page name" defaultValue={page.name} maxLength={MAX_PAGE_NAME_CHARS} autoFocus
                  onFocus={(e) => { e.currentTarget.select(); }}
                  onBlur={(e) => { onRename(page.id, e.currentTarget.value); setRenaming(null); }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') e.currentTarget.blur();
                    else if (e.key === 'Escape') { e.currentTarget.value = page.name; e.currentTarget.blur(); }
                  }}
                />
              ) : (
                <button
                  type="button" role="tab" aria-selected={current} tabIndex={current ? 0 : -1} data-page={page.id}
                  className="dg-pages__label" disabled={disabled} title={`${page.name} — double-click to rename`}
                  onClick={() => { onSelect(page.id); }}
                  onDoubleClick={() => { setRenaming(page.id); }}
                  onContextMenu={(e) => { e.preventDefault(); onSelect(page.id); setMenuFor(page.id); }}
                  onKeyDown={(e) => { onTabKey(e, index); }}
                >{page.name}</button>
              )}
              {current && renaming !== page.id && (
                <button type="button" className="dg-pages__more" aria-label={`${page.name} options`} aria-haspopup="menu" aria-expanded={menuFor === page.id}
                  disabled={disabled} onClick={() => { setMenuFor(menuFor === page.id ? null : page.id); }}><OverflowMenuVertical size={14} /></button>
              )}
            </div>
          );
        })}
      </div>
      <button type="button" className="dg-pages__add" aria-label="Add page" title="Add page"
        disabled={disabled || pages.length >= MAX_PAGES} onClick={onAdd}><Add size={16} /></button>
      {menuPage !== undefined && (
        <div className="dg-pages__menu" role="menu" aria-label={`${menuPage.name} options`} style={{ left: menuX }}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setMenuFor(null); focusTab(menuPage.id); } }}>
          <MenuItem label="Rename" autoFocus onClick={() => { setMenuFor(null); setRenaming(menuPage.id); }} />
          <MenuItem label="Duplicate" disabled={pages.length >= MAX_PAGES} onClick={() => { setMenuFor(null); onDuplicate(menuPage.id); }} />
          <MenuItem label="Move left" disabled={menuIndex === 0} onClick={() => { setMenuFor(null); onMove(menuPage.id, -1); }} />
          <MenuItem label="Move right" disabled={menuIndex === pages.length - 1} onClick={() => { setMenuFor(null); onMove(menuPage.id, 1); }} />
          <MenuItem label="Delete page" danger disabled={pages.length <= 1} onClick={() => { setMenuFor(null); onDelete(menuPage.id); }} />
        </div>
      )}
    </div>
  );
}

function MenuItem({ label, onClick, disabled = false, danger = false, autoFocus = false }: {
  label: string; onClick: () => void; disabled?: boolean; danger?: boolean; autoFocus?: boolean;
}): React.ReactElement {
  return (
    <button type="button" role="menuitem" className={`dg-pages__item${danger ? ' dg-pages__item--danger' : ''}`}
      disabled={disabled} autoFocus={autoFocus} onClick={onClick}>{label}</button>
  );
}
