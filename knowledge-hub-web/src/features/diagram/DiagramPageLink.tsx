import React, { useEffect, useRef, useState } from 'react';
import { Link } from '@carbon/icons-react';
import type { DiagramPage } from './diagramTypes';

interface Props {
  pages: readonly DiagramPage[];
  /** The page every selected shape links to; null when none do or they differ. */
  linkedId: string | null;
  anyLinked: boolean;
  onPick: (pageId: string | null) => void;
}

/** Toolbar control that links the selected shapes to another page of the diagram. */
export function DiagramPageLink({ pages, linkedId, anyLinked, onPick }: Props): React.ReactElement {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e: PointerEvent): void => {
      if (!(e.target instanceof Node) || rootRef.current?.contains(e.target) !== true) setOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => { window.removeEventListener('pointerdown', close); };
  }, [open]);

  const label = linkedId !== null ? 'Page link (change or remove)' : 'Link to a page';
  return (
    <div className="dg-pagelink" ref={rootRef}>
      <button type="button" className={`dg-btn${anyLinked ? ' dg-btn--active' : ''}`} title={label} aria-label={label}
        aria-haspopup="menu" aria-expanded={open} aria-pressed={anyLinked} disabled={pages.length === 0}
        onClick={() => { setOpen(o => !o); }}>
        <Link size={16} />
      </button>
      {open && (
        <div className="dg-pagelink__menu" role="menu" aria-label="Link to page"
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }}>
          <span className="dg-pagelink__heading">Open this page when clicked</span>
          {pages.map((page, index) => (
            <button key={page.id} type="button" role="menuitemradio" aria-checked={page.id === linkedId} autoFocus={index === 0}
              className={`dg-pagelink__item${page.id === linkedId ? ' dg-pagelink__item--current' : ''}`}
              onClick={() => { setOpen(false); onPick(page.id); }}>{page.name}</button>
          ))}
          {anyLinked && (
            <button type="button" role="menuitem" className="dg-pagelink__item dg-pagelink__item--danger"
              onClick={() => { setOpen(false); onPick(null); }}>Remove link</button>
          )}
        </div>
      )}
    </div>
  );
}
