import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Renew } from '@carbon/icons-react';
import { api } from '../services/api';
import { describeApiError, requireApiData } from '../services/apiError';
import { alertDialog } from '../services/appDialogs';
import { promptGuidance, requiredPromptGuidance, type WebPromptId } from '../services/promptGuidance';
import { useTodayBrief, requireTodayData } from '../services/useTodayBrief';
import { TODAY_LIMITS, todayItemDate, todayContext, type TodayItem } from '../services/todayViewModel';
import { useAthenaContext, type AthenaPageContext } from '../context/AthenaContext';
import { PodcastPrepCard, usePodcastPrep } from '../components/today/PodcastPrepCard';
import { ReviewWorkspace, ReviewItem } from '../components/ReviewWorkspace';
import { PageHeader } from '../components/PageHeader';
import { useUseCases } from '../hooks/useUseCases';
import { stalledNudge } from '../features/useCases/useCaseView';
import { UpcomingMeetings } from '../components/today/UpcomingMeetings';
import { TaskDetail } from '../features/plan/TaskDetail';
import { DiscoverPickDetail, chosenLabel, picksContext, refreshError, useDiscoverPicks } from '../components/today/DiscoverPicks';
import { proactiveContext, useProactive } from '../components/today/Proactive';
import { DecideDetail, decideContext, decideMeta, useDecide } from '../components/today/Decide';
import { GoalDetail, ScorecardDetail, goalListMeta, goalMove, goalsContext, useGoals } from '../components/today/Goals';
import { OpenRegisterDetail, registerContext, registerGroupLead, registerGroupMeta, registerGroups, useOpenRegister } from '../components/today/OpenRegister';
import { AwayPanel, awayContext, awayPending, useAway } from '../components/today/Away';
import { useOwner } from '../services/useOwner';

type SectionQueries = Array<{ name: string; query: {
  isPending: boolean; isError: boolean; error: unknown; refetch: () => Promise<unknown>;
} }>;

function SectionState({ queries, empty, hasItems }: {
  queries: SectionQueries; empty: string; hasItems: boolean;
}): React.ReactElement {
  const loading = queries.some(({ query }) => query.isPending);
  const failures = queries.filter(({ query }) => query.isError);
  return (
    <>
      {loading && <div className="today-brief__loading" role="status" aria-label="Loading section">
        <span /><span /><span /><span className="today-brief__sr">Loading this section...</span>
      </div>}
      {failures.map(({ name, query }, index) => <div key={`${name}:${index}`} className="today-brief__error" role="alert">
        <span>{name} could not be loaded. {query.error instanceof Error ? query.error.message : ''}</span>
        <button type="button" onClick={() => { void query.refetch(); }}>Retry {name}</button>
      </div>)}
      {!loading && !hasItems && <p className="today-brief__empty">
        {failures.length > 0 ? 'No items found in the available sources. Retry the missing sources for a complete picture.' : empty}
      </p>}
    </>
  );
}

function ItemLink({ item, children }: { item: TodayItem; children: React.ReactNode }): React.ReactElement {
  return item.href.startsWith('/')
    ? <Link className="today-brief__primary" to={item.href}>{children}</Link>
    : <a className="today-brief__primary" href={item.href} target="_blank" rel="noreferrer">{children}</a>;
}

