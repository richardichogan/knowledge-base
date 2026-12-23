/**
 * CommandPalette — Cmd+K global search, actions and navigation overlay.
 *
 * Sections: Recent (empty query), Actions, Athena items (notes, projects,
 * sparks, diagrams, tasks, use cases, articles), Athena chats, library
 * sources, then Main and grouped Tools destinations.
 *
 * Opens on Cmd+K (Mac) / Ctrl+K (Win). Closes on Esc or backdrop click.
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { InlineLoading } from '@carbon/react';
import {
  Document, Notebook, ArrowRight, Chat, ChatLaunch, Idea, Folder, ChartNetwork, Task, Catalog, Launch, Time,
} from '@carbon/icons-react';
import { api } from '../services/api';
import { describeApiError, requireApiData } from '../services/apiError';
import { PRIMARY_DESTINATIONS, TOOL_GROUPS, type NavigationDestination } from '../navigation/destinations';
import { settingsLinkState, settingsView } from '../navigation/settings';
import { parseChatLaunch, useOpenChatLink } from '../chat/chatLinks';
import {
  PALETTE_KIND_LABELS, chatHref, isExternalHref, pushRecent, readRecent, type PaletteTarget,
} from './commandPaletteItems';

function kindIcon(kind: PaletteTarget['kind']): React.ReactNode {
  switch (kind) {
    case 'note': return <Notebook size={16} />;
    case 'project': return <Folder size={16} />;
    case 'spark': return <Idea size={16} />;
    case 'diagram': return <ChartNetwork size={16} />;
    case 'task': return <Task size={16} />;
    case 'usecase': return <Catalog size={16} />;
    case 'article': return <Launch size={16} />;
    case 'chat': return <Chat size={16} />;
    case 'source': return <Document size={16} />;
  }
}

function browserStorage(): Storage | undefined {
  try { return window.localStorage; } catch { return undefined; }
}

// ── Types ─────────────────────────────────────────────────────────────────────

interface PaletteItem {
  id: string;
  label: string;
  sublabel?: string;
  icon: React.ReactNode;
  action: () => void;
}

interface PaletteSection {
  title: string;
  items: PaletteItem[];
  error?: boolean;
}

// ── Component ─────────────────────────────────────────────────────────────────

interface Props {
  open: boolean;
  onClose: () => void;
  onNavigationAction?: ((item: NavigationDestination) => void) | undefined;
  onSparkCapture?: (() => void) | undefined;
  onAskAthena?: (() => void) | undefined;
}

export const CommandPalette: React.FC<Props> = props => props.open ? <OpenCommandPalette {...props} /> : null;

const OpenCommandPalette: React.FC<Props> = ({ open, onClose, onNavigationAction, onSparkCapture, onAskAthena }) => {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [recent, setRecent] = useState<PaletteTarget[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const openChatLink = useOpenChatLink();
  const location = useLocation();

  // Focus input when opened
  useEffect(() => {
    if (open) {
      const previousFocus = document.activeElement;
      const dialog = dialogRef.current;
      setQuery('');
      setActiveIndex(0);
      setRecent(readRecent(browserStorage()));
      dialog?.showModal();
      inputRef.current?.focus();
      return () => {
        dialog?.close();
        if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
      };
    }
  }, [open]);

  const term = query.trim();
  const searching = term.length >= 2;
  const needle = term.toLowerCase();
  const settled = term === debouncedQuery;
  const searchTerm = settled ? term : '';

  useEffect(() => {
    const timer = window.setTimeout(() => { setDebouncedQuery(term); }, 250);
    return () => { window.clearTimeout(timer); };
  }, [term]);

  // Changing the term or closing the palette detaches these abortable queries.
  const entityQuery = useQuery({
    queryKey: ['palette-entities', searchTerm],
    queryFn: async ({ signal }) => requireApiData(await api.getLinkTargets(searchTerm, undefined, undefined, undefined, signal)),
    enabled: open && searching && settled,
    staleTime: 10_000,
    retry: false,
  });
  const chatQuery = useQuery({
    queryKey: ['palette-chats', searchTerm],
    queryFn: async ({ signal }) => requireApiData(await api.searchChatSessions(searchTerm, signal)),
    enabled: open && searching && settled,
    staleTime: 10_000,
    retry: false,
  });
  const searchQuery = useQuery({
    queryKey: ['palette-search', searchTerm],
    queryFn: async ({ signal }) => requireApiData(await api.search({ q: searchTerm, pageSize: 8 }, signal)),
    enabled: open && searching && settled,
    staleTime: 10_000,
    retry: false,
  });
  const passageQuery = useQuery({
    queryKey: ['passage-search', searchTerm],
    queryFn: async ({ signal }) => requireApiData(await api.searchNotePassages(searchTerm, signal)),
    enabled: open && searching && settled,
    staleTime: 10_000,
    retry: false,
  });
  const fetching = searching && (!settled || entityQuery.isFetching || chatQuery.isFetching || searchQuery.isFetching || passageQuery.isFetching);

  const go = useCallback(
    (path: string) => {
      const [pathname, search] = path.split('?');
      if (parseChatLaunch(path, window.location.origin) !== null) openChatLink(path);
      else navigate(path, { state: pathname && settingsView(pathname, search) ? settingsLinkState(location) : undefined });
      onClose();
    },
    [navigate, onClose, location, openChatLink],
  );

  const openTarget = useCallback((target: PaletteTarget) => {
    setRecent(pushRecent(browserStorage(), target));
    if (isExternalHref(target.href)) {
      window.open(target.href, '_blank', 'noopener,noreferrer');
      onClose();
    } else {
      go(target.href);
    }
  }, [go, onClose]);

  const targetItem = (target: PaletteTarget, prefix: string): PaletteItem => ({
    id: `${prefix}-${target.kind}-${target.id}`,
    label: target.title,
    sublabel: PALETTE_KIND_LABELS[target.kind],
    icon: kindIcon(target.kind),
    action: () => { openTarget(target); },
  });

  // Build sections
  const sections: PaletteSection[] = [];

  if (!searching && recent.length > 0) {
    sections.push({ title: 'Recent', items: recent.map((target) => ({ ...targetItem(target, 'recent'), icon: <Time size={16} /> })) });
  }

  const actions: PaletteItem[] = [
    ...(onSparkCapture ? [{ id: 'action-spark', label: 'Capture a Spark', sublabel: 'Quick idea', icon: <Idea size={16} />,
      action: () => { onClose(); onSparkCapture(); } }] : []),
    { id: 'action-task', label: 'New task', sublabel: 'Opens the Add task form in Plan', icon: <Task size={16} />, action: () => { go('/plan?newTask=1'); } },
    ...(onAskAthena ? [{ id: 'action-athena', label: 'Ask Athena about this page', sublabel: 'Uses the current page', icon: <ChatLaunch size={16} />,
      action: () => { onClose(); onAskAthena(); } }] : []),
    { id: 'action-chat', label: 'Open Athena chats', sublabel: 'All conversations', icon: <Chat size={16} />, action: () => { go('/chat'); } },
    { id: 'action-think', label: 'Go to Think', sublabel: 'Notes and canvases', icon: <Notebook size={16} />, action: () => { go('/think'); } },
  ].filter((item) => !searching || item.label.toLowerCase().includes(needle));
  if (actions.length > 0) sections.push({ title: 'Actions', items: actions });

  if (searching && settled) {
    const passages = passageQuery.data?.items ?? [];
    if (passages.length > 0) {
      sections.push({ title: 'Tagged passages', items: passages.map(passage => ({
        id: `passage-${passage.noteId}-${passage.kind}-${passage.id}`,
        label: passage.text,
        sublabel: `${passage.label} · ${passage.noteTitle}`,
        icon: <Notebook size={16} />,
        action: () => { go(`/think?noteId=${encodeURIComponent(passage.noteId)}&passageId=${encodeURIComponent(passage.id)}`); },
      })) });
    }
    const entities = entityQuery.data ?? [];
    if (entities.length > 0) {
      sections.push({ title: 'Athena items', items: entities.map((item) => targetItem({ kind: item.type, id: item.id, title: item.title, href: item.href }, 'item')) });
    }
    const chats = chatQuery.data?.sessions ?? [];
    if (chats.length > 0) {
      sections.push({ title: 'Athena chats', items: chats.slice(0, 6).map((chat) =>
        targetItem({ kind: 'chat', id: chat.id, title: chat.title || 'Untitled chat', href: chatHref(chat.id) }, 'chat')) });
    }
    // Notes are covered by Athena items; library entries without a link cannot be opened.
    const sources = (searchQuery.data?.items ?? [])
      .filter((item) => item.source !== 'note' && typeof item.url === 'string' && item.url !== '');
    if (sources.length > 0) {
      sections.push({ title: 'Library', items: sources.map((item) => ({
        ...targetItem({ kind: 'source', id: item.id, title: item.title, href: item.url ?? '' }, 'source'),
        sublabel: item.source,
      })) });
    }
    for (const [label, result] of [
      ['Athena items', entityQuery], ['Athena chats', chatQuery], ['Library', searchQuery], ['Tagged passages', passageQuery],
    ] as const) {
      if (result.isError) {
        sections.push({
          title: `${label} search unavailable`,
          error: true,
          items: [{
            id: `retry-${label}`,
            label: result.isFetching ? `Retrying ${label} search...` : `Retry ${label} search`,
            sublabel: describeApiError(result.error),
            icon: <ArrowRight size={16} />,
            action: () => { if (!result.isFetching) void result.refetch(); },
          }],
        });
      }
    }
  }

  // Nav section — always shown, filtered by query
  for (const group of [{ label: 'Main', items: PRIMARY_DESTINATIONS }, ...TOOL_GROUPS]) {
    const items = group.items.filter((item) =>
      (item.path !== undefined || onNavigationAction !== undefined) &&
      (term === '' || item.label.toLowerCase().includes(needle)),
    ).map((item) => ({
      id: `nav-${item.id}`, label: item.label,
      ...(item.description ? { sublabel: item.description } : {}),
      icon: <item.icon size={16} />,
      action: () => {
        if (item.path) go(item.path);
        else { onNavigationAction?.(item); onClose(); }
      },
    }));
    if (items.length > 0) sections.push({ title: group.label === 'Main' ? 'Main' : `Tools / ${group.label}`, items });
  }

  // Flatten all items for keyboard nav
  const allItems = sections.flatMap((s) => s.items);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Tab') {
        const controls = [inputRef.current, ...Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
          .filter((control): control is HTMLInputElement | HTMLButtonElement => control !== null);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
        return;
      }
      if (e.key === 'Escape') { onClose(); return; }
      if (e.target !== inputRef.current) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, Math.min(i + 1, allItems.length - 1)));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        allItems[activeIndex]?.action();
      }
    },
    [allItems, activeIndex, onClose],
  );

  // Reset active index when results change
  useEffect(() => { setActiveIndex(0); }, [query]);
  useEffect(() => {
    setActiveIndex(index => Math.min(index, Math.max(0, allItems.length - 1)));
  }, [allItems.length]);

  // Scroll active item into view
  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-index="${activeIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (!open) return null;

  let globalIndex = 0;

  return (
    <dialog ref={dialogRef} className="cmd-backdrop" aria-label="Command palette"
      onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={onClose}>
      <div
        className="cmd-panel"
        onClick={(e) => { e.stopPropagation(); }}
        onKeyDown={handleKeyDown}
      >
        {/* Input */}
        <div className="cmd-input-row">
          <ArrowRight size={16} className="cmd-input-icon" />
          <input
            ref={inputRef}
            className="cmd-input"
            placeholder="Search notes, workstreams, tasks, chats… or run an action"
            value={query}
            onChange={(e) => { setQuery(e.target.value); }}
            aria-label="Command palette search"
          />
          {fetching && <InlineLoading className="cmd-loading" />}
          <kbd className="cmd-esc">esc</kbd>
        </div>

        {/* Results list */}
        <div className="cmd-list" ref={listRef}>
          {allItems.length === 0 && searching && !fetching && (
            <div className="cmd-empty">No results for &ldquo;{query}&rdquo;</div>
          )}
          {sections.map((section) => (
            <div key={section.title} className={`cmd-section${section.error ? ' cmd-section--error' : ''}`}
              role={section.error ? 'alert' : undefined}>
              <div className="cmd-section-title">{section.title}</div>
              {section.items.map((item) => {
                const idx = globalIndex++;
                return (
                  <button
                    key={item.id}
                    data-index={idx}
                    className={`cmd-item${activeIndex === idx ? ' cmd-item--active' : ''}`}
                    onClick={item.action}
                    onMouseEnter={() => { setActiveIndex(idx); }}
                  >
                    <span className="cmd-item-icon">{item.icon}</span>
                    <span className="cmd-item-label">{item.label}</span>
                    {item.sublabel !== undefined && (
                      <span className="cmd-item-sub">{item.sublabel}</span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* Footer hint */}
        <div className="cmd-footer">
          <span><kbd>↑↓</kbd> navigate</span>
          <span><kbd>↵</kbd> open</span>
          <span><kbd>esc</kbd> close</span>
        </div>
      </div>
    </dialog>
  );
};
