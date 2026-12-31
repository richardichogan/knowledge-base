/**
 * DiscoverPage — AI-curated inbound article feed + CFP speaking opportunities.
 *
 * Athena reads its feeds (managed under Sources) first, then shows a short "since you
 * last looked" briefing, a few standouts, the other relevant items, and the full ranked list. Cards
 * carry the judgement and why it was picked; production actions live in Explore.
 * Primary views: For you · Saved. Secondary: Shelved · Blog · Published · Archived · CFPs · Inbox.
 *
 * CFPs (Calls for Papers) appear in their own tab — scored, sorted by deadline.
 */

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { usePageTitle } from '../navigation/PageTitle';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { InlineLoading } from '@carbon/react';
import { Bookmark, Archive, Renew, Launch, ArrowRight, Checkmark, Microphone } from '@carbon/icons-react';
import { api } from '../services/api';
import { requireApiData, requireApiSuccess } from '../services/apiError';
import { DataNotice } from '../components/DataNotice';
import { PageHeader } from '../components/PageHeader';
import { ReviewWorkspace, ReviewItem } from '../components/ReviewWorkspace';
import type { DiscoverItem, DiscoverWorkflowState, CfpItem, CfpWorkflowState } from '../services/api';
import { DiscoverExplore } from '../components/discover/DiscoverExplore';
import { DiscoverWatchlists } from '../components/discover/DiscoverWatchlists';
import { DiscoverInterests } from '../components/discover/DiscoverInterests';
import { DiscoverPublishing } from '../components/discover/DiscoverPublishing';
import { BAND_LABEL, buildBriefing, readSinceLastLooked, relevanceBand } from '../features/discover/discoverInsights';
import { DiscoverSources } from '../components/discover/DiscoverSources';
import { useFlatTags } from '../hooks/useTaxonomy';
import { IdentityChip, ctxTags, identitiesFor, useIdentity } from '../identity';
import { BlogPublishModal } from '../components/discover/BlogPublishModal';
import { LinkedInDraftModal } from '../components/discover/LinkedInDraftModal';
import { EmailInbox } from '../components/discover/EmailInbox';
import { DEFAULT_DISCOVER_VIEW, DISCOVER_PREFERENCES_KEY, parseWorkspaceView, type DiscoverPreferences, type DiscoverTab } from '../utils/savedViews';
import { usePersistedText } from '../hooks/usePersistedState';
import { listShortcut, moveListFocus } from '../hooks/listKeyboard';

// ── Config ────────────────────────────────────────────────────────────────────

type ActiveTab = DiscoverTab;

interface TabDef {
  key: ActiveTab;
  label: string;
}

const PRIMARY_TABS: TabDef[] = [
  { key: 'to-review',  label: 'For you' },
  { key: 'saved',      label: 'Saved' },
  { key: 'parking-lot', label: 'Parking lot' },
  { key: 'watchlists', label: 'Watchlists' },
];

const MORE_TABS: TabDef[] = [
  { key: 'shelved',    label: 'Shelved' },
  { key: 'blog',       label: 'Planned for blog' },
  { key: 'published',  label: 'Published' },
  { key: 'archived',   label: 'Archived' },
  { key: 'cfps',       label: 'CFPs' },
  { key: 'inbox',      label: 'Inbox' },
];

const STATE_TABS: TabDef[] = [...PRIMARY_TABS, ...MORE_TABS];

const RETENTION_GUIDANCE: Partial<Record<ActiveTab, string>> = {
  saved: 'Saved articles stay here; automatic age-based archiving skips them.',
  shelved: 'Some low-scoring articles are set aside from For you and remain searchable by Athena.',
  archived: 'Dismissed articles and unacted articles aged out after 7 days if low-scoring, or 14 days otherwise.',
};

function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function scoreLabel(score: number | null): string {
  if (score === null) return 'Unscored';
  return `${Math.round(score * 100)}% relevant`;
}

// ── CFP helpers ───────────────────────────────────────────────────────────────

function formatDateRange(start: string | null, end: string | null): string {
  if (!start) return 'Dates TBC';
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return end ? `${fmt(start)} – ${fmt(end)}` : fmt(start);
}

function deadlineInfo(iso: string): { label: string; urgent: boolean } {
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  const label = days <= 0
    ? 'Deadline passed'
    : `Closes ${new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} · ${days}d remaining`;
  return { label, urgent: days > 0 && days < 14 };
}

// ── CFP card component ────────────────────────────────────────────────────────

interface CfpCardProps {
  item: CfpItem;
  onStateChange: (id: string, state: CfpWorkflowState) => void;
  isUpdating: boolean;
}

