/**
 * Athena popup panel, opened from the floating launcher, ⌘J, a contextual item action or a chat link,
 * on pages without an embedded Athena panel (everywhere except Think and Library). A chat link shows it
 * over Think and Library too (`floatOverride`).
 *
 * By default the chat carries the current page's context (`pageContext`), one conversation per item.
 * A clean chat drops that context; chat links and history picks open as clean chats. History and
 * outputs (Outputs, Decisions, Screens) open inside the panel.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Close, Document, Time } from '@carbon/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { deferredView } from '../utils/deferredView';
import type { AthenaPageContext, ChatLaunch } from '../context/AthenaContext';
import { useAthenaContext } from '../context/AthenaContext';
import type { AIChatPageProps, FloatingChatView } from '../pages/AIChatPage';
import { FLOATING_CLEAN_CHAT_STORAGE_KEY } from '../chat/sessionLaunch';
import { AthenaNews } from './athena/AthenaNews';

// Keyed so a new chat link or a switch between the page and clean chat starts the chat afresh.
const AIChatPage = deferredView<AIChatPageProps & { mountKey: string }>('Athena', async () => {
  const { AIChatPage: Page } = await import('../pages/AIChatPage');
  return { default: ({ mountKey, ...props }) => <Page key={mountKey} {...props} /> };
});

/** Views Athena may have changed with her tools; refreshed when she finishes a reply. */
const REFRESH_KEYS = ['today', 'tasks', 'task-assistance', 'notes-list', 'podcast-prep', 'upcoming-meetings',
  'projects', 'project-cockpit', 'project-register', 'review-packets', 'review-packet', 'packet-candidates', 'project-changes',
  'project-progress-reviews', 'project-progress-review', 'publishing', 'discover', 'cfps', 'watchlists', 'watchlist-runs',
  'watchlist-companies', 'work-drafts'];

const CLEAN_KEY = 'kh-athena-float-clean';

// The panel unmounts on Think and Library, so remember which chat link it has already opened.
let appliedLaunchSequence = 0;
let launchSerial = 0;

function storedClean(): boolean {
  try { return localStorage.getItem(CLEAN_KEY) === '1'; } catch { return false; }
}

function storeClean(clean: boolean): void {
  try { if (clean) localStorage.setItem(CLEAN_KEY, '1'); else localStorage.removeItem(CLEAN_KEY); } catch { /* storage unavailable */ }
}

function forgetCleanChat(): void {
  try { localStorage.removeItem(FLOATING_CLEAN_CHAT_STORAGE_KEY); } catch { /* storage unavailable */ }
}

function shorten(text: string, length = 28): string {
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

interface FloatingAIChatProps {
  pageContext?: AthenaPageContext | undefined;
}

function athenaItemKey(context: AthenaPageContext): string {
  const area = context.type.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 40) || 'page';
  const id = (context.conversationId ?? context.id ?? 'area').replace(/\s+/g, '-').slice(0, 200);
  return `${area}:${id}`;
}

