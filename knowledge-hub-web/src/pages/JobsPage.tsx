import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Add, CalendarTools, ChevronRight, OverflowMenuVertical } from '@carbon/icons-react';
import { useQuery } from '@tanstack/react-query';
import { AppDialog } from '../components/AppDialog';
import { builtinScheduleLabel, JobArtifacts, JobSummary } from '../components/jobs/JobReview';
import { jobKinds, outputNames, scheduleLabel, statusLabel, runStatusLabel } from '../components/jobs/jobPresentation';
import { api } from '../services/api';
import { describeApiError, requireApiData } from '../services/apiError';
import { confirmDialog } from '../services/appDialogs';
import { requiredPromptGuidance } from '../services/promptGuidance';
import { useAthenaContext } from '../context/AthenaContext';
import type { BuiltinRoutine, InternalRoutine, JobDefinition, JobDevice, JobEvent, JobRun, ManagedJob } from '../types/jobs';
import type { PublishingFeed, PublishingScheduleEntry, ScheduledPodcastPost } from '../types/publishing';

const initial: JobDefinition = { name: '', kind: 'prompt', prompt: '', schedule: { timezone: 'Europe/London', days: [1, 2, 3, 4, 5], times: ['09:00'] },
  approval: 'required', deviceId: '', inputFolder: '', outputFolder: '', outputs: ['think'] };
const outputChoices: JobDefinition['outputs'] = ['think', 'slack', 'blog', 'bluesky', 'linkedin', 'file'];
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const date = (v: string | null, timezone?: string): string => v ? new Date(v).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', ...(timezone ? { timeZone: timezone } : {}),
}) : 'Not scheduled';