const CfpCard: React.FC<CfpCardProps> = ({ item, onStateChange, isUpdating }) => {
  const deadline = deadlineInfo(item.cfpDeadline);
  const isToReview  = item.workflowState === 'to_review';
  const isSaved     = item.workflowState === 'saved';
  const isSubmitted = item.workflowState === 'submitted';

  return (
    <div className={`dc-card dc-card--cfp${isUpdating ? ' dc-card--updating' : ''}`}>
      <div className="dc-card-meta">
        <Microphone size={12} className="dc-cfp-icon" />
        <span className="dc-card-source">Speaking Opportunity</span>
        <span className="dc-card-dot">·</span>
        <span className="dc-card-source">{item.isVirtual ? 'Virtual' : (item.location ?? 'Location TBC')}</span>
        {item.relevanceScore !== null && (
          <span className="dc-relevance-badge">{scoreLabel(item.relevanceScore)}</span>
        )}
      </div>

      <div className="dc-card-title-row">
        <span className="dc-card-title">{item.conferenceName}</span>
        {item.eventUri !== null && (
          <a href={item.eventUri} target="_blank" rel="noreferrer" className="dc-card-ext-link" title="Conference website">
            <Launch size={14} />
          </a>
        )}
      </div>

      <div className="dc-cfp-dates">
        <span className="dc-cfp-event-dates">{formatDateRange(item.eventStart, item.eventEnd)}</span>
        <span className={`dc-cfp-deadline${deadline.urgent ? ' dc-cfp-deadline--urgent' : ''}`}>
          {deadline.label}
        </span>
      </div>

      {item.relevanceReason !== null && (
        <p className="dc-card-explanation">{item.relevanceReason}</p>
      )}

      <div className="dc-card-actions">
        {item.cfpUri && (
          <a href={item.cfpUri} target="_blank" rel="noreferrer" className="dc-action dc-action--ext">
            <Launch size={14} /> Submit
          </a>
        )}
        {isToReview && (
          <>
            <button className="dc-action dc-action--save" disabled={isUpdating}
              onClick={() => { onStateChange(item.id, 'saved'); }}>
              <Bookmark size={14} /> Save
            </button>
            <button className="dc-action dc-action--blog" disabled={isUpdating}
              onClick={() => { onStateChange(item.id, 'submitted'); }}>
              <Checkmark size={14} /> Submitted
            </button>
            <button className="dc-action dc-action--archive" disabled={isUpdating}
              onClick={() => { onStateChange(item.id, 'archived'); }}>
              <Archive size={14} /> Archive
            </button>
          </>
        )}
        {isSaved && (
          <>
            <button className="dc-action dc-action--blog" disabled={isUpdating}
              onClick={() => { onStateChange(item.id, 'submitted'); }}>
              <Checkmark size={14} /> Submitted
            </button>
            <button className="dc-action dc-action--archive" disabled={isUpdating}
              onClick={() => { onStateChange(item.id, 'archived'); }}>
              <Archive size={14} /> Archive
            </button>
            <button className="dc-action dc-action--restore" disabled={isUpdating}
              onClick={() => { onStateChange(item.id, 'to_review'); }}>
              <Renew size={14} /> Back
            </button>
          </>
        )}
        {isSubmitted && (
          <button className="dc-action dc-action--restore" disabled={isUpdating}
            onClick={() => { onStateChange(item.id, 'to_review'); }}>
            <Renew size={14} /> Unsubmit
          </button>
        )}
        {item.workflowState === 'archived' && (
          <button className="dc-action dc-action--restore" disabled={isUpdating}
            onClick={() => { onStateChange(item.id, 'to_review'); }}>
            <ArrowRight size={14} /> Restore
          </button>
        )}
      </div>
    </div>
  );
};

const PublishedUrlEditor: React.FC<{ item: DiscoverItem }> = ({ item }) => {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(item.publishedUrl ?? '');
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savePending = useRef(false);

  const mutation = useMutation({
    mutationFn: async (url: string | null) => requireApiData(await api.updateDiscoverPublishedUrl(item.id, url)),
    onSuccess: () => {
      setSaved(true);
      setError(null);
      setTimeout(() => setSaved(false), 2000);
      void queryClient.invalidateQueries({ queryKey: ['discover'] });
    },
    onError: (err: unknown) => {
      setError(err instanceof Error ? err.message : 'Save failed');
    },
    onSettled: () => { savePending.current = false; },
  });

  return (
    <div className="dc-published-url-editor">
      <label className="dc-published-url-label" htmlFor={`pub-url-${item.id}`}>
        Your blog post URL
      </label>
      <div className="dc-published-url-row">
        <input
          id={`pub-url-${item.id}`}
          className="dc-published-url-input"
          type="url"
          placeholder="https://yourblog.com/post…"
          value={value}
          disabled={mutation.isPending}
          onChange={(e) => { setValue(e.target.value); setSaved(false); }}
        />
        <button
          className={`dc-published-url-save${saved ? ' dc-published-url-save--ok' : ''}`}
          onClick={() => {
            if (savePending.current) return;
            savePending.current = true;
            setError(null);
            mutation.mutate(value.trim() || null);
          }}
          disabled={mutation.isPending}
        >
          {saved ? <Checkmark size={14} /> : 'Save'}
        </button>
      </div>
      {item.publishedUrl !== null && value === item.publishedUrl && (
        <a
          href={item.publishedUrl}
          target="_blank"
          rel="noreferrer"
          className="dc-published-url-link"
        >
          <Launch size={12} /> View post
        </a>
      )}
      {error !== null && <span className="dc-published-url-error">{error}</span>}
    </div>
  );
};

