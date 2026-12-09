/**
 * components/today/Away.tsx — away mode on Today. While away Athena stops prompting (no reflection prompt or
 * catch-up, no spoken or desktop alerts, no new promises, chases or keep-in-touch nudges) and the Monday brief and
 * Friday scorecard are skipped; publishing and other scheduled jobs keep running. It ends on the return date.
 */
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';
import { describeApiError, requireApiData } from '../../services/apiError';
import type { AwayStatus } from '../../types/workContext';

export const AWAY_KEY = ['today', 'away'] as const;
const day = (iso: string): string => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const dateKey = (date: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const tomorrow = (): string => dateKey(new Date(Date.now() + 86_400_000));

export function useAway() {
  return useQuery({ queryKey: AWAY_KEY, queryFn: async (): Promise<AwayStatus> => requireApiData(await api.getAway()), staleTime: 60_000 });
}

/** Whether a period is set that has not finished yet (active now, or starting later). */
export function awayPending(status: AwayStatus | undefined): boolean {
  return status?.until != null && status.until > dateKey(new Date());
}

export function awayContext(status: AwayStatus | undefined): string {
  if (!status) return 'Away mode: not loaded; use manage_away status.';
  if (status.active) return `Away mode: ON until ${status.until ?? 'the return date'} (since ${status.from ?? 'unknown'}). Athena is not prompting him; the Monday brief and Friday scorecard are skipped; publishing and other jobs keep running. manage_away end turns it off.`;
  return awayPending(status) ? `Away mode: scheduled from ${status.from ?? ''} until ${status.until ?? ''}. manage_away can change or end it.` : 'Away mode: off. manage_away set (until) turns it on when he says he is going away.';
}

/** Under the Today header: the away status with End now, and the dates form when `editing`. */
export function AwayPanel({ editing, onDone }: { editing: boolean; onDone: () => void }): React.ReactElement | null {
  const qc = useQueryClient();
  const away = useAway();
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  const settled = async (status: AwayStatus): Promise<void> => {
    qc.setQueryData(AWAY_KEY, status);
    await Promise.all([['evening-reflection-status'], ['today', 'proactive']].map(queryKey => qc.invalidateQueries({ queryKey })));
  };
  const save = useMutation({
    mutationFn: async () => requireApiData(await api.setAway(until, from || undefined)),
    onSuccess: async status => { await settled(status); setFrom(''); setUntil(''); onDone(); },
  });
  const end = useMutation({ mutationFn: async () => requireApiData(await api.endAway()), onSuccess: settled });
  const status = away.data;
  const pending = awayPending(status);
  if (!editing && !pending && !away.isError) return null;
  return <section className="today-away" aria-label="Away mode">
    {away.isError && <p className="today-away__text" role="alert">Away mode could not be read. {describeApiError(away.error)}{' '}
      <button type="button" className="today-brief__quiet" onClick={() => { void away.refetch(); }}>Retry</button></p>}
    {status && pending && !editing && <>
      <p className="today-away__text">{status.active
        ? <><strong>Away until {day(status.until!)}.</strong> Athena is not prompting you: no reflection prompts, alerts, chases or keep-in-touch nudges, and the Monday brief and Friday scorecard are skipped. Publishing and scheduled jobs keep running.</>
        : <><strong>Away from {day(status.from!)} until {day(status.until!)}.</strong> Athena stops prompting you from that day.</>}</p>
      <div className="today-away__actions">
        <button type="button" className="today-brief__primary" disabled={end.isPending} onClick={() => { end.mutate(); }}>{end.isPending ? 'Saving...' : status.active ? 'End now' : 'Cancel away'}</button>
      </div>
    </>}
    {editing && <form className="today-away__form" onSubmit={event => { event.preventDefault(); if (until) save.mutate(); }}>
      <p className="today-away__text">Set the day you are back. Until then Athena stops prompting you and skips the Monday brief and Friday scorecard; publishing and scheduled jobs keep running.</p>
      <label className="today-away__field">Away from
        <input type="date" value={from} min={dateKey(new Date())} disabled={save.isPending} aria-describedby="today-away-from-hint" onChange={event => { setFrom(event.target.value); }} />
        <span id="today-away-from-hint">Leave empty to start today.</span>
      </label>
      <label className="today-away__field">Back on
        <input type="date" required value={until} min={from ? dateKey(new Date(Date.parse(`${from}T12:00:00Z`) + 86_400_000)) : tomorrow()} disabled={save.isPending} onChange={event => { setUntil(event.target.value); }} />
      </label>
      <div className="today-away__actions">
        <button type="submit" className="today-brief__primary" disabled={save.isPending || !until}>{save.isPending ? 'Saving...' : 'Set away'}</button>
        <button type="button" className="today-brief__quiet" disabled={save.isPending} onClick={onDone}>Cancel</button>
      </div>
      {save.isError && <p className="today-brief__error" role="alert">{describeApiError(save.error)}</p>}
    </form>}
    {end.isError && <p className="today-brief__error" role="alert">{describeApiError(end.error)}</p>}
  </section>;
}