export const FloatingAIChat: React.FC<FloatingAIChatProps> = ({ pageContext }) => {
  const { request, clearAthenaRequest, launchSequence, floatOpen: open, setFloatOpen: setOpen, showNews, chatLaunch } = useAthenaContext();
  const [clean, setClean] = useState(storedClean);
  const [launch, setLaunch] = useState<ChatLaunch | undefined>(undefined);
  const [panelView, setPanelView] = useState<FloatingChatView>('chat');
  const [sessionTitle, setSessionTitle] = useState<string | null>(null);
  const [appliedLaunch, setAppliedLaunch] = useState(appliedLaunchSequence);
  const [appliedRequest, setAppliedRequest] = useState(request?.sequence ?? 0);
  // A chat link opens as a clean chat; negative sequences keep link launches distinct from history picks.
  if (chatLaunch !== null && chatLaunch.sequence > appliedLaunch) {
    setAppliedLaunch(chatLaunch.sequence);
    setClean(true);
    setLaunch({ ...chatLaunch, sequence: -chatLaunch.sequence });
    setSessionTitle(null);
    setPanelView(chatLaunch.output ? 'outputs' : 'chat');
  }
  // An item action ("Ask Athena about this") is about the page, so it returns to the page conversation.
  if (request !== null && request.sequence !== appliedRequest) {
    setAppliedRequest(request.sequence);
    setClean(false);
    setLaunch(undefined);
    setPanelView('chat');
  }
  useEffect(() => { storeClean(clean); }, [clean]);
  useEffect(() => { appliedLaunchSequence = Math.max(appliedLaunchSequence, appliedLaunch); }, [appliedLaunch]);
  // One conversation per selected item; with nothing selected, one per area (Today, Plan, Discover…).
  const itemKey = clean || pageContext === undefined ? undefined : athenaItemKey(pageContext);
  const lastLaunch = useRef(launchSequence);
  const panelRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const wasBusy = useRef(false);

  const focusComposer = useCallback((): (() => void) => {
    const frame = window.requestAnimationFrame(() => { panelRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus(); });
    return () => { window.cancelAnimationFrame(frame); };
  }, []);
  useEffect(() => {
    if (lastLaunch.current === launchSequence) return;
    lastLaunch.current = launchSequence;
    setOpen(true);
    return focusComposer();
  }, [launchSequence, setOpen, focusComposer]);
  useEffect(() => {
    if (request !== null) setOpen(true);
  }, [request, setOpen]);
  // Leaving for Think or Library unmounts this panel; the launcher must come back there.
  useEffect(() => () => { setOpen(false); }, [setOpen]);

  const close = useCallback((): void => { clearAthenaRequest(); showNews(null); setOpen(false); }, [clearAthenaRequest, showNews, setOpen]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'j') {
        event.preventDefault();
        if (open) close(); else setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [open, close, setOpen]);

  const handleBusyChange = useCallback((busy: boolean): void => {
    if (wasBusy.current && !busy) {
      for (const key of REFRESH_KEYS) void queryClient.invalidateQueries({ queryKey: [key] });
    }
    wasBusy.current = busy;
  }, [queryClient]);

  const startCleanChat = (): void => {
    forgetCleanChat();
    setLaunch(undefined);
    setSessionTitle(null);
    setPanelView('chat');
    setClean(true);
    focusComposer();
  };
  const backToPage = (): void => {
    setLaunch(undefined);
    setSessionTitle(null);
    setPanelView('chat');
    setClean(false);
    focusComposer();
  };
  const openSession = (id: string | null): void => {
    if (id === null) forgetCleanChat();
    setLaunch(id === null ? { sequence: ++launchSerial } : { session: id, sequence: ++launchSerial });
    setSessionTitle(null);
    setPanelView('chat');
    setClean(true);
  };
  const toggleView = (view: FloatingChatView): void => { setPanelView((current) => current === view ? 'chat' : view); };

  const cleanLabel = sessionTitle ?? 'Clean chat';
  const mountKey = `${clean ? 'clean' : 'page'}:${launch?.sequence ?? 0}`;

  return (
    <>
      {open && (
        <div ref={panelRef} className="ai-float-panel" role="dialog" aria-label="Athena">
          <div className="ai-float-panel__header">
            <span className="ai-float-panel__title">Athena</span>
            {clean ? (
              pageContext ? (
                <button type="button" className="ai-float-panel__context-badge ai-float-panel__context-badge--clean"
                  title={`${cleanLabel}. Back to the ${pageContext.title} conversation`}
                  aria-label={`${cleanLabel}. Back to the ${pageContext.title} conversation`} onClick={backToPage}>
                  {shorten(cleanLabel)}
                </button>
              ) : (
                <span className="ai-float-panel__context-badge ai-float-panel__context-badge--clean" title={cleanLabel}>{shorten(cleanLabel)}</span>
              )
            ) : pageContext && (
              <span className="ai-float-panel__context-badge" title={pageContext.title}>
                <span className="ai-float-panel__context-label">{shorten(pageContext.title)}</span>
                <button type="button" className="ai-float-panel__context-clear" aria-label="Use a clean chat without this page's context"
                  title="Use a clean chat without this page's context" onClick={startCleanChat}>
                  <Close size={12} />
                </button>
              </span>
            )}
            <span className="ai-float-panel__actions">
              <button type="button" className="ai-float-panel__icon-btn" aria-label="Chat history" title="Chat history"
                aria-pressed={panelView === 'history'} onClick={() => { toggleView('history'); }}>
                <Time size={16} />
              </button>
              <button type="button" className="ai-float-panel__icon-btn" aria-label="Outputs, decisions and screens" title="Outputs, decisions and screens"
                aria-pressed={panelView === 'outputs'} onClick={() => { toggleView('outputs'); }}>
                <Document size={16} />
              </button>
              <button type="button" className="ai-float-panel__close" aria-label="Close Athena" title="Close Athena (⌘J / Ctrl+J)" onClick={close}>
                <Close size={16} />
              </button>
            </span>
          </div>
          <AthenaNews />
          <div className="ai-float-panel__body">
            <AIChatPage mountKey={mountKey} compact floating clean={clean} launch={launch}
              panelView={panelView} onPanelViewChange={setPanelView}
              onSessionTitle={setSessionTitle} onOpenSession={openSession}
              pageContext={clean ? undefined : pageContext} itemKey={itemKey}
              promptRequest={clean ? undefined : request ?? undefined} onBusyChange={handleBusyChange} />
          </div>
        </div>
      )}
    </>
  );
};