// ── Card component ────────────────────────────────────────────────────────────

interface CardProps {
  selected?: boolean;
  onSelect?: (id: string, selected: boolean) => void;
  active?: boolean;
  item: DiscoverItem;
  onStateChange: (id: string, state: DiscoverWorkflowState) => void;
  isUpdating: boolean;
  onActivate?: (item: DiscoverItem) => void;
  onExplore: (item: DiscoverItem) => void;
}

/**
 * One discovery, reduced to the decision: what it is, Athena's judgement,
 * why it was picked, and save / dismiss / explore. Production actions live
 * in the Explore panel.
 */
const DiscoverCard: React.FC<CardProps> = ({ item, onStateChange, isUpdating, onActivate, onExplore, selected, onSelect, active }) => {
  const state = item.workflowState;
  const identity = useIdentity();
  const taxonomyTags = identitiesFor(identity, item.taxonomyTagIds ?? []);
  const ctx = ctxTags(taxonomyTags);
  const band = relevanceBand(item);
  const verdict = item.platform?.trim() || (band ? BAND_LABEL[band] : null);
  const stop = (e: React.SyntheticEvent): void => { e.stopPropagation(); };

  return (
    <div
      className={`dc-card${isUpdating ? ' dc-card--updating' : ''}${active ? ' dc-card--active' : ''}`}
      role="article"
      aria-label={item.title}
      aria-current={active ? 'true' : undefined}
      tabIndex={0}
      onClick={() => { onActivate?.(item); }}
      onFocus={(event) => { if (event.target === event.currentTarget) onActivate?.(item); }}
      onKeyDown={(e) => {
        const key = listShortcut(e);
        if (e.target === e.currentTarget && !isUpdating && ['s', 'a', 'o'].includes(key ?? '')) {
          e.preventDefault();
          if (key === 'o') onExplore(item);
          if (key !== 'o' && !['published', 'blog'].includes(state)) {
            const cards = [...(e.currentTarget.closest('[role="main"]')?.querySelectorAll<HTMLElement>('.dc-card[role="article"]') ?? [])];
            const index = cards.indexOf(e.currentTarget);
            (cards[index + 1] ?? cards[index - 1])?.focus({ preventScroll: true });
          }
          if (key === 's' && !['published', 'blog'].includes(state)) onStateChange(item.id, 'saved');
          if (key === 'a' && !['published', 'blog'].includes(state)) onStateChange(item.id, 'archived');
          return;
        }
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onExplore(item);
      }}
      data-ctx-title={item.title}
      data-ctx-body={[!item.contentBasis && item.description ? `Publisher summary (${item.publisherSummaryOrigin ?? 'feed'}; not a full article read): ${item.description}` : '', item.relevanceExplanation ? `Athena assessment: ${item.relevanceExplanation}` : ''].filter(Boolean).join('\n') || undefined}
      data-ctx-source={item.sourceTitle ?? undefined}
      data-ctx-url={item.url ?? undefined}
      data-ctx-type="hub_ref"
      data-ctx-ref-id={item.id}
      data-ctx-ref-type="discover_item"
      {...(ctx !== undefined ? { 'data-ctx-tags': ctx } : {})}
    >
      <div className="dc-card-meta">
        {onSelect && !['published', 'blog'].includes(state) && <label className="kh-triage-select" onClick={stop} onKeyDown={stop}>
          <input type="checkbox" checked={selected ?? false} disabled={isUpdating}
            aria-label={`Select ${item.title}`} onChange={event => { onSelect(item.id, event.target.checked); }} />
          <span>Select</span>
        </label>}
        <span className="dc-card-source">{item.sourceTitle}</span>
        <span className="dc-card-date">{formatDate(item.publishedAt)}</span>
        {item.parking && <span className="dc-card-parked">
          Parked: {[item.parking.newsletter ? 'Newsletter' : '', item.parking.podcast ? 'Podcast' : ''].filter(Boolean).join(' + ')}
        </span>}
      </div>
      <div className="dc-card-title-row">
        <h3 className="dc-card-title">{item.title}</h3>
      </div>

      {(item.alreadyCovered ?? 0) > 0 && item.coveredBy !== null && item.coveredBy !== undefined && (
        <p className="dc-card-covered" title="Athena found one of your own pieces on this">
          {item.alreadyCovered === 2 ? 'You’ve already covered this' : 'Related to something you’ve written'}: <em>{item.coveredBy}</em>
        </p>
      )}
      {state === 'shelved' && item.shelvedAt !== null && item.shelvedAt !== undefined && (
        <p className="dc-card-shelved">
          Shelved {formatDate(item.shelvedAt)} — {item.shelvedReason === 'low' ? 'scored low' : 'unactioned too long'}; still searchable by Athena
        </p>
      )}
      <div className="dc-card-footer" onClick={stop} onKeyDown={stop}>
        {taxonomyTags.length > 0 && (
          <div className="dc-card-tags kh-chip-row">
            {taxonomyTags.map((t) => <IdentityChip key={t.tagId} identity={t} />)}
          </div>
        )}
        {verdict && <span className="dc-card-verdict">{verdict}</span>}
      </div>
    </div>
  );
};