export function JobsPage({ onClose }: { onClose?: () => void }): React.ReactElement {
  const { openAthena, setAthenaContext } = useAthenaContext();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const selected = params.get('jobId') ?? '';
  const linkedRun = params.get('runId');
  const [jobs, setJobs] = useState<ManagedJob[]>([]);
  const [runs, setRuns] = useState<JobRun[]>([]);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [devices, setDevices] = useState<JobDevice[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<ManagedJob | 'new' | null>(null);
  const [editingRoutine, setEditingRoutine] = useState<BuiltinRoutine | null>(null);
  const [definition, setDefinition] = useState<JobDefinition>(initial);
  const [enabled, setEnabled] = useState(false);
  const [times, setTimes] = useState('09:00');
  const editorSnapshot = useRef({ editing, definition, times });
  useLayoutEffect(() => { editorSnapshot.current = { editing, definition, times }; }, [editing, definition, times]);
  const discussionRequest = useRef(0);
  useEffect(() => () => { discussionRequest.current += 1; }, []);
  const [next, setNext] = useState<string[]>([]);
  const [view, setView] = useState<JobRun | null>(null);
  const [reconcile, setReconcile] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [offset, setOffset] = useState(0);
  const [auditOffset, setAuditOffset] = useState(0);
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [previewInputs, setPreviewInputs] = useState({ definition, times });
  if (previewInputs.definition !== definition || previewInputs.times !== times) {
    setPreviewInputs({ definition, times });
    setNext([]);
  }
  const [tab, setTab] = useState<'schedules' | 'runs' | 'audit'>(params.get('tab') === 'schedules' ? 'schedules' : selected ? 'runs' : 'schedules');
  const [menu, setMenu] = useState<string | null>(null);
  const menuTrigger = useRef<HTMLButtonElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const routines = useQuery({ queryKey: ['builtin-routines'], queryFn: () => api.jobs<BuiltinRoutine[]>('/builtin'),
    refetchInterval: 15_000 });
  const internalRoutines = useQuery({ queryKey: ['internal-routines'], queryFn: () => api.jobs<InternalRoutine[]>('/internal') });
  const watchlists = useQuery({ queryKey: ['watchlists'], queryFn: async () => requireApiData(await api.getWatchlists()),
    refetchInterval: 15_000 });
  const feeds = useQuery({ queryKey: ['publishing', 'feeds'], queryFn: () => api.publishing<PublishingFeed[]>('/feeds'),
    refetchInterval: 15_000 });
  const publishingContent = useQuery({ queryKey: ['publishing', 'content'],
    queryFn: () => api.publishing<PublishingScheduleEntry[]>('/content'), refetchInterval: 30_000 });
  const campaigns = useMemo(() => {
    const groups = new Map<string, ScheduledPodcastPost[]>();
    for (const post of publishingContent.data ?? []) {
      if (!('noteId' in post)) continue;
      groups.set(post.noteId, [...(groups.get(post.noteId) ?? []), post]);
    }
    return [...groups.entries()].map(([noteId, posts]) => ({ noteId, title: posts[0]!.title, posts }));
  }, [publishingContent.data]);
  const load = useCallback((): Promise<void> => {
    const query = new URLSearchParams({ offset: String(offset), ...(selected ? { jobId: selected } : {}), ...(status ? { status } : {}), ...(from ? { from } : {}) });
    return Promise.all([
      api.jobs<ManagedJob[]>(), api.jobs<JobRun[]>(`/runs?${query}`),
      api.jobs<JobEvent[]>(`/audit?${new URLSearchParams({ offset: String(auditOffset), ...(selected ? { jobId: selected } : {}), ...(status ? { status } : {}), ...(from ? { from } : {}) })}`), api.jobs<JobDevice[]>('/devices'),
    ]).then(([j, r, e, d]) => {
      setJobs(j); setRuns(r); setEvents(e); setDevices(d);
      setHasLoaded(true);
    });
  }, [selected, offset, auditOffset, status, from]);
  useEffect(() => {
    let active = true;
    const refresh = (): void => { void load().catch(err => { if (active) setError(describeApiError(err)); }); };
    void load().catch(err => { if (active) setError(describeApiError(err)); })
      .finally(() => { if (active) setLoading(false); });
    const timer = window.setInterval(refresh, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [load]);
  const viewedRunId = view?.id;
  useEffect(() => {
    if (!viewedRunId) return;
    let active = true;
    const refresh = (): void => {
      void api.jobs<JobRun>(`/runs/${viewedRunId}`)
        .then(run => { if (active) setView(current => current?.id === viewedRunId ? run : current); })
        .catch(err => { if (active) setError(describeApiError(err)); });
    };
    const timer = window.setInterval(refresh, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [viewedRunId]);
  const runId = view?.id;
  useEffect(() => {
    setAthenaContext({
      type: 'job', ...(selected ? { id: selected } : {}), ...(runId ? { selectedId: runId } : {}), title: view?.definition.name ?? 'Jobs',
      detail: JSON.stringify({ activeTab: tab, selectedJobId: selected || null, selectedRunId: runId ?? null,
        loading, hasLoaded, error: error || null,
        run: view ? { id: view.id, jobId: view.jobId, status: view.status, scheduledAt: view.scheduledAt,
          deadline: view.deadline, diagnostics: view.diagnostics, steps: view.steps.map(({ result: _result, ...step }) => step) } : null,
        visibleRuns: runs.map(run => ({ id: run.id, jobId: run.jobId, name: run.definition.name, status: runStatusLabel(run), diagnostics: run.diagnostics })),
        watchlists: watchlists.data?.map(item => ({ id: item.id, name: item.config.name, paused: item.config.paused,
          nextRunAt: item.nextRunAt, lastRun: item.lastRun })) ?? null,
        watchlistsError: watchlists.error ? describeApiError(watchlists.error) : null,
        publishingFeeds: feeds.data ?? null,
        publishingFeedsError: feeds.error ? describeApiError(feeds.error) : null,
        builtInRoutines: routines.data ?? null,
        builtInRoutinesError: routines.error ? describeApiError(routines.error) : null,
        internalRoutines: internalRoutines.data ?? null,
        internalRoutinesError: internalRoutines.error ? describeApiError(internalRoutines.error) : null,
        unsavedRoutineEdit: editingRoutine ? { id: editingRoutine.id, settings: editingRoutine } : null,
        podcastCampaigns: publishingContent.isError ? null : campaigns.map(campaign => ({ noteId: campaign.noteId, title: campaign.title,
          posts: campaign.posts.map(post => ({ draftId: post.draftId, destination: post.destination, scheduledAt: post.scheduledAt,
            paused: post.paused, approved: post.approved, status: post.status, reason: post.reason })) })),
        podcastCampaignsError: publishingContent.error ? describeApiError(publishingContent.error) : null,
        builtInCoverage: 'The listed maintenance and internal routines, watchlists, publishing feeds and pending podcast campaign posts do not yet cover every system routine. Internal routine execution status is not available here. Settings are saved in the shared database; production applies them only when a compatible backend is deployed.',
        fullContent: 'Use manage_scheduled_jobs read with the selected runId for saved content, source evidence and delivery receipts; use audit for its recorded history. Use get_discover_watchlist_records for saved watchlist configuration and findings, and manage_publishing_feeds to read or propose changes to feed settings, or read_podcast for campaign content. Do not infer publication or full coverage from execution success.' }),
    });
    return () => setAthenaContext(null);
  }, [setAthenaContext, selected, runId, tab, view, runs, loading, hasLoaded, error, watchlists.data, watchlists.error, feeds.data, feeds.error, routines.data, routines.error, internalRoutines.data, internalRoutines.error, editingRoutine, campaigns, publishingContent.error, publishingContent.isError]);
  useEffect(() => {
    if (!linkedRun) return;
    let active = true;
    void api.jobs<JobRun>(`/runs/${encodeURIComponent(linkedRun)}`).then(run => { if (active) setView(run); })
      .catch(err => { if (active) setError(describeApiError(err)); });
    return () => { active = false; };
  }, [linkedRun]);
  useEffect(() => {
    if (!runId) return;
    let active = true;
    const timer = window.setInterval(() => {
      void api.jobs<JobRun>(`/runs/${runId}`).then(run => { if (active) setView(run); })
        .catch(err => { if (active) setError(describeApiError(err)); });
    }, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [runId]);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: PointerEvent): void => {
      if (event.target instanceof Element && !event.target.closest('.kh-jobs__row')) setMenu(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [menu]);
  async function act(action: () => Promise<unknown>): Promise<void> {
    setBusy(true); setError('');
    try { await action(); await load(); }
    catch (err) { setError(describeApiError(err)); }
    finally { setBusy(false); }
  }
  function edit(job: ManagedJob | 'new'): void {
    discussionRequest.current += 1;
    const d = job === 'new' ? initial : job.definition;
    setDefinition(structuredClone(d)); setTimes(d.schedule.times.join(', '));
    setEnabled(job === 'new' ? false : job.enabled); setNext([]); setEditing(job);
  }
  function updated(): JobDefinition { return { ...definition, schedule: { ...definition.schedule, times: times.split(',').map(t => t.trim()) } }; }
  const folders = devices.find(d => d.id === definition.deviceId)?.folders ?? [];
  const readsFolder = definition.kind === 'm365-import' || definition.kind === 'meeting-transcripts';
  const localFiles = readsFolder || definition.outputs.includes('file');
  const generates = definition.kind === 'prompt' || definition.kind === 'weekly-microsoft';
  const publishes = definition.outputs.some(output => ['slack', 'blog', 'bluesky', 'linkedin'].includes(output));
  function filterJob(id: string): void {
    setParams(id ? { jobId: id } : {}, { replace: true, state: location.state });
    setOffset(0); setAuditOffset(0);
  }
  function discuss(job: ManagedJob): void {
    const request = ++discussionRequest.current;
    void requiredPromptGuidance('job-discuss', { jobId: job.id }).then(prompt => {
      if (request !== discussionRequest.current) return;
      openAthena(prompt, { type: 'job', id: job.id, title: job.definition.name, detail: JSON.stringify(job) });
      onClose?.();
    }).catch((err: unknown) => { if (request === discussionRequest.current) setError(describeApiError(err)); });
  }
  function discussDraft(): void {
    if (!editing) return;
    const snapshot = JSON.stringify({ editing, definition, times });
    const context = {
      type: 'job', title: definition.name || 'New job',
      detail: JSON.stringify({ ...(editing !== 'new' ? { id: editing.id, revision: editing.revision } : {}), definition: updated() }),
    };
    const request = ++discussionRequest.current;
    void requiredPromptGuidance('job-draft-discuss').then(prompt => {
      if (request !== discussionRequest.current) return;
      if (JSON.stringify(editorSnapshot.current) !== snapshot) {
        setError('The job configuration changed while preparing the question. Review it and try again.');
        return;
      }
      openAthena(prompt, context);
      setEditing(null); onClose?.();
    }).catch((err: unknown) => { if (request === discussionRequest.current) setError(describeApiError(err)); });
  }
  function closeRun(): void {
    setView(null);
    if (linkedRun) filterJob(selected);
  }
  const waitingForFile = view?.status === 'waiting-file';
  const waitingForDevice = view?.status === 'waiting-device';
  const waitingForInput = waitingForFile || waitingForDevice;
  return <div className="kh-jobs kh-jobs--manager" aria-busy={busy || loading}>
    <header className="kh-jobs__header"><p>Prompts, imports and publishing, on your schedule.<br /><span className="kh-jobs__muted">Set them up here or talk them through with Athena.</span></p>
      <button className="kh-jobs__primary" type="button" onClick={() => edit('new')}><Add size={16} />New job</button></header>
    {error && <p role="alert" className="kh-jobs__error">{error}</p>}
    <nav className="kh-jobs__tabs" aria-label="Jobs views">
      <button type="button" aria-pressed={tab === 'schedules'} onClick={() => setTab('schedules')}>Schedules</button>
      <button type="button" aria-pressed={tab === 'runs'} onClick={() => setTab('runs')}>Runs & approvals</button>
      <button type="button" aria-pressed={tab === 'audit'} onClick={() => setTab('audit')}>Audit log</button>
    </nav>
    {loading && <p className="kh-jobs__empty" role="status">Loading jobs…</p>}
    {!loading && tab === 'schedules' && <section aria-label="Scheduled jobs" className="kh-jobs__list">
      {jobs.map(job => {
        const d = job.definition;
        const needsSetup = (d.kind === 'm365-import' || d.kind === 'meeting-transcripts') && (!d.deviceId || !d.inputFolder);
        return <article className={`kh-jobs__row${job.id === selected ? ' kh-jobs__row--selected' : ''}`} key={job.id}
          onKeyDown={event => {
            if (event.key === 'Escape' && menu === job.id) {
              event.preventDefault(); event.stopPropagation(); setMenu(null); menuTrigger.current?.focus();
            }
          }}>
          <CalendarTools size={20} className="kh-jobs__row-icon" />
          <div className="kh-jobs__identity"><button className="kh-jobs__name" type="button" onClick={() => edit(job)}>{d.name}</button>
            <p className="kh-jobs__muted">{jobKinds[d.kind]}{d.outputs.length > 0 && ` · ${d.outputs.map(output => outputNames[output]).join(', ')}`}</p>
            {d.outputs.some(output => ['slack', 'blog', 'bluesky', 'linkedin'].includes(output)) && <span className="kh-jobs__meta">{d.kind === 'weekly-microsoft' || d.approval === 'automatic' ? 'Automatic publishing' : 'Approval before publishing'}</span>}
          </div>
          <div className="kh-jobs__schedule"><span>{scheduleLabel(d.schedule)}</span>
            <span className="kh-jobs__meta">{d.schedule.timezone}</span>
            <span className="kh-jobs__meta">{job.enabled ? `Next ${date(job.nextAt, d.schedule.timezone)}` : needsSetup ? 'Choose a desktop and folder to start' : 'No upcoming runs'}</span>
            {d.deviceId && <span className="kh-jobs__meta">Desktop seen {date(devices.find(device => device.id === d.deviceId)?.seenAt ?? null)}</span>}
          </div>
          <span className={`kh-jobs__status${job.enabled ? ' kh-jobs__status--enabled' : needsSetup ? ' kh-jobs__status--setup' : ''}`}>{job.enabled ? 'Active' : needsSetup ? 'Needs setup' : 'Paused'}</span>
          <div className="kh-jobs__row-actions">
            <button className="kh-jobs__configure" type="button" aria-label={`Configure ${d.name}`} onClick={() => edit(job)}>{needsSetup ? 'Set up' : 'Edit'}<ChevronRight size={16} /></button>
              <button className="kh-jobs__icon-button" type="button" aria-label={`More actions for ${d.name}`} aria-expanded={menu === job.id} aria-controls={menu === job.id ? `job-actions-${job.id}` : undefined}
                onClick={event => { menuTrigger.current = event.currentTarget; setMenu(menu === job.id ? null : job.id); }}><OverflowMenuVertical size={20} /></button>
          </div>
              {menu === job.id && <div className="kh-jobs__menu" id={`job-actions-${job.id}`} role="group" aria-label={`Actions for ${d.name}`}
                onClick={() => { setMenu(null); menuTrigger.current?.focus(); }}>
                <button type="button" onClick={() => discuss(job)}>Design with Athena</button>
                {job.enabled && <button type="button" disabled={busy} onClick={() => { void act(async () => {
                  if (await confirmDialog(d.kind === 'weekly-microsoft' ? 'Run the saved weekly update now? It will be reviewed and then delivered to its configured destinations.' : 'Run this job now with its saved settings? It uses the saved review and approval settings before delivering to its destinations.', { title: d.name, confirmLabel: 'Run now' })) {
                    setView(await api.jobs<JobRun>(`/${job.id}/run`, 'POST', { preview: false }));
                  }
                }); }}>Run now</button>}
                <button type="button" disabled={busy} onClick={() => { void act(async () => setView(await api.jobs<JobRun>(`/${job.id}/run`, 'POST', { preview: true }))); }}>Preview output</button>
                <button type="button" onClick={() => { filterJob(job.id); setTab('runs'); }}>Run history</button>
                {job.enabled && <button type="button" disabled={busy} onClick={() => { void act(() => api.jobs(`/${job.id}/pause`, 'POST', {})); }}>Pause schedule</button>}
                <button className="kh-jobs__danger" type="button" disabled={busy} onClick={() => { void act(async () => {
                  if (await confirmDialog('Archive this job? Its schedule stops; all run and audit history is retained.', { title: d.name, confirmLabel: 'Archive', tone: 'danger' })) await api.jobs(`/${job.id}/archive`, 'POST', {});
                }); }}>Archive job</button>
              </div>}
        </article>;
      })}
      {hasLoaded && !jobs.length && <div className="kh-jobs__empty"><h3>No scheduled jobs yet</h3><p>Create a job or ask Athena to help you design one.</p></div>}
    </section>}
    {!loading && tab === 'schedules' && <section className="kh-jobs__built-in" aria-label="Built-in routines">
      <h2>Built-in routines</h2>
      <p className="kh-jobs__muted">Some system routines are not yet listed here.</p>
      <section className="kh-jobs__routine-group" aria-label="Maintenance routines">
      <h3>Maintenance routines</h3>
      <p className="kh-jobs__muted">Settings are saved in the shared database. Production applies them only when a compatible backend is deployed. Pausing does not cancel running work.</p>
      {routines.isLoading && <p role="status">Loading maintenance routines…</p>}
      {routines.isError && <p className="kh-jobs__error" role="alert">Maintenance routines unavailable: {describeApiError(routines.error)} <button type="button" onClick={() => { void routines.refetch(); }}>Retry</button></p>}
      {routines.data && <div className="kh-jobs__list kh-jobs__list--built-in">
        {routines.data.map(routine => <article className="kh-jobs__row" key={routine.id}>
          <CalendarTools size={20} className="kh-jobs__row-icon" />
          <div className="kh-jobs__identity"><strong>{routine.name}</strong><p>{routine.description}</p></div>
          <div className="kh-jobs__schedule"><span>{builtinScheduleLabel(routine.schedule)}</span>
            <span className="kh-jobs__meta">{routine.lastRun ? `Last attempt ${date(routine.lastRun.startedAt)} · ${routine.lastRun.status}` : 'No scheduler claim recorded'}</span></div>
          <span className={`kh-jobs__status${routine.enabled ? ' kh-jobs__status--enabled' : ''}`}>{routine.enabled ? 'Enabled' : 'Paused'}</span>
          <button className="kh-jobs__configure" type="button" onClick={() => setEditingRoutine(structuredClone(routine))}>Edit<ChevronRight size={16} /></button>
        </article>)}
      </div>}
      </section>
      <section className="kh-jobs__routine-group" aria-label="Event-driven and internal routines">
      <h3>Event-driven and internal routines</h3>
      <p className="kh-jobs__muted">These routines support normal application operations. Their execution status is not available here; existing configuration remains in its usual location.</p>
      {internalRoutines.isLoading && <p role="status">Loading internal routines…</p>}
      {internalRoutines.isError && <p className="kh-jobs__error" role="alert">Internal routines unavailable: {describeApiError(internalRoutines.error)} <button type="button" onClick={() => { void internalRoutines.refetch(); }}>Retry</button></p>}
      {internalRoutines.data && <div className="kh-jobs__list kh-jobs__list--built-in">
        {internalRoutines.data.map(routine => <article className="kh-jobs__row" key={routine.id}>
          <CalendarTools size={20} className="kh-jobs__row-icon" />
          <div className="kh-jobs__identity"><strong>{routine.name}</strong><p>{routine.description}</p></div>
          <div className="kh-jobs__schedule"><span>{routine.trigger}</span><span className="kh-jobs__meta">{routine.availability}</span></div>
          {routine.configurationPath && <Link to={routine.configurationPath} state={location.state}>Open settings</Link>}
        </article>)}
      </div>}
      </section>
      <section className="kh-jobs__routine-group" aria-label="Watchlist routines">
      <h3>Watchlist routines</h3>
      <p className="kh-jobs__muted">Monitoring is configured in each watchlist.</p>
      {watchlists.isLoading && <p role="status">Loading watchlists…</p>}
      {watchlists.isError && <p className="kh-jobs__error" role="alert">Watchlists unavailable: {describeApiError(watchlists.error)} <button type="button" onClick={() => { void watchlists.refetch(); }}>Retry</button></p>}
      {watchlists.data?.length === 0 && <p className="kh-jobs__muted">No watchlists configured.</p>}
      {watchlists.data && watchlists.data.length > 0 && <div className="kh-jobs__list kh-jobs__list--built-in">
        {watchlists.data.map(item => <article className="kh-jobs__row" key={item.id}>
          <CalendarTools size={20} className="kh-jobs__row-icon" />
          <div className="kh-jobs__identity"><strong>{item.config.name}</strong><p>{item.config.question}</p></div>
          <div className="kh-jobs__schedule"><span>{item.config.paused ? 'Monitoring paused' : `Next due ${date(item.nextRunAt)}`}</span>
            <span className="kh-jobs__meta">{item.lastRun ? `Last check ${date(item.lastRun.startedAt)} · ${item.lastRun.status.replace(/_/g, ' ')}` : 'No recorded check'}</span>
          </div>
          <span className={`kh-jobs__status${item.config.paused ? '' : ' kh-jobs__status--enabled'}`}>{item.config.paused ? 'Paused' : 'Enabled'}</span>
          <Link to={`/discover?watchlistId=${encodeURIComponent(item.id)}`} aria-label={`Open ${item.config.name} watchlist`}>Open watchlist</Link>
        </article>)}
      </div>}
      </section>
      <section className="kh-jobs__routine-group" aria-label="Publishing routines">
      <h3>Publishing routines</h3>
      <p className="kh-jobs__muted">Posting settings and approvals remain in Publishing.</p>
      {feeds.isLoading && <p role="status">Loading publishing settings…</p>}
      {feeds.isError && <p className="kh-jobs__error" role="alert">Publishing settings unavailable: {describeApiError(feeds.error)} <button type="button" onClick={() => { void feeds.refetch(); }}>Retry</button></p>}
      {feeds.data?.length === 0 && <p className="kh-jobs__muted">No publishing feeds configured.</p>}
      {feeds.data && feeds.data.length > 0 && <div className="kh-jobs__list kh-jobs__list--built-in">
        {feeds.data.map(feed => <article className="kh-jobs__row" key={feed.id}>
          <CalendarTools size={20} className="kh-jobs__row-icon" />
          <div className="kh-jobs__identity"><strong>{feed.id === 'bluesky' ? 'Bluesky' : 'Blog / LinkedIn'}</strong>
            <p>Discover publishing</p></div>
          <div className="kh-jobs__schedule"><span>{feed.policy.days.map(day => weekdays[day]).join(', ')} · {String(feed.policy.startHour).padStart(2, '0')}:00–{String(feed.policy.endHour).padStart(2, '0')}:00</span>
            <span className="kh-jobs__meta">{feed.policy.timezone}</span></div>
          <span className={`kh-jobs__status${feed.enabled ? ' kh-jobs__status--enabled' : ''}`}>{feed.enabled ? 'Enabled' : 'Paused'}</span>
          <Link to="/publishing?settings=1" state={location.state} aria-label={`Open ${feed.id === 'bluesky' ? 'Bluesky' : 'Blog / LinkedIn'} publishing settings`}>Open publishing</Link>
        </article>)}
      </div>}
      </section>
      <section className="kh-jobs__routine-group" aria-label="Podcast campaign routines">
        <h3>Podcast campaigns</h3>
        <p className="kh-jobs__muted">Pending campaign posts and their settings remain in their episode or show notes.</p>
        {publishingContent.isLoading && <p role="status">Loading campaigns…</p>}
        {publishingContent.isError && <p className="kh-jobs__error" role="alert">Campaigns unavailable: {describeApiError(publishingContent.error)} <button type="button" onClick={() => { void publishingContent.refetch(); }}>Retry</button></p>}
        {!publishingContent.isLoading && !publishingContent.isError && campaigns.length === 0 && <p className="kh-jobs__muted">No pending campaign posts.</p>}
        {campaigns.length > 0 && <div className="kh-jobs__list kh-jobs__list--built-in">
          {campaigns.map(campaign => {
            const first = campaign.posts[0]!;
            const next = campaign.posts.find(post => post.scheduledAt)?.scheduledAt ?? null;
            const state = !first.approved ? 'Draft' : campaign.posts.every(post => post.paused) ? 'Paused' : 'Scheduled';
            return <article className="kh-jobs__row" key={campaign.noteId}>
              <CalendarTools size={20} className="kh-jobs__row-icon" />
              <div className="kh-jobs__identity"><strong>{campaign.title}</strong><p>{campaign.posts.length} pending {campaign.posts.length === 1 ? 'post' : 'posts'}</p></div>
              <div className="kh-jobs__schedule"><span>{next ? `${first.approved ? 'Next' : 'Proposed'} ${date(next)}` : 'No scheduled time'}</span>
                <span className="kh-jobs__meta">Individual post state is available in the campaign.</span></div>
              <span className="kh-jobs__status">{state}</span>
              <Link to={`/think?noteId=${encodeURIComponent(campaign.noteId)}&panel=campaign`} aria-label={`Open ${campaign.title} campaign`}>Open campaign</Link>
            </article>;
          })}
        </div>}
      </section>
    </section>}
    {!loading && tab !== 'schedules' && <section className="kh-jobs__section" aria-label={tab === 'runs' ? 'Run history and approvals' : 'Audit log'}>
      <div className="kh-jobs__filters">
        <label>Job<select value={selected} onChange={e => filterJob(e.target.value)}>
          <option value="">All jobs</option>{jobs.map(j => <option key={j.id} value={j.id}>{j.definition.name}</option>)}</select></label>
        <label>Status<select value={status} onChange={e => { setStatus(e.target.value); setOffset(0); setAuditOffset(0); }}>
          <option value="">All statuses</option>{['queued', 'running', 'waiting-file', 'waiting-device', 'awaiting-approval', 'succeeded', 'partial', 'failed', 'unconfirmed', 'missed', 'rejected'].map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></label>
        <label>Since<input type="date" value={from} onChange={e => { setFrom(e.target.value); setOffset(0); setAuditOffset(0); }} /></label>
      </div>
      {tab === 'runs' ? <>
      <div className="kh-jobs__runs">{runs.map(run => <button className="kh-jobs__run" type="button" key={run.id} onClick={() => { setReconcile(''); setView(run); }}>
        <strong>{run.definition.name}{run.preview ? ' (preview)' : ''}</strong><span className="kh-jobs__status">{runStatusLabel(run)}{run.diagnostics?.deadlineExceeded ? ' · Deadline exceeded' : ''}</span><span>{date(run.scheduledAt)} · v{run.revision}{run.diagnostics?.elapsedFromScheduleMs != null ? ` · ${Math.round(run.diagnostics.elapsedFromScheduleMs / 60000)} min from schedule to recorded finish` : ''}</span>
      </button>)}</div>
      {hasLoaded && !runs.length && <div className="kh-jobs__empty"><h3>No runs to show</h3><p>{selected || status || from ? 'Try a different job, status or date.' : 'Scheduled runs and previews will appear here, along with anything needing approval.'}</p></div>}
      {(offset > 0 || runs.length >= 25) && <div className="kh-jobs__actions"><button type="button" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 25))}>Newer</button>
        <button type="button" disabled={runs.length < 25} onClick={() => setOffset(offset + 25)}>Older</button></div>
      }</> : <>
      {events.map(event => <details className="kh-jobs__event" key={event.id}><summary>{date(event.createdAt)} · {event.event} · {event.actor}</summary><JobArtifacts value={event.detail} />
        {event.runId && <button type="button" onClick={() => { void act(async () => setView(await api.jobs<JobRun>(`/runs/${event.runId}`))); }}>Open run</button>}</details>)}
      {hasLoaded && !events.length && <div className="kh-jobs__empty"><h3>No audit events to show</h3><p>Configuration changes, approvals and delivery outcomes are recorded here.</p></div>}
      {(auditOffset > 0 || events.length >= 50) && <div className="kh-jobs__actions"><button type="button" disabled={!auditOffset} onClick={() => setAuditOffset(Math.max(0, auditOffset - 50))}>Newer events</button>
        <button type="button" disabled={events.length < 50} onClick={() => setAuditOffset(auditOffset + 50)}>Older events</button></div>
      }</>}
    </section>}
    {editingRoutine && <AppDialog title={`Configure ${editingRoutine.name}`} settings onClose={() => setEditingRoutine(null)} actions={<>
      <button className="kh-dialog__button" type="button" onClick={() => setEditingRoutine(null)}>Cancel</button>
      <button className="kh-dialog__button kh-dialog__button--primary" type="button" disabled={busy} onClick={() => { void act(async () => {
        await api.jobs(`/builtin/${encodeURIComponent(editingRoutine.id)}`, 'PUT', editingRoutine);
        await routines.refetch(); setEditingRoutine(null);
      }); }}>{busy ? 'Saving…' : 'Save routine'}</button></>}>
      <div className="kh-jobs kh-jobs__editor">
        <p>{editingRoutine.description}</p>
        <section className="kh-jobs__form-section"><h3>Schedule</h3>
          {editingRoutine.schedule.kind === 'startup' ? <p className="kh-jobs__muted">Runs when a production server starts.</p>
            : editingRoutine.schedule.kind === 'interval' ? <label>Interval in minutes
            <input type="number" min={editingRoutine.id === 'build-poll' ? 1 : 5} max={10080} step={editingRoutine.id === 'build-poll' ? 1 : 5} value={editingRoutine.schedule.minutes}
              onChange={event => setEditingRoutine({ ...editingRoutine, schedule: { kind: 'interval', minutes: Number(event.target.value) } })} />
            {editingRoutine.id !== 'build-poll' && <span className="kh-jobs__muted">Choose a multiple of five minutes; scheduling is checked every five minutes.</span>}
          </label> : editingRoutine.schedule.kind === 'window' ? <div className="kh-jobs__field-grid">
            <label>Start hour (24-hour, {editingRoutine.schedule.timezone})
              <input type="number" min={0} max={23} step={1} value={editingRoutine.schedule.startHour} onChange={event => {
                if (editingRoutine.schedule.kind === 'window') setEditingRoutine({ ...editingRoutine, schedule: { ...editingRoutine.schedule, startHour: Number(event.target.value) } });
              }} />
            </label>
            <label>End hour (exclusive)
              <input type="number" min={1} max={24} step={1} value={editingRoutine.schedule.endHour} onChange={event => {
                if (editingRoutine.schedule.kind === 'window') setEditingRoutine({ ...editingRoutine, schedule: { ...editingRoutine.schedule, endHour: Number(event.target.value) } });
              }} />
            </label>
          </div> : <>
            {editingRoutine.schedule.kind === 'weekly' && <label>Day
              <select value={editingRoutine.schedule.day} onChange={event => {
                if (editingRoutine.schedule.kind === 'weekly') setEditingRoutine({ ...editingRoutine, schedule: { ...editingRoutine.schedule, day: Number(event.target.value) } });
              }}>{weekdays.map((day, index) => <option value={index} key={day}>{day}</option>)}</select>
            </label>}
            {editingRoutine.schedule.kind === 'weekdays' && <fieldset><legend>Run on</legend>
              <div className="kh-jobs__choices">{weekdays.map((day, index) => <label key={day}>
                <input type="checkbox" checked={editingRoutine.schedule.kind === 'weekdays' && editingRoutine.schedule.days.includes(index)} onChange={event => {
                  if (editingRoutine.schedule.kind === 'weekdays') setEditingRoutine({ ...editingRoutine, schedule: { ...editingRoutine.schedule,
                    days: event.target.checked ? [...editingRoutine.schedule.days, index].sort() : editingRoutine.schedule.days.filter(value => value !== index) } });
                }} />{day}</label>)}</div>
            </fieldset>}
            <label>Hour (24-hour, {editingRoutine.schedule.timezone})
              <input type="number" min={0} max={23} step={1} value={editingRoutine.schedule.hour} onChange={event => {
                if (editingRoutine.schedule.kind !== 'interval' && editingRoutine.schedule.kind !== 'window' && editingRoutine.schedule.kind !== 'startup') setEditingRoutine({ ...editingRoutine, schedule: { ...editingRoutine.schedule, hour: Number(event.target.value) } });
              }} />
            </label>
          </>}
        </section>
        <label className="kh-jobs__check"><input type="checkbox" checked={editingRoutine.enabled}
          onChange={event => setEditingRoutine({ ...editingRoutine, enabled: event.target.checked })} />Enable this production routine</label>
        {error && <p role="alert" className="kh-jobs__error">{error}</p>}
      </div>
    </AppDialog>}
    {editing && <AppDialog title={editing === 'new' ? 'Create job' : 'Configure job'} settings onClose={() => { discussionRequest.current += 1; setEditing(null); }} actions={<>
      <button className="kh-dialog__button" type="button" onClick={() => { discussionRequest.current += 1; setEditing(null); }}>Cancel</button>
      <button className="kh-dialog__button kh-dialog__button--primary" type="button" disabled={busy} onClick={() => { void act(async () => {
        await api.jobs(editing === 'new' ? '' : `/${editing.id}`, editing === 'new' ? 'POST' : 'PUT', { definition: updated(), enabled, revision: editing === 'new' ? 0 : editing.revision }); setEditing(null);
      }); }}>{busy ? 'Saving…' : 'Save job'}</button></>}>
      <div className="kh-jobs kh-jobs__editor">
        <div className="kh-jobs__assist"><p className="kh-jobs__muted">Need help with the prompt or workflow?</p><button type="button" onClick={discussDraft}>Discuss with Athena</button></div>
        <section className="kh-jobs__form-section"><h3>Job details</h3><div className="kh-jobs__field-grid">
        <label>Name<input data-dialog-autofocus value={definition.name} onChange={e => setDefinition({ ...definition, name: e.target.value })} /></label>
        <label>Action<select value={definition.kind} onChange={e => setDefinition({ ...definition, kind: e.target.value as JobDefinition['kind'], outputs: e.target.value === 'prompt' || e.target.value === 'weekly-microsoft' ? ['think'] : [] })}>
          <option value="prompt">Scheduled Athena prompt</option><option value="content-sync">Content sync</option><option value="m365-import">Ingest M365 Markdown report</option><option value="meeting-transcripts">Import meeting transcripts as notes</option><option value="weekly-microsoft">Weekly Microsoft updates</option><option value="discover-picks">Choose Discover articles worth posting today</option><option value="task-review">Review open tasks for Athena help</option><option value="publishing-picks">Choose publishing drafts worth approving today</option>
          <option value="goals-brief">Weekly goal moves</option><option value="goals-scorecard">Friday scorecard</option><option value="deal-desk">Imagine deal desk</option><option value="meeting-prep">Meeting prep</option><option value="cfp-shortlist">CFP shortlist</option><option value="goal-review">Monthly goal review</option></select></label>
        </div>
        {generates && <label>Prompt and editorial instructions<textarea rows={5} value={definition.prompt} onChange={e => setDefinition({ ...definition, prompt: e.target.value })} /></label>}
        {definition.kind === 'goal-review' && <p className="kh-jobs__muted">Each scheduled check reviews goals at most once per month. Proposed changes require your approval.</p>}
        </section>
        <section className="kh-jobs__form-section"><h3>Schedule</h3>
        <div className="kh-jobs__field-grid">
        <label>Timezone<input spellCheck={false} value={definition.schedule.timezone} onChange={e => setDefinition({ ...definition, schedule: { ...definition.schedule, timezone: e.target.value } })} /></label>
        <label>Times (24-hour, comma separated)<input spellCheck={false} value={times} onChange={e => setTimes(e.target.value)} /></label>
        </div>
        <fieldset><legend>Run on</legend>
        <div className="kh-jobs__actions"><button type="button" onClick={() => setDefinition({ ...definition, schedule: { ...definition.schedule, days: [1, 2, 3, 4, 5] } })}>Workdays</button><button type="button" onClick={() => setDefinition({ ...definition, schedule: { ...definition.schedule, days: [0, 1, 2, 3, 4, 5, 6] } })}>Full week</button></div>
        <div className="kh-jobs__choices">{['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, i) => <label key={day}>
          <input type="checkbox" checked={definition.schedule.days.includes(i)} onChange={e => setDefinition({ ...definition, schedule: { ...definition.schedule, days: e.target.checked ? [...definition.schedule.days, i].sort() : definition.schedule.days.filter(d => d !== i) } })} />{day}</label>)}</div></fieldset>
        <div><button type="button" disabled={busy} onClick={() => { void act(async () => setNext(await api.jobs<string[]>('/schedule-preview', 'POST', { definition: updated() }))); }}>Check next five runs</button></div>
        {!!next.length && <p className="kh-jobs__muted">{next.map(t => date(t, definition.schedule.timezone)).join(' · ')}</p>}
        </section>
        {generates && <section className="kh-jobs__form-section"><h3>Output & publishing</h3>
        <fieldset><legend>Save or send to</legend><div className="kh-jobs__choices">{outputChoices.map(o => <label key={o}><input type="checkbox" checked={definition.outputs.includes(o)} onChange={e => setDefinition({ ...definition, outputs: e.target.checked ? [...definition.outputs, o] : definition.outputs.filter(x => x !== o) })} />{outputNames[o]}</label>)}</div></fieldset>
        {publishes && definition.kind === 'weekly-microsoft' && <p className="kh-jobs__muted">The saved weekly schedule authorizes automatic delivery after preparation.</p>}
        {publishes && definition.kind !== 'weekly-microsoft' && <label>Publishing mode<select value={definition.approval} onChange={e => setDefinition({ ...definition, approval: e.target.value as JobDefinition['approval'] })}>
          <option value="required">Require approval before delivery</option><option value="automatic">Automatically deliver to configured destinations</option></select></label>
        }</section>}
        {localFiles && <section className="kh-jobs__form-section"><h3>Desktop files</h3>
        <label>Desktop device<select value={definition.deviceId} onChange={e => setDefinition({ ...definition, deviceId: e.target.value, inputFolder: '', outputFolder: '' })}>
          <option value="">Cloud only / not configured</option>{devices.map(d => <option key={d.id} value={d.id}>{d.name} · seen {date(d.seenAt)}</option>)}</select></label>
        {readsFolder && <label>Authorised input folder<select value={definition.inputFolder} onChange={e => setDefinition({ ...definition, inputFolder: e.target.value })}><option value="">Select folder</option>{folders.map(f => <option key={f.id} value={f.path}>{f.path}</option>)}</select></label>}
        {definition.outputs.includes('file') && <label>Authorised Markdown output folder<select value={definition.outputFolder} onChange={e => setDefinition({ ...definition, outputFolder: e.target.value })}><option value="">Select folder</option>{folders.map(f => <option key={f.id} value={f.path}>{f.path}</option>)}</select></label>}
        <p className="kh-jobs__muted">Grant folders in Athena Desktop → Library → Folders on this PC. File jobs wait while the desktop is offline.</p>
        {definition.kind === 'm365-import' && <p className="kh-jobs__muted">Imports wait for the dated M365 report until the next occurrence. This schedules pickup, not report generation.</p>}
        {definition.kind === 'meeting-transcripts' && <p className="kh-jobs__muted">Each new Transcript-*.md file in this folder becomes one meeting note: an Athena summary above the full transcript. Existing notes are never overwritten.</p>}
        {definition.outputs.includes('file') && <p className="kh-jobs__muted">Each run writes a unique Markdown file without overwriting existing content.</p>}
        </section>}
        <label className="kh-jobs__check"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />Enable this schedule with the settings and permissions above</label>
        {editing !== 'new' && <details className="kh-jobs__event"><summary>Saved version & manual run</summary>
          <p className="kh-jobs__muted">Version {editing.revision}. A manual run uses saved settings, not the edits above.</p>
          <button type="button" disabled={busy || !editing.enabled} onClick={() => { void act(async () => {
            if (await confirmDialog('Run the saved configuration now, using its saved approval and publishing permissions? Unsaved edits are not included.', { title: editing.definition.name, confirmLabel: 'Run now' })) {
              await api.jobs(`/${editing.id}/run`, 'POST', { preview: false }); setEditing(null);
            }
          }); }}>Run saved version now</button>
        </details>}
        {error && <p role="alert" className="kh-jobs__error">{error}</p>}
      </div>
    </AppDialog>}
    {view && <AppDialog title={`${view.definition.name} — ${runStatusLabel(view)}`} settings onClose={closeRun} actions={<>
      <button className="kh-dialog__button" type="button" onClick={() => { void act(async () => setView(await api.jobs<JobRun>(`/runs/${view.id}`))); }}>Refresh</button>
      {view.status === 'awaiting-approval' && view.definition.kind !== 'weekly-microsoft' && <><button className="kh-dialog__button" disabled={busy} type="button" onClick={() => { void act(async () => setView(await api.jobs<JobRun>(`/runs/${view.id}/decision`, 'POST', { approve: false }))); }}>Reject</button>
        <button className="kh-dialog__button kh-dialog__button--primary" disabled={busy} type="button" onClick={() => { void act(async () => setView(await api.jobs<JobRun>(`/runs/${view.id}/decision`, 'POST', { approve: true }))); }}>Approve shown content</button></>}
      {['failed', 'partial'].includes(view.status) && <button className="kh-dialog__button" disabled={busy} type="button" onClick={() => { void act(async () => { await api.jobs(`/runs/${view.id}/retry`, 'POST', {}); setView(await api.jobs<JobRun>(`/runs/${view.id}`)); }); }}>Re-run</button>}
    </>}>
      <div className="kh-jobs"><JobSummary definition={view.definition} /><p>Occurrence: {date(view.scheduledAt)} · Version {view.revision} · {view.preview ? 'Preview — no delivery' : 'Live run'}</p>
        {view.diagnostics ? <section className="kh-jobs__diagnostics" aria-label="Run timing and source coverage">
          <h3>{waitingForFile ? 'Waiting for the dated report' : waitingForDevice ? 'Waiting for the desktop' : 'Timing and source coverage'}</h3>
          {waitingForFile ? <p className="kh-jobs__muted">This occurrence has not started processing. It will begin when the configured desktop finds the dated M365 report in the authorised input folder.</p>
            : waitingForDevice ? <p className="kh-jobs__muted">This run is waiting for the configured desktop to complete its file step. Any recorded work and output are shown below.</p>
              : null}
          {!waitingForFile && <>
            <p>Started: {view.diagnostics.startedAt ? date(view.diagnostics.startedAt) : 'Not recorded'} · Finished: {view.diagnostics.finishedAt ? date(view.diagnostics.finishedAt) : 'Not recorded'}</p>
            <p>Start delay: {view.diagnostics.startDelayMs === null ? 'Unknown' : `${Math.round(view.diagnostics.startDelayMs / 60000)} min`} · Schedule to recorded finish: {view.diagnostics.elapsedFromScheduleMs === null ? 'Unknown' : `${Math.round(view.diagnostics.elapsedFromScheduleMs / 60000)} min`}</p>
          </>}
          <p className={view.diagnostics.deadlineExceeded ? 'kh-jobs__warning' : 'kh-jobs__muted'}>Deadline: {date(view.deadline)}{view.diagnostics.deadlineExceeded ? ' — exceeded' : ''}{!waitingForInput && view.diagnostics.blockingStage ? ` · Current stage: ${view.diagnostics.blockingStage}` : ''}</p>
          {view.diagnostics.sourceWarnings.map(source => <div key={source.source} className="kh-jobs__warning">
            <strong>{source.source}: {source.errors} source error{source.errors === 1 ? '' : 's'}</strong>
            <JobArtifacts value={source.failures.length ? source.failures : { note: 'No structured remediation recorded. Inspect this source’s sync diagnostics.' }} />
          </div>)}
          {!waitingForInput && <p className="kh-jobs__muted">{view.diagnostics.note}</p>}
        </section> : <p className="kh-jobs__muted">Timing and source-coverage diagnostics are unavailable from this server.</p>}
        {view.status === 'awaiting-approval' && <p>{view.definition.kind === 'weekly-microsoft'
          ? 'The saved weekly schedule authorizes this update; it will resume automatically.'
          : 'Approve the exact payloads below. The confirmed public blog URL will be appended to the shown social copy after blog publication.'}</p>}
        {view.steps.map(s => <div className="kh-jobs__event" key={s.key}><strong>{s.key} · {s.status}</strong>
          <p className="kh-jobs__muted">Started: {s.startedAt ? date(s.startedAt) : 'Not recorded'} · Finished: {s.finishedAt ? date(s.finishedAt) : 'Not recorded'}</p>{s.error && <p>{s.error}</p>}
          {s.result !== undefined && <details><summary>Step output</summary><JobArtifacts value={s.result} /></details>}</div>)}
        <h3>Saved output and delivery artifacts</h3><JobArtifacts value={view.artifacts} />
        {view.status === 'unconfirmed' && <div className="kh-jobs__editor"><h3>Reconcile uncertain delivery</h3><p>Check the destination first. Never retry an uncertain post without checking whether it exists.</p>
          <label>Step<select value={reconcile} onChange={e => setReconcile(e.target.value)}><option value="">Select step</option>{view.steps.filter(s => s.status === 'unconfirmed' || s.status === 'running').map(s => <option key={s.key}>{s.key}</option>)}</select></label>
          <label>Confirmed public URL<input spellCheck={false} value={receiptUrl} onChange={e => setReceiptUrl(e.target.value)} /></label>
          <div className="kh-jobs__actions">{[true, false].map(delivered => <button key={String(delivered)} type="button" disabled={busy || !reconcile} onClick={() => { void act(async () => setView(await api.jobs<JobRun>(`/runs/${view.id}/reconcile`, 'POST', { step: reconcile, delivered, url: receiptUrl }))); }}>{delivered ? 'Confirm it was delivered' : 'Confirm nothing was delivered'}</button>)}</div>
        </div>}
        {error && <p role="alert" className="kh-jobs__error">{error}</p>}
        <Link to={`/jobs?jobId=${view.jobId}`} state={location.state} replace onClick={() => { setTab('runs'); setView(null); setOffset(0); setAuditOffset(0); }}>Job history</Link>
      </div>
    </AppDialog>}
  </div>;
}