function WorkItem({ item, ask, compact = false }: {
  item: TodayItem; ask: (item: TodayItem) => void; compact?: boolean;
}): React.ReactElement {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const draftUrl = useRef<string | null>(null);
  const mutation = useMutation({
    mutationFn: async () => {
      if (item.clusterId) {
        if (draftUrl.current === null) {
          const { output } = requireTodayData(await api.graduateSparkTheme(item.clusterId, 'note'));
          draftUrl.current = output.url ?? `/think?noteId=${encodeURIComponent(output.ref)}`;
          void qc.invalidateQueries({ queryKey: ['notes-list'] });
          void qc.invalidateQueries({ queryKey: ['spark-clusters'] });
        }
        navigate(draftUrl.current);
      } else throw new Error('This action is not available for this item');
    },
    onMutate: () => { setError(''); },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['today'] }),
        qc.invalidateQueries({ queryKey: ['tasks'] }),
        qc.invalidateQueries({ queryKey: ['discover'] }),
        qc.invalidateQueries({ queryKey: ['spark-clusters'] }),
        qc.invalidateQueries({ queryKey: ['notes-list'] }),
      ]);
    },
    onError: (e) => { setError(`${e instanceof Error ? e.message : 'The action could not be saved. Please try again.'}`); },
  });
  return (
    <article className={`today-brief__item${compact ? ' today-brief__item--compact' : ''}`} aria-busy={mutation.isPending}>
      <div className="today-brief__item-top">
        <span className="today-brief__meta">{[item.project, item.type].filter(Boolean).join(' · ')}</span>
        {item.status && <span className={`today-brief__status today-brief__status--${item.tone}`}>{item.status}</span>}
      </div>
      <h3>{item.title}</h3>
      <p className="today-brief__reason">{item.reason}</p>
      <p className="today-brief__meta">{item.source}{item.date ? ` · ${todayItemDate(item)}` : ''}</p>
      <div className="today-brief__actions">
        {item.clusterId
          ? <button type="button" className="today-brief__primary" disabled={mutation.isPending} onClick={() => { mutation.mutate(); }}>{mutation.isPending ? 'Creating...' : 'Create outline note'}</button>
          : <ItemLink item={item}>{item.action} <ArrowRight size={16} /></ItemLink>}
        <button type="button" className="today-brief__quiet" aria-label={`Ask Athena about ${item.title}`} onClick={() => { ask(item); }}>Ask Athena</button>
      </div>
      {mutation.isPending && <p className="today-brief__meta" role="status">Saving your change...</p>}
      {error && <p className="today-brief__error" role="alert">{error}</p>}
    </article>
  );
}

