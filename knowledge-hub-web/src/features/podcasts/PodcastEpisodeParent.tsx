import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Checkmark } from '@carbon/icons-react';
import { api } from '../../services/api';
import { describeApiError, requireApiData } from '../../services/apiError';
import { extractNoteBlockText, fetchNote, type NoteContentBlock } from '../../notes/noteStorage';
import { athenaLinkText } from '../../notes/linkLabels';
import { deferredView } from '../../utils/deferredView';
import { setPodcastChatBridge } from '../../utils/activeBlockNoteEditor';
import { useAthenaContext } from '../../context/AthenaContext';
import { confirmDialog } from '../../services/appDialogs';
import { rememberAgentJob, useAgentJobs } from '../../services/agentJobStore';
import { isActiveAgentJob } from '../../types/agentJobs';
import { requestCompletionNotifications } from '../../chat/completionNotification';
import { AthenaRibbon } from '../../components/athena/AthenaRibbon';
import { PodcastCampaign, usePodcastCampaign } from '../../notes/PodcastCampaign';
import type { NoteDocument } from '../../notes/types';
import { PODCAST_EPISODE_TABS, type PodcastEpisode, type PodcastEpisodeTab } from '../../types/podcastEpisodes';

const NoteEditor = deferredView('Podcast episode', async () => ({ default: (await import('../../notes/NoteEditor')).NoteEditor }));
const isTab = (value: string | null): value is PodcastEpisodeTab => PODCAST_EPISODE_TABS.some(tab => tab.key === value);
const HIDDEN = 'cds--visually-hidden';
const formatDate = (value: string | null): string => value
  ? new Date(`${value}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'Not set';

export const PodcastEpisodeParent: React.FC<{
  id: string; actionsSlot: HTMLElement | null; workspaceBusy?: boolean; onOpenNote: (id: string) => void; onOpenMap: (id: string) => void;
  onPresent?: (() => void) | undefined; onStopPresenting?: (() => void) | undefined;
  onSaveReady?: (save: (() => Promise<boolean>) | null) => void;
}> = ({ id, actionsSlot, workspaceBusy = false, onOpenNote, onOpenMap, onPresent, onStopPresenting, onSaveReady }) => {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const initialTab = params.get('tab');
  const [tab, setTab] = useState<PodcastEpisodeTab>(isTab(initialTab) ? initialTab : 'prep');
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stageBusy, setStageBusy] = useState(false);
  const [scriptChatBusy, setScriptChatBusy] = useState(false);
  const scriptChatBusyRef = useRef(false);
  const noteSave = useRef<(() => Promise<boolean>) | null>(null);
  const registerSave = useCallback((save: (() => Promise<boolean>) | null) => { noteSave.current = save; }, []);
  const uid = useId();
  const tabsRef = useRef<HTMLDivElement>(null);
  const query = useQuery({ queryKey: ['podcast-episode', id], queryFn: async () => requireApiData(await api.getPodcastEpisode(id)) });
  const episode = query.data;
  const { jobs: liveJobs } = useAgentJobs(id);
  const history = useQuery({ queryKey: ['podcast-script-jobs', id],
    queryFn: async () => requireApiData(await api.listPodcastScriptJobs(id)),
    refetchInterval: query => query.state.status === 'error'
      || query.state.data?.some(isActiveAgentJob) || liveJobs.some(isActiveAgentJob) ? 5_000 : false });
  const scriptJobMap = new Map((history.data ?? []).map(job => [job.id, job]));
  for (const job of liveJobs) {
    const previous = scriptJobMap.get(job.id);
    if (!previous || isActiveAgentJob(previous) || !isActiveAgentJob(job)) scriptJobMap.set(job.id, job);
  }
  const scriptJobs = [...scriptJobMap.values()]
    .filter(job => job.specialist === 'podcast-script-writer')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const activeScriptJob = scriptJobs.find(isActiveAgentJob);
  const latestScriptJob = activeScriptJob ?? scriptJobs[0];
  const showNotesJobs = [...scriptJobMap.values()].filter(job => job.specialist === 'podcast-show-notes-writer')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const activeShowNotesJob = showNotesJobs.find(isActiveAgentJob);
  const latestShowNotesJob = activeShowNotesJob ?? showNotesJobs[0];
  const teaserJobs = [...scriptJobMap.values()].filter(job => job.specialist === 'podcast-recording-teaser-writer')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const activeTeaserJob = teaserJobs.find(isActiveAgentJob);
  const latestTeaserJob = activeTeaserJob ?? teaserJobs[0];
  const teaserJobId = latestTeaserJob?.id;
  const teaserJobStatus = latestTeaserJob?.status;
  useEffect(() => {
    if (!teaserJobId || (teaserJobStatus !== 'done' && teaserJobStatus !== 'failed')) return;
    void qc.invalidateQueries({ queryKey: ['podcast-campaign', id] });
  }, [id, qc, teaserJobId, teaserJobStatus]);
  const showNotesJobId = latestShowNotesJob?.id;
  const showNotesJobStatus = latestShowNotesJob?.status;
  useEffect(() => {
    if (!showNotesJobId || (showNotesJobStatus !== 'done' && showNotesJobStatus !== 'failed')) return;
    void qc.invalidateQueries({ queryKey: ['podcast-episode', id] });
    void qc.invalidateQueries({ queryKey: ['podcast-script-jobs', id] });
    void qc.invalidateQueries({ queryKey: ['notes-list'] });
  }, [id, qc, showNotesJobId, showNotesJobStatus]);
  const scriptJobId = latestScriptJob?.id;
  const scriptJobStatus = latestScriptJob?.status;
  const [scriptReload, setScriptReload] = useState(0);
  useEffect(() => {
    if (!scriptJobId || (scriptJobStatus !== 'done' && scriptJobStatus !== 'failed')) return;
    void qc.invalidateQueries({ queryKey: ['podcast-episode', id] });
    void qc.invalidateQueries({ queryKey: ['podcast-script-jobs', id] });
    if (scriptJobStatus === 'done') {
      // The worker replaced the linked Script, so the open editor reloads it rather than saving over it.
      void qc.invalidateQueries({ queryKey: ['podcast-episode-document'] }).then(() => { setScriptReload(count => count + 1); });
    }
  }, [id, qc, scriptJobId, scriptJobStatus]);
  const setEpisode = useCallback((next: PodcastEpisode) => { qc.setQueryData(['podcast-episode', id], next); }, [id, qc]);
  const showNotesId = episode?.showNotesNoteId ?? null;
  const scriptNoteId = episode?.scriptNoteId ?? null;
  const documentId = (tab === 'show_notes' || tab === 'campaign') && showNotesId ? showNotesId
    : tab === 'script' ? scriptNoteId ?? `script:${id}` : id;
  const document = useQuery({
    queryKey: ['podcast-episode-document', documentId],
    queryFn: async () => {
      if (documentId === id) qc.setQueryData(['podcast-episode', id], requireApiData(await api.ensurePodcastPrepDocument(id)));
      let noteId = documentId;
      if (tab === 'script' && !scriptNoteId) {
        const linked = requireApiData(await api.ensurePodcastScriptDocument(id));
        qc.setQueryData(['podcast-episode', id], linked);
        if (!linked.scriptNoteId) throw new Error('The linked Script document is unavailable. The episode was not changed.');
        noteId = linked.scriptNoteId;
      }
      const doc = await fetchNote(noteId);
      if (!doc) throw new Error('The document is unavailable.');
      return doc;
    },
    enabled: !!episode, refetchOnWindowFocus: false, staleTime: 30_000,
  });
  const campaign = usePodcastCampaign(showNotesId ?? id, documentId === showNotesId ? document.data?.revision ?? 0 : 0, !!showNotesId);
  const teaser = usePodcastCampaign(id, episode?.revision ?? 0, !!episode?.transcript);
  const busy = stageBusy || scriptChatBusy || workspaceBusy;
  const { setAthenaContext } = useAthenaContext();
  useEffect(() => {
    if (!document.data || !episode) return;
    const note = document.data;
    // Only these tabs display the loaded document's body; Transcript, Campaign and Show Notes before creation show stage panels.
    const bodyOnScreen = tab === 'prep' || tab === 'script' || (tab === 'show_notes' && !!showNotesId);
    let detail = '';
    if (bodyOnScreen) try {
      const blocks: unknown = JSON.parse(note.contentJson);
      if (Array.isArray(blocks)) detail = extractNoteBlockText(blocks as NoteContentBlock[], athenaLinkText);
    } catch { /* an unreadable body stays out of the context */ }
    const stageOnScreen = tab === 'transcript'
      ? (episode.transcript
        ? `Transcript on screen: ${episode.transcriptFilename ?? 'uploaded file'}${episode.transcriptUploadedAt ? `, uploaded ${episode.transcriptUploadedAt}` : ''}, ${episode.transcript.length} characters. Its text is not included here.\n`
        : 'Transcript on screen: none uploaded.\n')
      : tab === 'show_notes' && !showNotesId ? 'Show Notes on screen: not created yet.\n'
      : tab === 'campaign' ? 'Campaign on screen: recording teaser and launch campaign panels. Their posts are not included here.\n'
      : '';
    const scriptContext = `Podcast episode: ${episode.title}\nActive stage: ${tab}\nEpisode ID: ${id}\nScript revision: ${episode.revision}\n`
      + (episode.scriptNoteId
        ? `Script: linked Script document ${episode.scriptNoteId}${note.id === episode.scriptNoteId ? ' (the open note; its body below is the script)' : ''}.\n`
        : `Intro:\n${episode.scriptIntro}\nTopic cards (IDs and titles):\n${episode.scriptCards.map(card => `${card.id}: ${card.title}`).join('\n')}\n`)
      + `Script worker: ${activeScriptJob ? `${activeScriptJob.status}: ${activeScriptJob.progress.at(-1) ?? 'Waiting for a worker'}` : 'No active script worker'}\n`
      + `Recording teaser: ${teaser.data?.state ?? 'Not loaded'}, revision ${teaser.data?.revision ?? 'unknown'}.\n`
      + `Teaser worker: ${latestTeaserJob ? `${latestTeaserJob.status}: ${latestTeaserJob.progress.at(-1) ?? latestTeaserJob.error ?? ''}` : 'No teaser worker'}.\n`
      + `Episode campaign: ${showNotesId ? `${campaign.data?.state ?? 'Not loaded'}, revision ${campaign.data?.revision ?? 'unknown'}` : 'No Show Notes yet'}.\n`
      + `Campaign creation worker: ${campaign.data?.creation ? `${campaign.data.creation.status}: ${campaign.data.creation.error ?? campaign.data.creation.progress.at(-1) ?? 'Waiting for a worker'}` : 'No campaign creation job'}.\n`
      + stageOnScreen;
    setAthenaContext({ type: 'note', id: note.id, conversationId: id, podcastEpisodeId: id, podcastTab: tab,
      title: note.title, detail: bodyOnScreen ? `${scriptContext}\nActive document body:\n${detail}` : scriptContext,
      ...(note.projectId ? { projectId: note.projectId } : {}) });
  }, [document.data, episode, tab, id, activeScriptJob, teaser.data, latestTeaserJob, showNotesId, campaign.data, setAthenaContext]);
  useEffect(() => () => { setAthenaContext(null); }, [setAthenaContext]);

  const prepare = useCallback(async (): Promise<void> => {
    if (noteSave.current && !await noteSave.current()) throw new Error('The document could not be saved. Your draft remains available; retry before continuing.');
  }, []);
  useEffect(() => {
    onSaveReady?.(async () => { await prepare(); return true; });
    return () => { onSaveReady?.(null); };
  }, [onSaveReady, prepare]);
  useEffect(() => setPodcastChatBridge(id, async () => {
    if (scriptChatBusyRef.current || stageBusy) {
      throw new Error('Finish the current episode operation before sending another script request.');
    }
    scriptChatBusyRef.current = true;
    setScriptChatBusy(true);
    try { await prepare(); }
    catch (err) { scriptChatBusyRef.current = false; setScriptChatBusy(false); throw err; }
    return async () => {
      try {
        await Promise.all([
          qc.invalidateQueries({ queryKey: ['podcast-episode', id] }),
          qc.invalidateQueries({ queryKey: ['podcast-script-jobs', id] }),
          qc.invalidateQueries({ queryKey: ['podcast-campaign', id] }),
          ...(showNotesId ? [qc.invalidateQueries({ queryKey: ['podcast-campaign', showNotesId] })] : []),
        ]);
      } finally { scriptChatBusyRef.current = false; setScriptChatBusy(false); }
    };
  }), [id, prepare, qc, stageBusy, showNotesId]);
  const switchTo = async (next: PodcastEpisodeTab): Promise<void> => {
    if (switching || busy || next === tab) return;
    setSwitching(true); setError(null);
    try {
      await prepare();
      setTab(next);
      setParams(previous => { const updated = new URLSearchParams(previous); updated.set('episode', id); updated.set('tab', next); return updated; }, { replace: true });
    } catch (err) { setError(describeApiError(err)); }
    finally { setSwitching(false); }
  };
  const runStage = async (action: () => Promise<PodcastEpisode>, failure: string): Promise<PodcastEpisode | null> => {
    setStageBusy(true); setError(null);
    try { const next = await action(); setEpisode(next); void qc.invalidateQueries({ queryKey: ['podcast-script-jobs', id] }); return next; }
    catch (err) { setError(`${failure} ${describeApiError(err)}`); return null; }
    finally { setStageBusy(false); }
  };
  const saved = (note: NoteDocument): void => {
    qc.setQueryData(['podcast-episode-document', note.id], note);
    void qc.invalidateQueries({ queryKey: ['notes-list'] });
    if (note.id === scriptNoteId) void qc.invalidateQueries({ queryKey: ['podcast-episode', id] });
    if (note.id === id) {
      void qc.invalidateQueries({ queryKey: ['podcast-episode', id] });
      if (note.contentType !== 'podcast-episode') onOpenNote(note.id);
    }
  };

  const draftFromPrep = async (): Promise<void> => {
    if (!episode) return;
    if (!await confirmDialog('Drafting from prep replaces the whole Script document. The current version stays in the note history.',
      { title: 'Replace the script?', confirmLabel: 'Replace script', tone: 'danger' })) return;
    requestCompletionNotifications();
    setStageBusy(true); setError(null);
    try {
      await prepare();
      const fresh = requireApiData(await api.getPodcastEpisode(id));
      setEpisode(fresh);
      const result = requireApiData(await api.draftPodcastScript(id, fresh.revision, true));
      if (result.status === 'needs_confirmation') throw new Error(result.message);
      rememberAgentJob(result.job);
      void qc.invalidateQueries({ queryKey: ['podcast-script-jobs', id] });
    } catch (err) { setError(`The script job was not started. ${describeApiError(err)}`); }
    finally { setStageBusy(false); }
  };

  if (query.isLoading) return <p className="kh-design-loading" role="status">Loading episode...</p>;
  if (!episode) return <p className="kh-design-loading kh-uc-error" role="alert">{describeApiError(query.error)} <button type="button" className="kh-btn-ghost" onClick={() => { void query.refetch(); }}>Retry</button></p>;

  const campaignData = campaign.data;
  const campaignSent = !!campaignData?.plan?.posts.length && campaignData.plan.posts.every(post =>
    campaignData.deliveries.some(delivery => delivery.identity === `podcast:${showNotesId}:${post.id}` && delivery.status === 'sent'));
  const campaignStatus = !showNotesId ? teaser.data?.plan ? 'Teaser available' : activeTeaserJob ? 'Preparing teaser' : episode.transcript ? 'Teaser not prepared' : 'Transcript needed'
    : campaign.isError ? 'Status unavailable'
      : !campaignData ? 'Loading'
        : campaignData.error ? 'Needs attention'
          : campaignSent ? 'All posts sent'
            : campaignData.state === 'paused' ? 'Paused'
              : campaignData.state === 'approved' ? 'Approved'
                : campaignData.plan ? 'Draft prepared' : 'Not prepared';
  const stages: Array<{ label: string; done: boolean; status?: string }> = [
    { label: 'Prep', done: episode.prepHasContent },
    { label: 'Script', done: !!episode.scriptNoteId || episode.scriptCards.length > 0 || !!episode.scriptIntro },
    { label: 'Transcript', done: !!episode.transcript },
    { label: 'Show Notes', done: !!episode.showNotesNoteId },
    { label: 'Campaign', done: !!campaignData?.plan || !!teaser.data?.plan, status: campaignStatus },
  ];
  const episodePanel = <div className="kh-design-work">
    <section aria-label="Episode details">
      <h3>Episode</h3>
      <dl className="kh-episode-facts">
        <dt>Number</dt><dd>{episode.episodeNumber ?? 'Not set'}</dd>
        <dt>Recording</dt><dd>{formatDate(episode.recordingDate)}</dd>
      </dl>
      <p>Edit the title to change the episode number or name.</p>
    </section>
    <section aria-label="Episode progress">
      <h3>Progress</h3>
      <p>Checks indicate saved content, not review or approval.</p>
      <ul className="kh-episode-stages">{stages.map(stage => <li key={stage.label} data-done={stage.done}
        title={stage.status ?? (stage.done ? 'Saved content available' : 'No saved content yet')}>
        {stage.done
          ? <Checkmark className="kh-episode-stages__check" size={16} aria-hidden="true" />
          : <span className="kh-episode-stages__missing" aria-hidden="true"><span className="kh-episode-stages__dot" /></span>}
        {stage.label}{stage.status
          ? <span className="kh-episode-stages__status">{stage.status}</span>
          : <span className={HIDDEN}>{stage.done ? ', saved content available' : ', no saved content yet'}</span>}
      </li>)}</ul>
      {showNotesId && campaign.isError && <p className="kh-uc-error" role="alert">
        {describeApiError(campaign.error)}{' '}
        <button type="button" className="kh-btn-ghost" onClick={() => { void campaign.refetch(); }}>Retry campaign status</button>
      </p>}
    </section>
  </div>;

  const chrome = <div className="kh-design-chrome">
    <div className="kh-design-tabs" role="tablist" aria-label="Episode stages" ref={tabsRef} onKeyDown={event => {
      const count = PODCAST_EPISODE_TABS.length;
      const index = PODCAST_EPISODE_TABS.findIndex(item => item.key === tab);
      const next = event.key === 'ArrowRight' ? (index + 1) % count : event.key === 'ArrowLeft' ? (index + count - 1) % count
        : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : null;
      if (next === null) return;
      event.preventDefault(); void switchTo(PODCAST_EPISODE_TABS[next]!.key);
      tabsRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
    }}>{PODCAST_EPISODE_TABS.map(item => <button key={item.key} type="button" role="tab" id={`${uid}-${item.key}`} aria-selected={tab === item.key}
      aria-controls={`${uid}-document`} tabIndex={tab === item.key ? 0 : -1} disabled={switching || busy}
      onClick={() => { void switchTo(item.key); }}>{item.label}</button>)}</div>
    {stageBusy && <p className="kh-design-hint kh-design-hint--busy" role="status"><AthenaRibbon size={20} mood="thinking" />Athena is working on this episode...</p>}
    {activeScriptJob && <p className="kh-design-hint kh-design-hint--busy" role="status"><AthenaRibbon size={20} mood="thinking" />
      {activeScriptJob.progress.at(-1) ?? 'Script generation is queued.'} You can leave this episode; Athena will notify you when it finishes.</p>}
    {latestScriptJob?.status === 'failed' && <p role="alert" className="kh-uc-error">{latestScriptJob.error ?? 'The script worker could not finish. Retry Draft script from prep.'}</p>}
    {activeShowNotesJob && <p className="kh-design-hint kh-design-hint--busy" role="status"><AthenaRibbon size={20} mood="thinking" />
      {activeShowNotesJob.progress.at(-1) ?? 'Show notes are queued.'} You can leave this episode; Athena will notify you when they are ready.</p>}
    {latestShowNotesJob?.status === 'failed' && <p role="alert" className="kh-uc-error">{latestShowNotesJob.error ?? 'Show notes could not be completed. Retry Create show notes.'}</p>}
    {history.isError && <p role="alert" className="kh-uc-error">Episode job status is unavailable. {describeApiError(history.error)}{' '}
      <button type="button" className="kh-btn-ghost" onClick={() => { void history.refetch(); }}>Retry</button></p>}
    {tab === 'script' && <div className="kh-design-actions kh-episode-script__actions">
      <button type="button" className="kh-btn-ghost" disabled={busy || switching || !!activeScriptJob || history.isPending || history.isError}
        onClick={() => { void draftFromPrep(); }}>Draft script from prep</button>
    </div>}
    {error && <p role="alert" className="kh-uc-error">{error}</p>}
  </div>;

  let body: React.ReactNode;
  if (tab === 'transcript') {
    body = <TranscriptPanel episode={episode} busy={busy || switching}
      onUpload={file => { void runStage(async () => {
        const saved = requireApiData(await api.uploadPodcastTranscript(id, file, episode.revision));
        if (saved.teaserPreparationError) setError(saved.teaserPreparationError);
        return saved;
      }, 'The transcript was not uploaded.'); }} />;
  } else if (tab === 'show_notes' && !showNotesId) {
    body = !episode.transcript
      ? <section className="kh-design-diagram-empty" aria-label="Show notes"><h3>Upload the transcript first</h3>
        <p>Show notes are drafted from the Riverside transcript only. Upload it on the Transcript tab.</p></section>
      : <section className="kh-design-diagram-empty" aria-label="Show notes"><h3>Create show notes</h3>
        <p>Create the show-notes package from the uploaded transcript, with copyable Spotify HTML and verified reference links. It will appear here as an editable document.</p>
        <button type="button" className="kh-btn-accent" disabled={busy || switching || !!activeShowNotesJob || history.isPending || history.isError}
          onClick={() => {
            requestCompletionNotifications();
            setStageBusy(true); setError(null);
            void (async () => {
              try {
                await prepare();
                const result = requireApiData(await api.createPodcastShowNotes(id, episode.revision));
                if (result.status === 'needs_confirmation') throw new Error(result.message);
                rememberAgentJob(result.job);
                void qc.invalidateQueries({ queryKey: ['podcast-script-jobs', id] });
              } catch (err) { setError(`Show notes were not started. ${describeApiError(err)}`); }
              finally { setStageBusy(false); }
            })();
          }}>{activeShowNotesJob ? 'Creating show notes...' : 'Create show notes'}</button>
      </section>;
  } else if (tab === 'campaign') {
    body = <div className="kh-episode-campaign">
      {episode.transcript ? <PodcastCampaign key={id} noteId={id} noteRevision={episode.revision} recordingTease
        preparingTeaser={!!activeTeaserJob} beforePrepare={async () => { await prepare(); return true; }}
        prepareTeaser={async () => {
          const result = requireApiData(await api.preparePodcastRecordingTeaser(id, episode.revision));
          if (result.status === 'needs_confirmation') throw new Error(result.message);
          rememberAgentJob(result.job);
          void qc.invalidateQueries({ queryKey: ['podcast-script-jobs', id] });
        }} /> : <section className="kh-design-diagram-empty"><h3>Recording teaser</h3><p>Upload the transcript to make the complete teaser available for approval, without episode URLs.</p></section>}
      {latestTeaserJob?.status === 'failed' && <p className="notes-podcast__error" role="alert">{latestTeaserJob.error ?? 'The recording teaser was not prepared. Retry preparation.'}</p>}
      {showNotesId && document.data?.id === showNotesId
        ? <PodcastCampaign key={showNotesId} noteId={showNotesId} noteRevision={document.data.revision ?? 0}
          beforePrepare={async () => noteSave.current ? noteSave.current() : true} />
        : <section className="kh-design-diagram-empty" aria-label="Launch campaign"><h3>Monday launch and two-week campaign</h3>
          <p>The launch, weekday quote posts and fuller posts are already defined in Show Notes. Save that package to schedule its existing posts; the recording teaser has its own approval above.</p></section>}
    </div>;
  }

  return <div className="kh-design-parent" role="tabpanel" id={`${uid}-document`} aria-labelledby={`${uid}-${tab}`}>
    {!document.data ? <>{chrome}<p className="kh-design-loading" role={document.isError ? 'alert' : 'status'}>
      {document.isError ? describeApiError(document.error) : 'Loading episode...'}
      {document.isError && <button className="kh-btn-ghost" type="button" onClick={() => { void document.refetch(); }}>Retry</button>}</p></>
      : <NoteEditor key={tab === 'script' ? `${document.data.id}:${scriptReload}` : document.data.id} doc={document.data} onSaved={saved} actionsSlot={actionsSlot} externalBusy={busy || switching || (tab === 'script' && !!activeScriptJob)} loading={switching}
        onOpenMap={onOpenMap} onSaveReady={registerSave} onBeforeViewChange={prepare} headerContent={chrome}
        designPanel={episodePanel} designPanelLabel="Episode" bodyContent={body} onPresent={onPresent} onStopPresenting={onStopPresenting} />}
  </div>;
};

const TranscriptPanel: React.FC<{ episode: PodcastEpisode; busy: boolean; onUpload: (file: File) => void }> = ({ episode, busy, onUpload }) => {
  const input = useRef<HTMLInputElement>(null);
  return <section className="kh-episode-transcript" aria-label="Transcript">
    <div className="kh-design-actions">
      <button type="button" className="kh-btn-accent" disabled={busy} onClick={() => { input.current?.click(); }}>
        {episode.transcript ? 'Replace transcript' : 'Upload transcript'}</button>
      <input ref={input} type="file" hidden accept=".txt,.srt,.docx"
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onUpload(file); }} />
      {episode.transcriptFilename && <span className="kh-episode-transcript__meta">{episode.transcriptFilename}
        {episode.transcriptUploadedAt && `, uploaded ${new Date(episode.transcriptUploadedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`}</span>}
    </div>
    {episode.transcript
      ? <pre className="kh-episode-transcript__text" tabIndex={0} aria-label="Transcript text">{episode.transcript}</pre>
      : <div className="kh-design-diagram-empty"><h3>No transcript yet</h3>
        <p>Export the transcript from Riverside as .txt, .srt or .docx and upload it here. Show notes are drafted from it.</p></div>}
  </section>;
};
