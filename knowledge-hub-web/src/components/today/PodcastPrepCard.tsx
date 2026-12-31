import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';
import { requireTodayData } from '../../services/useTodayBrief';
import { podcastBriefUrl, type PodcastPrepRun, type PodcastPrepSettings } from '../../types/podcastPrep';
import { episodeUrl } from '../../types/podcastEpisodes';

export function usePodcastPrep() {
  return useQuery({
    queryKey: ['podcast-prep'],
    queryFn: async () => requireTodayData(await api.getPodcastPrep()),
    refetchInterval: 30_000, staleTime: 15_000,
  });
}

/** The episode's Prep tab when the brief created one; otherwise the brief chat. */
function useBriefHref(run: PodcastPrepRun | null | undefined): string | null {
  const episode = useQuery({
    queryKey: ['podcast-episode-for-recording', run?.recordingDate],
    queryFn: async () => requireTodayData(await api.podcastEpisodeForRecording(run!.recordingDate)),
    enabled: !!run?.generatedAt, retry: false, staleTime: 60_000,
  });
  if (!run?.generatedAt) return null;
  return episode.data?.noteId ? episodeUrl(episode.data.noteId, 'prep') : podcastBriefUrl(run);
}

function todayKey(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export const PodcastPrepCard: React.FC = () => {
  const qc = useQueryClient();
  const query = usePodcastPrep();
  const [dates, setDates] = useState<PodcastPrepSettings | null>(null);
  const [datesDirty, setDatesDirty] = useState(false);
  const [previousDatesSource, setPreviousDatesSource] = useState<{ data: typeof query.data; dirty: boolean }>({ data: undefined, dirty: false });
  if (previousDatesSource.data !== query.data || previousDatesSource.dirty !== datesDirty) {
    setPreviousDatesSource({ data: query.data, dirty: datesDirty });
    if (query.data && !datesDirty && query.data.scheduledRecording && query.data.nextRecording
      && query.data.researchFrom && query.data.researchThrough) {
      setDates({
        scheduledRecording: query.data.scheduledRecording,
        recordingDate: query.data.nextRecording,
        researchFrom: query.data.researchFrom,
        researchThrough: query.data.researchThrough,
        expectedRevision: query.data.settingsRevision,
      });
    }
  }
  const saveDates = useMutation({
    mutationFn: async () => {
      if (!dates) throw new Error('Podcast dates are not available.');
      return requireTodayData(await api.savePodcastPrepSettings(dates));
    },
    onSuccess: (data) => {
      qc.setQueryData(['podcast-prep'], data);
      setDatesDirty(false);
    },
  });
  const generate = useMutation({
    mutationFn: async () => requireTodayData(await api.generatePodcastPrep()),
    onSuccess: (data) => { qc.setQueryData(['podcast-prep'], data); },
  });
  const { data } = query;
  const run = data?.run;
  const brief = run?.generatedAt ? run : data?.latestBrief;
  const running = run?.status === 'running';
  const briefHref = useBriefHref(brief);
  const datesValid = Boolean(dates?.recordingDate && dates.researchFrom && dates.researchThrough
    && dates.researchFrom <= dates.researchThrough && dates.researchThrough <= dates.recordingDate
    && dates.recordingDate >= todayKey());
  const datesDisabled = !dates || !data?.scheduledRecording || saveDates.isPending || running || generate.isPending;
  const updateDate = (key: 'recordingDate' | 'researchFrom' | 'researchThrough', value: string): void => {
    setDates(current => current ? { ...current, [key]: value } : current);
    setDatesDirty(true);
  };
  return (
    <section className="podcast-prep" aria-labelledby="podcast-prep-title" aria-busy={running || generate.isPending}>
      <div className="podcast-prep__heading"><h2 id="podcast-prep-title">Podcast preparation</h2>
        <span>For the next recording</span></div>
      {query.isPending && <p role="status">Checking your recording schedule...</p>}
      {query.isError && <p className="podcast-prep__error" role="alert">Could not load podcast preparation.
        <button type="button" onClick={() => { void query.refetch(); }}>Retry</button></p>}
      {data && <>
        <p>{data.nextRecording ? `Recording date: ${data.nextRecording}` : 'No recording date set.'}</p>
        {data.oneOffOverride && <p className="podcast-prep__hint">One-off date changes apply to this recording only; the recurring schedule is unchanged.</p>}
        {data.scheduleWarning && <p className="podcast-prep__warning">{data.scheduleWarning}</p>}
        {running ? <p role="status">Researching fresh topics and checking prior episodes. Your brief will appear here when ready.</p>
          : run?.status === 'failed' ? <p className="podcast-prep__error" role="alert">{run.error ?? 'Preparation failed.'}</p>
            : run?.status === 'ready' ? <p>{run.warnings.length ? 'Brief ready, with research limitations noted.' : 'Your shortlist and three recommended discussions are ready.'}</p>
              : <p>Review the dates, then prepare the research brief when you are ready.</p>}
        <form className="podcast-prep__dates" onSubmit={event => { event.preventDefault(); if (datesDirty && datesValid) saveDates.mutate(); }}>
          <label className="podcast-prep__field">Recording date
            <input type="date" required min={todayKey()} value={dates?.recordingDate ?? ''} disabled={datesDisabled}
              onChange={event => { updateDate('recordingDate', event.target.value); }} />
          </label>
          <div className="podcast-prep__range">
            <label className="podcast-prep__field">Research from
              <input type="date" required max={dates?.researchThrough ?? dates?.recordingDate} value={dates?.researchFrom ?? ''} disabled={datesDisabled}
                onChange={event => { updateDate('researchFrom', event.target.value); }} />
            </label>
            <label className="podcast-prep__field">Research through (inclusive)
              <input type="date" required min={dates?.researchFrom} max={dates?.recordingDate} value={dates?.researchThrough ?? ''} disabled={datesDisabled}
                onChange={event => { updateDate('researchThrough', event.target.value); }} />
            </label>
          </div>
          <p className="podcast-prep__hint">The default research period is the seven days before the recording date through that date.</p>
          <div className="podcast-prep__actions">
            <button type="submit" disabled={!datesDirty || !datesValid || datesDisabled}>
              {saveDates.isPending ? 'Saving dates...' : 'Save date changes'}
            </button>
            {brief?.generatedAt && briefHref && <a href={briefHref} target="_blank" rel="noreferrer">Open {brief.recordingDate === data.nextRecording ? 'podcast brief' : `last brief (${brief.recordingDate})`}</a>}
            <button type="button" disabled={running || generate.isPending || saveDates.isPending || datesDirty || Boolean(data.scheduleWarning)}
              onClick={() => { generate.mutate(); }}>
              {running || generate.isPending ? 'Preparing...' : run?.generatedAt ? 'Refresh brief' : run?.status === 'failed' ? 'Retry preparation' : 'Prepare now'}
            </button>
          </div>
          {saveDates.isError && <p className="podcast-prep__error" role="alert">{saveDates.error instanceof Error ? saveDates.error.message : 'Could not save podcast dates.'}</p>}
          {saveDates.isSuccess && !datesDirty && <p className="podcast-prep__saved" role="status">Date changes saved for this recording.</p>}
        </form>
      </>}
      {generate.isError && <p className="podcast-prep__error" role="alert">{generate.error instanceof Error ? generate.error.message : 'Could not start preparation.'}</p>}
    </section>
  );
};