export const HomePage: React.FC = () => {
  const brief = useTodayBrief();
  const { data: useCases = [] } = useUseCases();
  const useCaseNudge = stalledNudge(useCases, brief.now.getTime());
  const { model, sectionQueries } = brief;
  const { openAthena } = useAthenaContext();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedItem = searchParams.get('item');
  const [previousLinkedItem, setPreviousLinkedItem] = useState<string | null>(null);
  if (previousLinkedItem !== linkedItem) {
    setPreviousLinkedItem(linkedItem);
    if (linkedItem) setSelectedId(linkedItem);
  }
  useEffect(() => {
    if (!linkedItem) return;
    setSearchParams(params => { params.delete('item'); return params; }, { replace: true });
  }, [linkedItem, setSearchParams]);
  const [expandedChanges, setExpandedChanges] = useState(false);
  const [expandedDecide, setExpandedDecide] = useState(false);
  const decide = useDecide();
  const decideItems = decide.data ?? [];
  const visibleDecide = expandedDecide ? decideItems : decideItems.slice(0, 8);
  const podcast = usePodcastPrep();
  const discoverPicks = useDiscoverPicks();
  const goals = useGoals();
  const proactive = useProactive();
  const register = useOpenRegister();
  const riskGroups = registerGroups(register.data);
  const away = useAway();
  const [editingAway, setEditingAway] = useState(false);
  const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(brief.now);
  const owner = useOwner();
  const taskReview = useQuery({ queryKey: ['today-task-review'], queryFn: async () => requireApiData(await api.getTaskReview()), staleTime: 5 * 60_000 });
  const reviewLine = taskReview.data ? `Athena checked your active tasks at ${new Date(taskReview.data.reviewedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}${new Date(taskReview.data.reviewedAt).toDateString() === new Date().toDateString() ? '' : ` on ${new Date(taskReview.data.reviewedAt).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}`} · ${taskReview.data.queued === 0 ? 'nothing new or changed' : `${taskReview.data.queued} new or changed sent for assessment`}` : null;
  const context = `${todayContext(model)}${reviewLine ? `\n\nProactive task review: ${reviewLine}. Proposals appear as Athena markers on Plan cards; email and Slack/Teams drafts are in Plan › Drafts.` : ''}\n\n${picksContext(discoverPicks.picks, discoverPicks.saved?.generatedAt ?? null)}\n\n${goalsContext(goals.data)}\n\n${decideContext(decide.data)}\n\n${proactiveContext(proactive.data)}\n\n${registerContext(register.data)}\n\n${awayContext(away.data)}`;
  const promptRequest = useRef(0);
  useEffect(() => () => { promptRequest.current += 1; }, []);
  function askConfigured(id: WebPromptId, page: AthenaPageContext, vars?: Record<string, string>): void {
    const request = ++promptRequest.current;
    void requiredPromptGuidance(id, vars).then(prompt => {
      if (request === promptRequest.current) openAthena(prompt, page);
    }).catch((error: unknown) => {
      if (request === promptRequest.current) void alertDialog(`Could not prepare the Athena prompt: ${describeApiError(error)}`, { title: 'Ask Athena failed', tone: 'danger' });
    });
  }
  function ask(id: WebPromptId, item?: TodayItem): void {
    if (item && item.id !== 'today-all-attention') setSelectedId(item.id);
    askConfigured(id, item ? {
      type: item.type.toLowerCase(), title: item.title, id: item.id,
      ...(item.projectId ? { projectId: item.projectId } : {}),
      detail: `Today item:\n${JSON.stringify(item)}\n\nDaily brief:\n${context}`,
    } : { type: 'today', title: 'Today', detail: context });
  }
  const visibleAttention = model.attention.slice(0, TODAY_LIMITS.attention);
  const visibleChanges = expandedChanges ? model.changes : model.changes.slice(0, TODAY_LIMITS.changes);
  const workItems = [...visibleAttention, ...visibleChanges, ...model.continuing, ...model.exploration];
  const goalList = goals.data?.goals ?? [];
  const selection = selectedId === 'today-meetings' || selectedId === 'today-podcast' || selectedId === 'goal-scorecard'
    || decideItems.some(d => `decide:${d.id}` === selectedId)
    || goalList.some(g => `goal:${g.id}` === selectedId)
    || riskGroups.some(group => `register:${group.projectId}` === selectedId)
    || discoverPicks.picks.some(pick => `pick:${pick.id}` === selectedId) ? selectedId
    : workItems.find(item => item.id === selectedId)?.id
      ?? (decideItems[0] ? `decide:${decideItems[0].id}` : goalList[0] ? `goal:${goalList[0].id}` : discoverPicks.picks[0] ? `pick:${discoverPicks.picks[0].id}` : workItems[0]?.id ?? 'today-podcast');
  const selectedDecide = decideItems.find(d => `decide:${d.id}` === selection);
  const selectedGoal = goalList.find(g => `goal:${g.id}` === selection);
  const selectedPick = discoverPicks.picks.find(pick => `pick:${pick.id}` === selection);
  const selectedRisks = riskGroups.find(group => `register:${group.projectId}` === selection);
  const selected = workItems.find(item => item.id === selection);
  const selectedSection = selected && (visibleAttention.includes(selected) ? 'Needs your attention'
    : visibleChanges.includes(selected) ? 'What changed' : model.continuing.includes(selected) ? 'Continue working' : 'Worth exploring');
  const selectedContext = selectedDecide ? {
    type: `decide ${selectedDecide.kind}`, title: selectedDecide.title, id: selectedDecide.refId,
    detail: `Today section: Decide. Selected item (refId works with manage_decide_queue; promise/chase/cadence/package/cfp/paused items with manage_proactive; publishing with manage_publishing_feeds):\n${JSON.stringify(selectedDecide)}\n\nDaily brief:\n${context}`,
  } : selectedGoal ? {
    type: 'goal', title: selectedGoal.name, id: selectedGoal.id,
    detail: `Today section: Your goals. Selected goal with live measures and this week's move (manage_goals status returns everything, including the scorecard):\n${JSON.stringify({ goal: selectedGoal, move: goalMove(goals.data, selectedGoal.id) })}\n\nDaily brief:\n${context}`,
  } : selection === 'goal-scorecard' ? {
    type: 'goal scorecard', title: 'Friday scorecard',
    detail: `Today section: Your goals. Friday scorecard with date proposals and the tidy-up batch (ids are usable with manage_goals):\n${JSON.stringify(goals.data?.scorecard ?? null)}\n\nDaily brief:\n${context}`,
  } : selectedRisks ? {
    type: 'open register', title: `Risks and issues: ${selectedRisks.projectName}`, id: selectedRisks.projectId, projectId: selectedRisks.projectId,
    detail: `Today section: Risks and issues. Open risks, issues and questions for the selected workstream (saved register entries; read_open_register returns every workstream; they are edited on the workstream, not here):\n${JSON.stringify(selectedRisks)}\n\nDaily brief:\n${context}`,
  } : selectedPick ? {
    type: 'discover article', title: selectedPick.title, id: selectedPick.id,
    detail: `Today section: Worth posting today. Selected pick (Discover article id ${selectedPick.id}):\n${JSON.stringify(selectedPick)}\n\nDaily brief:\n${context}`,
  } : selected ? {
    type: selected.type.toLowerCase(), title: selected.title, id: selected.discoverId ?? selected.taskId ?? selected.id,
    ...(selected.projectId ? { projectId: selected.projectId } : {}),
    detail: `Today section: ${selectedSection}. Selected item summary and state:\n${JSON.stringify(selected)}\n\nDaily brief:\n${context}`,
  } : selection === 'today-podcast' ? { type: 'podcast preparation', title: 'Podcast preparation',
    detail: `Current saved podcast preparation and job state:\n${JSON.stringify(podcast.data ?? null)}\n${podcast.isError ? 'Podcast preparation failed to load.' : ''}\n\nDaily brief:\n${context}` }
    : { type: 'today', title: 'Meeting preparation', detail: `Meeting preparation selected. Calendar records will be provided when retrieved.\n\nDaily brief:\n${context}` };
  const renderItem = (item: TodayItem): React.ReactElement => {
    const dateLabel = todayItemDate(item, brief.now);
    const status = item.status && !dateLabel.startsWith(item.status) ? item.status : undefined;
    return <ReviewItem key={item.id} title={item.title}
      selected={selection === item.id} meta={[item.project, item.type, status, dateLabel].filter(Boolean).join(' · ')}
      description={item.reason} onSelect={() => { setSelectedId(item.id); }} />;
  };
  const attentionLoading = sectionQueries.attention.some(({ query }) => query.isPending);
  const partial = sectionQueries.attention.some(({ query }) => query.isError);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hour12: false }).format(brief.now));
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return (
    <main className="page-root today-brief kh-review-page">
      <PageHeader title="Today" className="today-brief__header" subtitle={<>{greeting}{owner?.firstName ? `, ${owner.firstName}` : ''}. {attentionLoading ? 'Checking what needs your attention...'
            : model.attention.length > 0 ? `${model.attention.length} ${model.attention.length === 1 ? 'thing needs' : 'things need'} your attention${partial ? ' in the available sources' : ''}.${model.attention.length > visibleAttention.length ? ` Showing the first ${visibleAttention.length}.` : ''}`
              : partial ? 'Some sources are unavailable. Review the notices below.' : 'Nothing urgent in the available recent sources. Make space for your next piece of work.'}</>}
        actions={!awayPending(away.data) && !editingAway
          ? <button type="button" className="today-brief__quiet" disabled={away.isPending} onClick={() => { setEditingAway(true); }}>Away</button> : undefined} />
      <AwayPanel editing={editingAway} onDone={() => { setEditingAway(false); }} />
      <div className="today-brief__briefing-meta">
        <span>Changes since {new Date(brief.since).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
      </div>
      {brief.storageError && <p className="today-brief__error" role="status">Your browser cannot save the Today visit time. Changes use the last 24 hours.</p>}
      {brief.projects.isError && <p className="today-brief__error" role="alert">Workstream names are unavailable. <button type="button" onClick={() => { void brief.projects.refetch(); }}>Retry workstreams</button></p>}
      <ReviewWorkspace storageKey="today" label="Today" context={selectedContext}
        detail={selectedDecide ? <><h2 className="kh-review-detail-heading">Decide</h2>
          <DecideDetail key={selectedDecide.id} item={selectedDecide} onAsk={() => { askConfigured('today-decide', selectedContext); }} /></>
          : selectedGoal ? <><h2 className="kh-review-detail-heading">Your goals</h2>
          <GoalDetail key={selectedGoal.id} goal={selectedGoal} goals={goals} onAsk={() => { askConfigured('today-goal-next', selectedContext, { goal: selectedGoal.name }); }} /></>
          : selection === 'goal-scorecard' ? <><h2 className="kh-review-detail-heading">Your goals</h2>
          <ScorecardDetail goals={goals} onAsk={() => { askConfigured('today-scorecard', selectedContext); }} /></>
          : selectedRisks ? <><h2 className="kh-review-detail-heading">Risks and issues</h2>
          <OpenRegisterDetail key={selectedRisks.projectId} group={selectedRisks} today={todayKey} onAsk={() => { askConfigured('today-risks', selectedContext); }} /></>
          : selectedPick ? <><h2 className="kh-review-detail-heading">Worth posting today</h2>
          <DiscoverPickDetail key={selectedPick.id} pick={selectedPick} onAsk={() => {
            void promptGuidance('discover-pick-social-post').then((prompt) => { openAthena(prompt, selectedContext); }).catch((error: unknown) => {
              void alertDialog(`Could not prepare the Athena prompt: ${describeApiError(error)}`, { title: 'Ask Athena failed', tone: 'danger' });
            });
          }} /></>
          : selected ? <><h2 className="kh-review-detail-heading">{selectedSection}</h2>
          {selected.taskId ? <TaskDetail key={selected.taskId} taskId={selected.taskId} presentation="today" />
            : <WorkItem key={selected.id} item={selected} ask={item => { ask('today-item-next', item); }} />}</>
          : selection === 'today-meetings' ? <UpcomingMeetings projects={brief.projects.data ?? []} />
            : <PodcastPrepCard />}
        list={<>
        <section className="today-brief__decide" aria-labelledby="today-decide">
          <div className="today-brief__section-heading"><h2 id="today-decide">Decide</h2>
            {decideItems.length > 0 && <span className="today-brief__meta">{decideItems.length} waiting · oldest first</span>}</div>
          <SectionState queries={[{ name: 'Decide queue', query: decide }]} hasItems={decideItems.length > 0} empty="Nothing is waiting on your decision." />
          {visibleDecide.map(d => <ReviewItem key={d.id} title={d.title} selected={selection === `decide:${d.id}`}
            meta={decideMeta(d)} description={d.detail} onSelect={() => { setSelectedId(`decide:${d.id}`); }} />)}
          {decideItems.length > 8 && <button type="button" className="today-brief__quiet" onClick={() => { setExpandedDecide(v => !v); }}>
            {expandedDecide ? 'Show fewer' : `Show ${decideItems.length - 8} more`}</button>}
        </section>
        <section className="today-brief__goals" aria-labelledby="today-goals">
          <div className="today-brief__section-heading"><h2 id="today-goals">Your goals</h2>
            {goals.data?.brief?.current && <span className="today-brief__meta">Week of {new Date(`${goals.data.brief.week}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>}</div>
          <SectionState queries={[{ name: 'Goals', query: goals.query }]} hasItems={goalList.length > 0} empty="Goals are unavailable." />
          {goalList.map(g => {
            const move = goalMove(goals.data, g.id);
            return <ReviewItem key={g.id} title={g.name} selected={selection === `goal:${g.id}`} meta={goalListMeta(g)}
              description={move ? `${move.status === 'accepted' ? 'Accepted: ' : move.status === 'dismissed' ? 'Not this week: ' : 'Move: '}${move.title}` : 'No move chosen this week yet.'}
              onSelect={() => { setSelectedId(`goal:${g.id}`); }} />;
          })}
          {goalList.length > 0 && <ReviewItem title="Friday scorecard" selected={selection === 'goal-scorecard'}
            meta={goals.data?.scorecard ? `Week of ${new Date(`${goals.data.scorecard.week}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : 'Fridays at 16:00'}
            description={goals.data?.scorecard ? (goals.data.scorecard.tidy.appliedAt ? 'Tidy-up applied.' : `${goals.data.scorecard.tidy.items.length} tidy-up item${goals.data.scorecard.tidy.items.length === 1 ? '' : 's'} awaiting approval.`) : 'Not scored yet.'}
            onSelect={() => { setSelectedId('goal-scorecard'); }} />}
        </section>
        <section className="today-brief__picks" aria-labelledby="today-picks">
          <div className="today-brief__section-heading"><h2 id="today-picks">Worth posting today</h2>
            <button type="button" className="today-brief__quiet" disabled={discoverPicks.refresh.isPending} onClick={() => { discoverPicks.refresh.mutate(); }}>
              <Renew size={16} /> {discoverPicks.refresh.isPending ? 'Choosing...' : 'Choose new picks'}
            </button></div>
          <p className="today-brief__meta">Choosing new picks replaces the saved recommendations.</p>
          {discoverPicks.saved && <p className="today-brief__meta">Chosen {chosenLabel(discoverPicks.saved.generatedAt)}{discoverPicks.saved.removed > 0 ? ` · ${discoverPicks.saved.removed} since posted or moved` : ''}</p>}
          {discoverPicks.refresh.isPending && <p className="today-brief__meta" role="status">Athena is choosing three articles worth posting...</p>}
          {discoverPicks.refresh.isError && <p className="today-brief__error" role="alert">{refreshError(discoverPicks.refresh.error)}</p>}
          <SectionState queries={[{ name: 'Posting picks', query: discoverPicks.query }]} hasItems={discoverPicks.picks.length > 0}
            empty={discoverPicks.saved?.note ?? (discoverPicks.saved ? 'All of today\'s picks have been posted or moved. Choose new picks for more.' : 'No picks yet. Choose new picks to select three articles worth posting today.')} />
          {discoverPicks.picks.map(pick => <ReviewItem key={pick.id} title={pick.title}
            selected={selection === `pick:${pick.id}`} meta={[pick.source, pick.workflowState === 'saved' ? 'Saved' : pick.workflowState === 'published' ? 'Published' : 'To review'].filter(Boolean).join(' · ')}
            description={pick.angle} onSelect={() => { setSelectedId(`pick:${pick.id}`); }} />)}
        </section>
        <section className="today-brief__attention" aria-labelledby="today-attention">
          <div className="today-brief__section-heading"><h2 id="today-attention">Needs your attention</h2><Link to="/plan">All tasks in Plan</Link></div>
          {reviewLine && <p className="today-brief__nudge"><Link to="/plan">{reviewLine} <ArrowRight size={14} /></Link></p>}
          <SectionState queries={sectionQueries.attention} hasItems={visibleAttention.length > 0} empty="No deadlines, blockers, or open decisions need attention in the available recent sources." />
          {visibleAttention.map(renderItem)}
          {model.attention.length > TODAY_LIMITS.attention && <p className="today-brief__meta">
            {model.attention.length - TODAY_LIMITS.attention} other attention items. <button type="button" className="today-brief__quiet" onClick={() => { ask('today-attention-review', {
              id: 'today-all-attention', title: 'All attention items', type: 'Today',
              reason: JSON.stringify(model.attention), tone: 'normal', href: '/plan', action: 'Review', score: 0, source: 'Today',
            }); }}>Review with Athena</button>
          </p>}
        </section>
        <section className="today-brief__risks" aria-labelledby="today-risks">
          <div className="today-brief__section-heading"><h2 id="today-risks">Risks and issues</h2>
            {register.data && register.data.total > 0 && <span className="today-brief__meta">{register.data.total} open across {riskGroups.length} workstream{riskGroups.length === 1 ? '' : 's'}</span>}</div>
          <SectionState queries={[{ name: 'Risks and issues', query: register }]} hasItems={riskGroups.length > 0} empty="No open risks, issues or questions are recorded on your live workstreams." />
          {riskGroups.map(group => <ReviewItem key={group.projectId} title={group.projectName} selected={selection === `register:${group.projectId}`}
            meta={registerGroupMeta(group)} description={registerGroupLead(group, todayKey)} onSelect={() => { setSelectedId(`register:${group.projectId}`); }} />)}
          {register.data?.truncated && <p className="today-brief__meta">Showing the first {register.data.items.length} of {register.data.total}. Open a workstream for the rest.</p>}
        </section>
        <section className="today-brief__changes" aria-labelledby="today-changes">
          <div className="today-brief__section-heading"><h2 id="today-changes">What changed</h2><Link to="/my-work">Full activity</Link></div>
          <SectionState queries={sectionQueries.changes} hasItems={model.changes.length > 0} empty="No changes found in the available sources during this period." />
          {visibleChanges.map(renderItem)}
          {model.changes.length > TODAY_LIMITS.changes && <button type="button" className="today-brief__quiet"
            aria-expanded={expandedChanges} onClick={() => { setExpandedChanges((v) => !v); }}>{expandedChanges ? 'Show less' : `Show ${model.changes.length - TODAY_LIMITS.changes} more summaries`}</button>}
        </section>
        <section className="today-brief__continue" aria-labelledby="today-continue">
          <div className="today-brief__section-heading"><h2 id="today-continue">Continue working</h2><Link to="/think">Go to Think</Link></div>
          {useCaseNudge !== null && <p className="today-brief__nudge"><Link to="/plan?view=use-cases">{useCaseNudge} <ArrowRight size={14} /></Link></p>}
          <SectionState queries={sectionQueries.continuing} hasItems={model.continuing.length > 0} empty="No recent drafts or active work found. Start a note in Think or choose a task in Plan." />
          {model.continuing.map(renderItem)}
        </section>
        <section className="today-brief__explore" aria-labelledby="today-explore">
          <div className="today-brief__section-heading"><h2 id="today-explore">Worth exploring</h2><Link to="/discover">Go to Discover</Link></div>
          <SectionState queries={sectionQueries.exploration} hasItems={model.exploration.length > 0} empty="No strong suggestions yet. Review Discover or ask Athena to save an idea as a Spark." />
          {model.exploration.map(renderItem)}
        </section>
        <div className="today-brief__section-heading"><h2>Preparation</h2></div>
        <ReviewItem title="Meeting preparation" meta="Indexed calendar · next seven days" description="Choose a meeting and its workstream context."
          selected={selection === 'today-meetings'} onSelect={() => { setSelectedId('today-meetings'); }} />
        <ReviewItem title="Podcast preparation" meta={podcast.data?.nextRecording ? `Next recording · ${podcast.data.nextRecording}` : 'Recording schedule'}
          description={podcast.isPending ? 'Checking your recording schedule…' : podcast.isError ? 'Preparation unavailable — select to retry.'
            : podcast.data?.run?.status === 'running' ? 'Research and preparation are running.' : 'Review the saved brief and preparation status.'}
          selected={selection === 'today-podcast'} onSelect={() => { setSelectedId('today-podcast'); }} />
      </>} />
    </main>
  );
};
