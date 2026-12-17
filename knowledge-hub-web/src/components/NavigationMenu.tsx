import React, { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Checkmark } from '@carbon/icons-react';
import type { NavigationDestination, NavigationGroup } from '../navigation/destinations';
import { settingsLinkState, settingsView } from '../navigation/settings';
import { resumeWorkspacePath } from '../navigation/workspaceContinuity';

interface Props {
  id: string;
  label: string;
  groups: NavigationGroup[];
  selectedId?: string | undefined;
  attentionIds?: string[] | undefined;
  /** Rich badge (icon + count) for an item; falls back to the attention dot when it returns null. */
  renderBadge?: ((id: string) => React.ReactNode) | undefined;
  onAction: (item: NavigationDestination) => void;
  onClose: (restoreFocus: boolean) => void;
  triggerRef: React.RefObject<HTMLButtonElement>;
  initialFocus: 'first' | 'last';
}

export function NavigationMenu({ id, label, groups, selectedId, attentionIds = [], renderBadge, onAction, onClose, triggerRef, initialFocus }: Props): React.ReactElement {
  const location = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const items = ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
    (initialFocus === 'last' ? items?.[items.length - 1] : items?.[0])?.focus();
    const outside = (event: PointerEvent | FocusEvent): void => {
      if (event.target instanceof Node && !ref.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) onClose(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [initialFocus, onClose, triggerRef]);

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
      return;
    }
    if (event.key === ' ' && event.target instanceof HTMLAnchorElement) {
      event.preventDefault();
      event.target.click();
      return;
    }
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const index = items.findIndex((item) => item === document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }

  return <div ref={ref} className="kh-nav-menu"
    onKeyDown={onKeyDown} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== triggerRef.current) onClose(false);
    }}>
    <div id={id} role="menu" aria-label={label} aria-describedby={`${id}-build`}>
      {groups.map((group, index) => <div key={group.label} role="group" aria-labelledby={`${id}-group-${index}`} className="kh-nav-menu__group">
        <p id={`${id}-group-${index}`} className="kh-nav-menu__heading">{group.label}</p>
        {group.items.map((item) => {
          const Icon = item.icon;
          const selected = item.id === selectedId;
          const content = <><Icon size={20} /><span className="kh-nav-menu__text"><span>{item.label}</span>
            {item.description && <small>{item.description}</small>}</span>
            {selected && <Checkmark size={16} aria-hidden="true" />}
            {renderBadge?.(item.id) ?? (attentionIds.includes(item.id)
              && <span className="kh-nav-menu__attention" aria-label="Suggestions need review" />)}</>;
          const common = {
            role: 'menuitem', tabIndex: -1,
            className: `kh-nav-menu__item${selected ? ' kh-nav-menu__item--selected' : ''}`,
            'aria-current': selected ? 'page' as const : undefined,
            onClick: () => { onAction(item); },
          };
          const [pathname, search] = item.path?.split('?') ?? [];
          return item.path ? <Link key={item.id} to={resumeWorkspacePath(item.path)}
            state={pathname && settingsView(pathname, search) ? settingsLinkState(location) : undefined}
            {...common}>{content}</Link>
            : <button key={item.id} type="button" {...common}>{content}</button>;
        })}
      </div>)}
    </div>
    <p id={`${id}-build`} className="kh-nav-menu__build">Web build {__APP_BUILD_ID__}</p>
  </div>;
}