// ── Page ──────────────────────────────────────────────────────────────────────

export const DiscoverPage: React.FC = () => {
  const location = useLocation();
  const linkedWatchlist = useMemo(() => new URLSearchParams(location.search).get('watchlistId'), [location.search]);
  const [restored] = useState(() => {
    try {
      const raw = localStorage.getItem(DISCOVER_PREFERENCES_KEY);
      const view = raw === null ? { ...DEFAULT_DISCOVER_VIEW } : parseWorkspaceView(JSON.parse(raw) as unknown);
      if (view.kind !== 'discover') throw new Error('Invalid Discovery preferences.');
      return { view, error: null };
    } catch (error) {
      console.warn('[Discover] Could not restore device-local view.', error);
      return { view: { ...DEFAULT_DISCOVER_VIEW }, error };
    }
  });
  const [preferenceError, setPreferenceError] = useState<unknown>(restored.error);
  const [activeTab, setActiveTab] = useState<ActiveTab>(linkedWatchlist ? 'watchlists' : restored.view.tab);
  const [previousWatchlist, setPreviousWatchlist] = useState(linkedWatchlist);
  if (previousWatchlist !== linkedWatchlist) {
    setPreviousWatchlist(linkedWatchlist);
    if (linkedWatchlist) setActiveTab('watchlists');
  }
  usePageTitle({ view: STATE_TABS.find((tab) => tab.key === activeTab)?.label });
  const [updatingIds, setUpdatingIds] = useState<Set<string>>(new Set());
  const updatingIdsRef = useRef(new Set<string>());
  const [savedPage, setSavedPage] = usePersistedText('kh-discover-page', '1');
  const page = Math.max(1, Math.min(10000, Number(savedPage) || 1));
  const setPage = useCallback((next: number): void => { setSavedPage(String(next)); }, [setSavedPage]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchMessage, setBatchMessage] = useState('');
  const selectItem = (id: string, selected: boolean): void => {
    setSelectedIds(previous => { const next = new Set(previous); if (selected) next.add(id); else next.delete(id); return next; });
  };
  const [selectionSource, setSelectionSource] = useState({ activeTab, page });
  if (selectionSource.activeTab !== activeTab || selectionSource.page !== page) {
    setSelectionSource({ activeTab, page });
    setSelectedIds(new Set());
    setBatchMessage('');
  }
  // Opened from a link to one article (Today's posting picks): that article is the one shown behind its dialog,
  // not whichever happens to be first in the list.
  const [linkedItemId] = useState(() => new URLSearchParams(window.location.search).get('socialDraft'));
  const [activeItemId, setActiveItemId] = useState<string | null>(linkedItemId);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [blogItem, setBlogItem] = useState<{ id: string; title: string; length?: 'short' | 'long' } | null>(null);
  const [linkedInItem, setLinkedInItem] = useState<{ id: string; title: string; format?: 'linkedin' | 'short' } | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('socialDraft');
    return id ? { id, title: params.get('title') ?? 'Discover article', format: params.get('format') === 'short' ? 'short' : 'linkedin' } : null;
  });
  const clearSocialDraftQuery = useCallback((): void => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('socialDraft')) return;
    ['socialDraft', 'format', 'title'].forEach(key => { url.searchParams.delete(key); });
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
  useEffect(() => {
    clearSocialDraftQuery();
  }, [clearSocialDraftQuery]);
  function closeSocialDraft(): void {
    setLinkedInItem(null);
    clearSocialDraftQuery();
  }
  const [since] = useState(() => readSinceLastLooked());
  const flatTags = useFlatTags();
  const queryClient = useQueryClient();

  const PAGE_SIZE = 25;

  const isInbox = activeTab === 'inbox';
  const isWatchlists = activeTab === 'watchlists';
  const isParking = activeTab === 'parking-lot';
  const isForYou = activeTab === 'to-review';
  const [interestsOpen, setInterestsOpen] = useState(false);
  const [publishingOpen, setPublishingOpen] = useState(() => new URLSearchParams(window.location.search).get('publishing') === '1');
  const isCfps  = activeTab === 'cfps';
  const workflowState = isInbox || isParking ? 'to-review' : activeTab as DiscoverWorkflowState;

  useEffect(() => {
    try {
      const preferences: DiscoverPreferences = { ...DEFAULT_DISCOVER_VIEW, tab: activeTab };
      localStorage.setItem(DISCOVER_PREFERENCES_KEY, JSON.stringify(parseWorkspaceView(preferences)));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- report failure to persist the selected view
    } catch (error) { console.warn('[Discover] View could not be remembered.', error); setPreferenceError(error); }
  }, [activeTab]);

  function handleTabChange(tab: ActiveTab): void {
    setActiveTab(tab);
    setPage(1);
  }

  const feedQuery = useQuery({
    queryKey: ['discover', isParking ? 'parking-lot' : workflowState, page],
    queryFn: async () => requireApiSuccess(await (isParking ? api.getDiscoverParkingLot(page, PAGE_SIZE)
      : api.getDiscoverFeed(workflowState, undefined, page, PAGE_SIZE, undefined, 'weighted'))),
    enabled: !isInbox && !isCfps && !isWatchlists,
    staleTime: 60_000,
  });

  const linkedItemQuery = useQuery({
    queryKey: ['discover', 'linked-item', linkedItemId],
    queryFn: async () => requireApiSuccess(await api.getDiscoverItem(linkedItemId ?? '')),
    enabled: linkedItemId !== null,
    staleTime: 60_000,
  });

  const cfpQuery = useQuery({
    queryKey: ['cfps', 'to_review'],
    queryFn: async () => requireApiSuccess(await api.getCfpItems('to_review')),
    staleTime: 60_000,
    enabled: isCfps,
  });

  const emailQuery = useQuery({
    queryKey: ['discover-emails'],
    queryFn: async () => requireApiSuccess(await api.getTimeline({ source: 'email', pageSize: 50 })),
    staleTime: 60_000,
    enabled: isInbox,
  });

  const briefingQuery = useQuery({
    queryKey: ['discover', 'briefing', 'to-review'],
    queryFn: async () => requireApiSuccess(await api.getDiscoverFeed('to-review', undefined, 1, 100, undefined, 'weighted')),
    staleTime: 60_000,
    enabled: isForYou,
  });

  const workflowMutation = useMutation({
    mutationFn: async ({ id, state }: { id: string; state: DiscoverWorkflowState }) =>
      requireApiData(await api.updateDiscoverWorkflow(id, state)),
    onMutate: ({ id }) => {
      setUpdatingIds((prev) => new Set([...prev, id]));
    },
    onSettled: (_data, _err, { id }) => {
      updatingIdsRef.current.delete(id);
      setUpdatingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      void queryClient.invalidateQueries({ queryKey: ['discover'] });
    },
  });

  const cfpMutation = useMutation({
    mutationFn: async ({ id, state }: { id: string; state: CfpWorkflowState }) =>
      requireApiData(await api.updateCfpState(id, state)),
    onMutate: ({ id }) => { setUpdatingIds((prev) => new Set([...prev, id])); },
    onSettled: (_data, _err, { id }) => {
      updatingIdsRef.current.delete(id);
      setUpdatingIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
      void queryClient.invalidateQueries({ queryKey: ['cfps'] });
    },
  });

  const handleStateChange = useCallback(
    (id: string, state: DiscoverWorkflowState) => {
      if (updatingIdsRef.current.has(id)) return;
      updatingIdsRef.current.add(id);
      workflowMutation.mutate({ id, state });
    },
    [workflowMutation],
  );
  async function changeSelection(state: 'saved' | 'archived'): Promise<void> {
    if (batchBusy) return;
    setBatchBusy(true); setBatchMessage('');
    let completed = 0;
    const errors: string[] = [];
    for (const id of selectedIds) {
      if (updatingIdsRef.current.has(id)) { errors.push('An item was already being updated.'); continue; }
      updatingIdsRef.current.add(id);
      try {
        await workflowMutation.mutateAsync({ id, state });
        completed += 1;
        selectItem(id, false);
      } catch (error) { errors.push(error instanceof Error ? error.message : 'An item could not be updated.'); }
    }
    setBatchMessage(`${completed} item${completed === 1 ? '' : 's'} ${state}.${errors.length ? ` ${errors.length} failed: ${errors[0]} Failed items remain selected.` : ''}`);
    setBatchBusy(false);
  }

  const handleCfpStateChange = useCallback(
    (id: string, state: CfpWorkflowState) => {
      if (updatingIdsRef.current.has(id)) return;
      updatingIdsRef.current.add(id);
      cfpMutation.mutate({ id, state });
    },
    [cfpMutation],
  );

  const briefing = useMemo(() => {
    if (!isForYou || !briefingQuery.data?.success) return null;
    return buildBriefing(briefingQuery.data.data.items, since, (id) => flatTags.find((t) => t.id === id)?.name);
  }, [isForYou, briefingQuery.data, since, flatTags]);
  const showBriefing = briefing !== null && page === 1;
  const attentionIds = useMemo(() => new Set(showBriefing ? [...briefing.standouts, ...briefing.alsoRelevant].map((i) => i.id) : []), [showBriefing, briefing]);

  const items = useMemo<DiscoverItem[]>(() =>
    feedQuery.data?.success ? feedQuery.data.data.items.slice(0, PAGE_SIZE) : [], [feedQuery.data]);
  const listedItems = useMemo(() => items.filter((i) => !attentionIds.has(i.id)), [items, attentionIds]);
  const availableItems = [...(showBriefing ? [...briefing.standouts, ...briefing.alsoRelevant] : []), ...listedItems];
  const linkedItem = linkedItemQuery.data?.success ? linkedItemQuery.data.data ?? undefined : undefined;
  // While the linked article is selected it is the detail shown, even when it is not on this page of the list.
  // Until it has loaded nothing else stands in for it; only if it no longer exists does the first article show.
  const exploreLive = availableItems.find(item => item.id === activeItemId)
    ?? (activeItemId !== null && activeItemId === linkedItemId
      ? linkedItem ?? (linkedItemQuery.isPending ? undefined : availableItems[0])
      : availableItems[0]);
  const cfps = cfpQuery.data?.success ? cfpQuery.data.data : [];
  const activeCfp = cfps.find(item => item.id === activeItemId) ?? cfps[0];
  const total: number =
    feedQuery.data?.success ? feedQuery.data.data.total : 0;
  const emailTotal = emailQuery.data?.success ? emailQuery.data.data.total : 0;
  useEffect(() => {
    if (isParking && feedQuery.isSuccess && page > 1 && items.length === 0) {
      setPage(Math.max(1, Math.ceil(total / PAGE_SIZE)));
    }
  }, [isParking, feedQuery.isSuccess, page, items.length, total, setPage]);

  const activeTabDef = STATE_TABS.find((t) => t.key === activeTab) ?? STATE_TABS[0];
  const activeQuery = isCfps ? cfpQuery : isInbox ? emailQuery : feedQuery;
  const changeError = isCfps ? cfpMutation.error : workflowMutation.error;

  const openExplore = useCallback((item: DiscoverItem) => {
    setActiveItemId(item.id);
  }, []);
  const closeExplore = useCallback(() => undefined, []);
  const renderCard = (item: DiscoverItem) => (
    <DiscoverCard key={item.id} item={item} onStateChange={handleStateChange}
      selected={selectedIds.has(item.id)} onSelect={selectItem}
      active={exploreLive?.id === item.id}
      isUpdating={batchBusy || updatingIds.has(item.id)} onActivate={(nextItem) => { setActiveItemId(nextItem.id); }}
      onExplore={openExplore} />
  );

  return (
    <div className="page-root kh-review-page" role="main" onKeyDown={event => {
      const key = listShortcut(event);
      if (key === 'j' || key === 'k') { event.preventDefault(); moveListFocus(event.currentTarget, '.dc-card[role="article"]', key === 'k'); }
    }}>
      <PageHeader title="Discover" subtitle={isWatchlists ? 'Purpose-led monitoring · private, versioned comparisons' : isCfps
              ? `${(cfpQuery.data?.success ? cfpQuery.data.data : []).length} CFPs to review`
              : isInbox
                ? emailQuery.isLoading ? 'Loading emails…'
                  : `${emailTotal} email${emailTotal !== 1 ? 's' : ''} · Inbox`
                : feedQuery.isLoading ? 'Loading…' : `${total} article${total !== 1 ? 's' : ''} · ${activeTabDef?.label ?? ''}`} actions={
        <><button type="button" className="dc-sources-toggle" onClick={() => setInterestsOpen(true)}>Interests</button>
        <button type="button" className="dc-sources-toggle" aria-expanded={sourcesOpen} onClick={() => { setSourcesOpen((o) => !o); }}>
          {sourcesOpen ? 'Hide sources' : 'Sources'}
        </button></>
      } />
      {sourcesOpen && <DiscoverSources onClose={() => { setSourcesOpen(false); }} />}
      {interestsOpen && <DiscoverInterests onClose={() => setInterestsOpen(false)} />}
      {publishingOpen && <DiscoverPublishing onClose={() => setPublishingOpen(false)} />}
      {preferenceError != null && <DataNotice title="Discovery view could not be remembered or restored" error={preferenceError} />}

      {/* ── Discovery views ── */}
      <div className="dc-toolbar">
        <div className="dc-tabs kh-command-row">
          {PRIMARY_TABS.map((tab) => (
            <button
              key={tab.key}
              className={`dc-tab${activeTab === tab.key ? ' dc-tab--active' : ''}`}
              aria-pressed={activeTab === tab.key}
              onClick={() => { handleTabChange(tab.key); }}
            >
              {tab.label}
            </button>
          ))}
          <select
            className={`dc-tab-more${MORE_TABS.some((t) => t.key === activeTab) ? ' dc-tab-more--active' : ''}`}
            aria-label="Other Discover lists"
            value={MORE_TABS.some((t) => t.key === activeTab) ? activeTab : ''}
            onChange={(e) => { const next = MORE_TABS.find((t) => t.key === e.target.value); if (next) handleTabChange(next.key); }}
          >
            <option value="" disabled>More…</option>
            {MORE_TABS.map((tab) => <option key={tab.key} value={tab.key}>{tab.label}</option>)}
          </select>
        </div>
        {RETENTION_GUIDANCE[activeTab] && (
          <p className="dc-retention-guidance" aria-live="polite" aria-atomic="true">
            {RETENTION_GUIDANCE[activeTab]}
          </p>
        )}
        {!isInbox && !isCfps && !isWatchlists && <div className="kh-triage-tools">
          <span title="Save/archive shortcuts do not apply to published or blog items.">J/K move · O open · S save · A archive</span>
          {selectedIds.size > 0 && <>
            <span>{selectedIds.size} selected</span>
            <button type="button" className="kh-btn-accent" disabled={batchBusy} onClick={() => { void changeSelection('saved'); }}>Save selected</button>
            <button type="button" className="kh-btn-ghost" disabled={batchBusy} onClick={() => { void changeSelection('archived'); }}>Archive selected</button>
            <button type="button" className="kh-btn-ghost" disabled={batchBusy} onClick={() => { setSelectedIds(new Set()); }}>Clear selection</button>
          </>}
        </div>}
        {batchMessage && <p className="kh-work-context__meta" role="status">{batchMessage}</p>}

        {!isWatchlists && activeQuery.isError && <DataNotice title="Discovery feed is unavailable" error={activeQuery.error} onRetry={() => { void activeQuery.refetch(); }} />}
        {!isWatchlists && changeError !== null && <DataNotice title="Discovery change was not saved" error={changeError} />}
      </div>

      {/* CFPs feed */}
      {isWatchlists && <DiscoverWatchlists athenaEnabled={!publishingOpen} initialSelectedId={linkedWatchlist} />}
      {isCfps && (
        <ReviewWorkspace storageKey="discover" label="Speaking opportunities" athenaEnabled={!publishingOpen}
          context={activeCfp ? { type: 'cfp', title: activeCfp.conferenceName, id: activeCfp.id,
            detail: `Discover view: CFPs. Saved opportunity:\n${JSON.stringify(activeCfp)}` } : { type: 'discover', title: 'CFPs', detail: 'No speaking opportunity selected.' }}
          list={<div className="dc-feed dc-feed--discover">
          {cfpQuery.isLoading && <div className="dc-loading"><InlineLoading description="Loading CFPs…" /></div>}
          {!cfpQuery.isLoading && !cfpQuery.isError && (cfpQuery.data?.success ? cfpQuery.data.data : []).length === 0 && (
            <div className="dc-empty"><p>No CFPs to review.</p></div>
          )}
          {cfps.map((cfp) => (
            <ReviewItem key={cfp.id} title={cfp.conferenceName} selected={activeCfp?.id === cfp.id}
              meta={`${cfp.isVirtual ? 'Virtual' : cfp.location ?? 'Location TBC'} · ${deadlineInfo(cfp.cfpDeadline).label}`}
              description={cfp.relevanceReason ?? undefined} onSelect={() => { setActiveItemId(cfp.id); }} />
          ))}
        </div>}
          detail={activeCfp ? <CfpCard item={activeCfp} onStateChange={handleCfpStateChange} isUpdating={updatingIds.has(activeCfp.id)} />
            : <p className="dc-empty">Select a speaking opportunity to review its details.</p>} />
      )}

      {!isInbox && !isCfps && !isWatchlists && <>
        {showBriefing && <div className="dc-review-briefing" aria-labelledby="dc-briefing-title">
          <h2 id="dc-briefing-title">{briefing.standouts.length} stand{briefing.standouts.length === 1 ? 's' : ''} out {briefing.fallback ? 'from your current articles' : 'since you last looked'}.</h2>
          <p>{briefing.assessed === 0 ? 'Nothing new since your last visit.' : `${briefing.assessed} new items assessed · ${briefing.relevantCount} relevant to your interests.`}
            {' '}Since {since.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.
          </p>
          {(briefing.busiest.length > 0 || briefing.quiet.length > 0) && <details>
            <summary>Source and topic activity</summary>
            {briefing.busiest.length > 0 && <p>Most active: {briefing.busiest.map(t => `${t.name} (${t.count})`).join(', ')}.</p>}
            {briefing.assessed > 0 && briefing.quiet.length > 0 && <p>Nothing new from {briefing.quiet.slice(0, 4).join(', ')}{briefing.quiet.length > 4 ? ` or ${briefing.quiet.length - 4} other sources` : ''}.</p>}
          </details>}
        </div>}
        <ReviewWorkspace storageKey="discover" label="Discovery" athenaEnabled={!publishingOpen}
        context={exploreLive ? { type: 'discover item', title: exploreLive.title, id: exploreLive.id,
          detail: `Discover view: ${activeTabDef?.label ?? 'Discover'}. Page ${page}, ${total} matching articles.${showBriefing ? ` Current briefing: ${JSON.stringify({ assessed: briefing.assessed, relevantCount: briefing.relevantCount, standoutIds: briefing.standouts.map(item => item.id), busiest: briefing.busiest, quiet: briefing.quiet, fallback: briefing.fallback })}.` : ''} Selected saved article and assessment (not necessarily full source text):\n${JSON.stringify(exploreLive)}` }
          : { type: 'discover', title: activeTabDef?.label ?? 'Discover', detail: 'No article selected in this view.' }}
        detail={exploreLive ? <DiscoverExplore key={exploreLive.id} embedded item={exploreLive}
          tagNames={(exploreLive.taxonomyTagIds ?? []).map(id => flatTags.find(tag => tag.id === id)?.name).filter((name): name is string => name !== undefined)}
          isUpdating={updatingIds.has(exploreLive.id)} onClose={closeExplore} onStateChange={handleStateChange}
          onLinkedIn={setLinkedInItem} onBlog={(item, length) => { setBlogItem({ id: item.id, title: item.title, ...(length ? { length } : {}) }); }}
          publishedUrlEditor={exploreLive.workflowState === 'published' ? <PublishedUrlEditor key={exploreLive.id} item={exploreLive} /> : undefined}
          /> : <p className="dc-empty">Select an article to review its detail.</p>}
        list={<>
      {showBriefing && (
        <section className="dc-briefing" aria-label="Recommended articles">
          {briefing.standouts.length === 0
            ? <p className="dc-briefing__empty">Nothing currently clears the bar. Browse everything below.</p>
            : <div className="dc-feed dc-feed--discover dc-feed--attention">
              {briefing.standouts.map((item) => renderCard(item))}
            </div>}
          {briefing.alsoRelevant.length > 0 && (
            <>
              <h2 className="dc-section-title">Also relevant ({briefing.alsoRelevant.length})</h2>
              <div className="dc-feed dc-feed--discover">
                {briefing.alsoRelevant.map((item) => renderCard(item))}
              </div>
            </>
          )}
          <h2 className="dc-section-title">Everything else</h2>
        </section>
      )}

      {/* Articles feed */}
      {isParking && <p className="dc-parking-intro">Material for a future newsletter or podcast. Parking an article does not change its Saved or publishing status, or add it to automatic podcast preparation.</p>}
      {!isInbox && !isCfps && !isWatchlists && (
        <div className="dc-feed dc-feed--discover">
          {feedQuery.isLoading && (
            <div className="dc-loading">
              <InlineLoading description="Loading articles…" />
            </div>
          )}

          {!feedQuery.isLoading && !feedQuery.isError && items.length === 0 && (
            <div className="dc-empty">
              {isParking ? <p>No articles parked yet. Choose <strong>Park for later</strong> on a Discover article, then Newsletter, Podcast or both.</p>
                : <p>No articles in <strong>{activeTabDef?.label}</strong>.</p>}
            </div>
          )}

          {listedItems.map((item) => (
            <DiscoverCard
              key={item.id}
              item={item}
              selected={selectedIds.has(item.id)}
              active={exploreLive?.id === item.id}
              onSelect={selectItem}
              onStateChange={handleStateChange}
              isUpdating={batchBusy || updatingIds.has(item.id)}
              onActivate={(nextItem) => { setActiveItemId(nextItem.id); }}
              onExplore={openExplore}
            />
          ))}

          {/* Pagination */}
          {total > PAGE_SIZE && (
            <div className="dc-pagination">
              <button
                className="dc-pagination__btn"
                disabled={page <= 1}
                onClick={() => { setPage(Math.max(1, page - 1)); }}
              >
                ← Prev
              </button>
              <span className="dc-pagination__info">
                Page {page} of {Math.ceil(total / PAGE_SIZE)}
              </span>
              <button
                className="dc-pagination__btn"
                disabled={page >= Math.ceil(total / PAGE_SIZE)}
                onClick={() => { setPage(page + 1); }}
              >
                Next →
              </button>
            </div>
          )}
        </div>
      )}
      </>} />
      </>}

      {/* Inbox tab — emails */}
      {isInbox && (
        <>
          {emailQuery.isLoading && (
            <div className="dc-loading"><InlineLoading description="Loading emails…" /></div>
          )}
          {!emailQuery.isLoading && !emailQuery.isError && (emailQuery.data?.success ? emailQuery.data.data.items : []).length === 0 && (
            <div className="dc-empty"><p>No emails indexed.</p></div>
          )}
          <EmailInbox items={emailQuery.data?.success ? emailQuery.data.data.items : []} onSocials={setLinkedInItem}
            athenaEnabled={!publishingOpen} />
        </>
      )}
      {blogItem && <BlogPublishModal key={blogItem.id} itemId={blogItem.id} title={blogItem.title}
        {...(blogItem.length ? { initialLength: blogItem.length } : {})}
        onClose={() => { setBlogItem(null); }} />}
      {linkedInItem && <LinkedInDraftModal key={linkedInItem.id} itemId={linkedInItem.id} title={linkedInItem.title}
        {...(linkedInItem.format ? { initialFormat: linkedInItem.format } : {})}
        onClose={closeSocialDraft} />}
    </div>
  );
};
