/**
 * components/today/Proactive.tsx — Phase 2/3 proactive Athena: the Imagine deal desk, meeting prep with promises,
 * chases and keep-in-touch nudges, the CFP shortlist, Athena's self-report and work Athena paused
 * after repeated failures. Proposals surface in peak hours, at most three at a time; held items stay in Athena's context.
 * Everything reads GET /api/today/proactive and acts through the same actions as Athena's manage_proactive tool.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Renew } from '@carbon/icons-react';
import { api } from '../../services/api';
import { DealEventDialog, DealStageBadge } from '../../notes/DealStage';
import { describeApiError, requireApiData } from '../../services/apiError';
import type { CadenceNudge, ChaseProposal, DealDeskRow, LoopPause, PrepCard, ProactiveAction, ProactiveOverview, PromiseProposal } from '../../types/goals';

export const PROACTIVE_KEY = ['today', 'proactive'] as const;
const POLL_MS = 4_000;

const when = (iso: string, withTime = false): string => new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleString('en-GB', {
  timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) });
const noteLink = (id: string): string => `/think?note=${encodeURIComponent(id)}`;
const draftLink = (id: string): string => `/plan?view=drafts&draft=${encodeURIComponent(id)}`;
const taskLink = (id: string): string => `/plan?taskId=${encodeURIComponent(id)}`;

/** idlePollMs keeps the launcher's badge fresh when nothing is running. */
export function useProactive(idlePollMs: number | false = false) {
  return useQuery({
    queryKey: PROACTIVE_KEY,
    queryFn: async (): Promise<ProactiveOverview> => requireApiData(await api.getProactive()),
    refetchInterval: q => (q.state.data?.deals.running || q.state.data?.meetingPrep.running ? POLL_MS : idlePollMs),
  });
}

function useProactiveAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ action, args }: { action: ProactiveAction; args?: Record<string, unknown>; key?: string }) => requireApiData(await api.proactiveAction(action, args)),
    onSuccess: async (data, variables) => {
      qc.setQueryData(PROACTIVE_KEY, data.overview);
      const dealChanged = ['run-deal-desk', 'set-deal-stage', 'record-proposal-sent', 'undo-deal-event', 'undo-deal-update'].includes(variables.action);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['tasks'] }),
        qc.invalidateQueries({ queryKey: ['work-drafts'] }),
        qc.invalidateQueries({ queryKey: ['today', 'goals'] }),
        ...(dealChanged ? [qc.invalidateQueries({ queryKey: ['deal-stages'] })] : []),
      ]);
    },
  });
}

/** Compact summary for Athena's page context; manage_proactive status returns the full records. */
export function proactiveContext(data: ProactiveOverview | undefined): string {
  if (!data) return 'Proactive work: not loaded yet; use manage_proactive status.';
  const deals = data.deals.rows.map(d => `- ${d.name} [${d.projectId}]${d.noteId ? ` brief note ${d.noteId}` : ' no brief yet'}${d.stage ? `, stage ${d.stage}${d.stageAgeDays === null ? ' (stage date unknown)' : ` for ${d.stageAgeDays} days`}` : ''}${d.stalled ? ' STALLED: 14+ days without a stage move/evidence and no open next step' : ''}${d.outcome ? `; latest outcome ${d.outcome.toStage} on ${d.outcome.outcomeDate}: ${d.outcome.outcomeReason}${d.outcome.lesson ? `; lesson: ${d.outcome.lesson}` : ''}${d.outcome.valueText ? `; value: ${d.outcome.valueText}` : ''}` : ''}${d.latestEvent ? `; latest deal event ${d.latestEvent.type} ${when(d.latestEvent.createdAt, true)}${d.latestEvent.proposalKind ? ` (${d.latestEvent.proposalKind})` : ''}${d.latestEvent.evidence ? `; evidence: ${d.latestEvent.evidence}` : ''} [event ${d.latestEvent.id}]` : ''}${d.latest ? `; latest brief change ${when(d.latest.createdAt, true)}: ${d.latest.summary}${d.latest.undoneAt ? ' (undone)' : ''}${d.latest.draftId ? ` follow-up draft ${d.latest.draftId}` : d.latest.followUp && !d.latest.undoneAt ? ` suggested follow-up to ${d.latest.followUp.to || 'recipient'} (no draft yet; create-deal-draft)` : ''} [update ${d.latest.id}]` : ''}`);
  const prep = data.meetingPrep;
  const open = <T extends { status: string }>(xs: T[]): T[] => xs.filter(x => x.status === 'proposed');
  const held = (x: { held?: boolean }): string => (x.held ? ' (held for the next peak window)' : '');
  const lines = [
    `Deal desk${data.deals.running ? ' (updating now)' : ''}:\n${deals.join('\n')}`,
    `Meeting prep${prep.reportDate ? ` from the ${prep.reportDate} briefing` : ''}: ${prep.cards.map(c => `${c.time} ${c.meeting} [${c.id}]`).join('; ') || 'no cards'}.`,
    `Paused by Athena after repeated failures: ${(data.paused ?? []).filter(p => p.status === 'open').map(p => `[${p.key}] ${p.question}`).join('; ') || 'none'}.`,
    data.timing ? `Timing: ${data.timing.peak ? 'peak hours now' : `outside peak hours; next window ${when(data.timing.nextWindow, true)}`}; ${data.timing.held} proposal${data.timing.held === 1 ? '' : 's'} held.` : 'Timing: unknown.',
    `Promises awaiting a decision: ${open(prep.promises).map(p => `[${p.id}] ${p.owner === 'richard' ? 'The user' : p.who} — ${p.text}${held(p)}`).join('; ') || 'none'}.`,
    `Chases: ${open(prep.chases).map(c => `[${c.id}] ${c.taskTitle}${c.dealProjectId ? ` [deal ${c.dealProjectId}, stage ${c.dealStage ?? 'unknown'}, stalled ${c.dealStalledDays ?? c.workingDays} days]` : ''} (${c.waitingOn ? `waiting on ${c.waitingOn}, ` : ''}${c.dealProjectId ? '' : `${c.workingDays} working days, `}${c.draftId ? `draft ${c.draftId}` : 'no draft until accepted'})${held(c)}`).join('; ') || 'none'}.`,
    `Keep-in-touch: ${open(prep.cadence).map(c => `[${c.id}] ${c.person}, ${c.workingDays} working days${held(c)}`).join('; ') || 'none'}.`,
    `CFP shortlist: ${data.cfps.shortlist.map(c => `[${c.id}] ${c.conference}, deadline ${when(c.deadline)}${held(c)}`).join('; ') || 'none'}. Scheduled: ${data.cfps.scheduled.map(s => `${s.conference} abstract due ${when(s.dueAt)}`).join('; ') || 'none'}.`,
    `Athena's proposals since ${when(data.ledger.since)}: ${data.ledger.proposed} proposed, ${data.ledger.accepted} accepted, ${data.ledger.open} awaiting a decision, ${data.ledger.ignored} ignored, ${data.ledger.dismissed} rejected. Stopped: ${data.ledger.stopped.map(s => s.label).join(', ') || 'none'}.`,
  ];
  return `Proactive work (manage_proactive status returns everything):\n${lines.join('\n')}`;
}

function ActionError({ m }: { m: ReturnType<typeof useProactiveAction> }): React.ReactElement | null {
  return m.isError ? <p className="today-brief__error" role="alert">{describeApiError(m.error)}</p> : null;
}
const busy = (m: ReturnType<typeof useProactiveAction>, key: string): boolean => m.isPending && m.variables?.key === key;

/** Shown where peak-hour gating is holding proposals back. */
function HeldNote({ count, data }: { count: number; data: ProactiveOverview | undefined }): React.ReactElement | null {
  if (!count || !data) return null;
  return <p className="today-brief__meta">{count} more held until {when(data.timing.nextWindow, true)}. Athena shows at most three proposals at a time, in your peak hours.</p>;
}

/** Imagine goal: one row per opportunity with its latest logged change, Undo and Open brief. */
export function DealDesk(): React.ReactElement {
  const q = useProactive();
  const qc = useQueryClient();
  const act = useProactiveAction();
  const data = q.data?.deals;
  const wasRunning = useRef(false);
  useEffect(() => {
    const runningNow = Boolean(data?.running);
    if (wasRunning.current && !runningNow) void qc.invalidateQueries({ queryKey: ['deal-stages'] });
    wasRunning.current = runningNow;
  }, [data?.running, qc]);
  const [dialog, setDialog] = useState<{ row: DealDeskRow; state: { kind: 'proposal'; transition: boolean } | { kind: 'outcome'; stage: 'Won' | 'Lost' } } | null>(null);
  const running = Boolean(data?.running) || busy(act, 'run');
  const confirm = (fields: Record<string, string>): void => {
    if (!dialog?.row.noteId) return;
    const args = dialog.state.kind === 'proposal'
      ? { noteId: dialog.row.noteId, ...fields }
      : { noteId: dialog.row.noteId, stage: dialog.state.stage, ...fields };
    act.mutate({ action: dialog.state.kind === 'proposal' ? 'record-proposal-sent' : 'set-deal-stage', args, key: `deal-event:${dialog.row.projectId}` },
      { onSuccess: () => { setDialog(null); } });
  };
  return (
    <section className="today-goals__section" aria-labelledby="deal-desk">
      <h4 id="deal-desk">Deal desk</h4>
      {q.isPending && <p className="today-brief__meta" role="status">Loading deal briefs...</p>}
      {q.isError && <p className="today-brief__error" role="alert">{describeApiError(q.error)}</p>}
      {data && <ul className="today-proactive__rows">{data.rows.map(row => {
        const u = row.latest;
        return <li key={row.projectId} className="today-proactive__row">
          <div className="today-goals__measure-top"><span className="today-goals__measure-label">{row.name}{row.stage && <> <DealStageBadge stage={row.stage} /></>}</span>
            {u && <span className="today-brief__meta">{when(u.createdAt, true)}</span>}</div>
          <p className="today-brief__meta">{row.stageAgeDays === null ? 'Stage age unknown' : `${row.stageAgeDays} days in ${row.stage ?? 'the current stage'}`}
            {row.stageSince ? ` · since ${when(row.stageSince)}` : ''}{row.stalled ? ' · Stalled' : ''}</p>
          <p className="today-brief__reason">{u ? (u.undoneAt ? `Undone: ${u.summary}` : u.summary) : row.noteId ? 'No changes logged yet.' : 'No brief yet. Athena creates it on the next run.'}</p>
          {row.outcome && <p className="today-brief__reason"><strong>{row.outcome.toStage} · {row.outcome.outcomeDate}:</strong> {row.outcome.outcomeReason}
            {row.outcome.lesson ? ` Lesson: ${row.outcome.lesson}` : ''}{row.outcome.valueText ? ` Value: ${row.outcome.valueText}` : ''}</p>}
          {row.latestEvent && <p className="today-brief__meta">Latest event: {row.latestEvent.type === 'proposal-sent'
            ? `${row.latestEvent.proposalKind === 'new' ? 'New proposal' : 'Proposal revision'} recorded ${when(row.latestEvent.proposalDate ?? row.latestEvent.createdAt)}${row.latestEvent.evidence ? ` · ${row.latestEvent.evidence}` : ''}`
            : row.latestEvent.type === 'outcome' ? `${row.latestEvent.toStage} outcome recorded ${when(row.latestEvent.outcomeDate ?? row.latestEvent.createdAt)}`
              : `Stage changed to ${row.latestEvent.toStage} ${when(row.latestEvent.createdAt)}`}</p>}
          {u && u.changes.length > 0 && !u.undoneAt && <p className="today-brief__meta">Changed: {u.changes.map(c => c.section).join(', ')}</p>}
          <div className="today-brief__actions">
            {row.noteId && <Link className="today-brief__quiet" to={noteLink(row.noteId)}>Open brief <ArrowRight size={16} /></Link>}
            {row.noteId && row.stage !== 'Won' && row.stage !== 'Lost' && <button type="button" className="today-brief__quiet" disabled={act.isPending}
              onClick={() => { setDialog({ row, state: { kind: 'proposal', transition: false } }); }}>Record proposal sent</button>}
            {row.noteId && row.stage !== 'Won' && row.stage !== 'Lost' && <>
              <button type="button" className="today-brief__quiet" disabled={act.isPending}
                onClick={() => { setDialog({ row, state: { kind: 'outcome', stage: 'Won' } }); }}>Record Won</button>
              <button type="button" className="today-brief__quiet" disabled={act.isPending}
                onClick={() => { setDialog({ row, state: { kind: 'outcome', stage: 'Lost' } }); }}>Record Lost</button>
            </>}
            {row.latestEvent?.canUndo && <button type="button" className="today-brief__quiet" disabled={act.isPending}
              onClick={() => { act.mutate({ action: 'undo-deal-event', args: { eventId: row.latestEvent?.id }, key: `undo-event:${row.projectId}` }); }}>Undo event</button>}
            {u?.draftId && <Link className="today-brief__quiet" to={draftLink(u.draftId)}>Open follow-up draft <ArrowRight size={16} /></Link>}
            {u?.followUp && !u.draftId && !u.undoneAt && <button type="button" className="today-brief__quiet" disabled={act.isPending}
              onClick={() => { act.mutate({ action: 'create-deal-draft', args: { updateId: u.id }, key: `draft:${u.id}` }); }}>
              {busy(act, `draft:${u.id}`) ? 'Creating...' : 'Create follow-up draft'}</button>}
            {u?.canUndo && <button type="button" className="today-brief__quiet" disabled={act.isPending}
              onClick={() => { act.mutate({ action: 'undo-deal-update', args: { updateId: u.id }, key: `undo:${u.id}` }); }}>
              {busy(act, `undo:${u.id}`) ? 'Undoing...' : 'Undo'}</button>}
          </div>
        </li>;
      })}</ul>}
      <div className="today-brief__actions">
        <button type="button" className="today-brief__quiet" disabled={running} onClick={() => { act.mutate({ action: 'run-deal-desk', key: 'run' }); }}>
          <Renew size={16} /> {running ? 'Athena is updating the briefs...' : 'Update deal briefs now'}</button>
      </div>
      <p className="today-brief__meta">Athena edits each brief directly every weekday at 10:30 and logs every change. Athena suggests follow-ups; a draft is created only when you choose Create follow-up draft, and nothing is sent.</p>
      <ActionError m={act} />
      {dialog && <DealEventDialog state={dialog.state} onClose={() => { setDialog(null); }} onConfirm={confirm}
        busy={act.isPending} error={act.isError ? describeApiError(act.error) : undefined} />}
    </section>
  );
}

/** Voice goal: 3–5 CFPs worth the user's time, plus confirmed CFPs with their abstract schedule. */
export function CfpShortlist(): React.ReactElement {
  const q = useProactive();
  const act = useProactiveAction();
  const cfps = q.data?.cfps;
  const shortlist = cfps?.shortlist.filter(c => !c.held) ?? [];
  return (
    <section className="today-goals__section" aria-labelledby="cfp-shortlist">
      <h4 id="cfp-shortlist">CFP shortlist</h4>
      {q.isPending && <p className="today-brief__meta" role="status">Loading CFPs...</p>}
      {q.isError && <p className="today-brief__error" role="alert">{describeApiError(q.error)}</p>}
      {cfps && (shortlist.length === 0
        ? <p className="today-brief__empty">{cfps.shortlist.length ? 'Shortlisted CFPs are held for your next peak window.' : 'No open CFP is a strong enough fit right now.'}</p>
        : <ul className="today-proactive__rows">{shortlist.map(c => <li key={c.id} className="today-proactive__row">
          <div className="today-goals__measure-top"><a className="today-goals__tidy-title" href={c.cfpUrl} target="_blank" rel="noreferrer">{c.conference}</a>
            <span className="today-brief__meta">Deadline {when(c.deadline)}</span></div>
          <p className="today-brief__reason">{c.fit || 'Strong fit for your themes.'}</p>
          <p className="today-brief__meta">{[c.isVirtual ? 'Virtual' : c.location, c.eventStart ? `Event ${when(c.eventStart)}` : null].filter(Boolean).join(' · ')}</p>
          <div className="today-brief__actions">
            <button type="button" className="today-brief__primary" disabled={act.isPending} onClick={() => { act.mutate({ action: 'confirm-cfp', args: { id: c.id }, key: `confirm:${c.id}` }); }}>
              {busy(act, `confirm:${c.id}`) ? 'Confirming...' : 'Confirm'}</button>
            <button type="button" className="today-brief__quiet" disabled={act.isPending} onClick={() => { act.mutate({ action: 'dismiss-cfp', args: { id: c.id }, key: `dismiss:${c.id}` }); }}>Not this one</button>
          </div>
        </li>)}</ul>)}
      <HeldNote count={(cfps?.shortlist.length ?? 0) - shortlist.length} data={q.data} />
      {cfps && cfps.scheduled.length > 0 && <>
        <div className="today-goals__eyebrow">Confirmed</div>
        <ul className="today-proactive__rows">{cfps.scheduled.map(s => <li key={s.cfpId} className="today-proactive__row">
          <span className="today-goals__measure-label">{s.conference}</span>
          <p className="today-brief__meta">{s.error ? <span className="today-goals__failed">{s.error}</span>
            : s.noteId ? 'Abstract drafted.' : `Athena drafts the abstract on ${when(s.dueAt)}.`} Deadline {when(s.deadline)}.</p>
          <div className="today-brief__actions">
            {s.noteId && <Link className="today-brief__quiet" to={noteLink(s.noteId)}>Open abstract <ArrowRight size={16} /></Link>}
            {s.taskId && <Link className="today-brief__quiet" to={taskLink(s.taskId)}>Open task <ArrowRight size={16} /></Link>}
          </div>
        </li>)}</ul>
      </>}
      <p className="today-brief__meta">Confirming schedules an abstract and a submission task three weeks before the deadline. Athena never submits.</p>
      <ActionError m={act} />
    </section>
  );
}

function PrepCardView({ card }: { card: PrepCard }): React.ReactElement {
  const list = (label: string, xs: string[]): React.ReactElement | null => xs.length ? <div className="today-proactive__list">
    <span className="today-proactive__label">{label}</span><ul>{xs.map(x => <li key={x}>{x}</li>)}</ul></div> : null;
  return (
    <li className="today-proactive__card">
      <div className="today-goals__measure-top"><span className="today-goals__measure-label">{card.meeting}</span><span className="today-brief__meta">{card.time}</span></div>
      {card.attendees.length > 0 && <p className="today-brief__meta">With {card.attendees.join(', ')}</p>}
      {card.lastExchange && <p className="today-brief__reason"><span className="today-proactive__label">Last exchange</span> {card.lastExchange}</p>}
      {list('You promised', card.ourPromises)}
      {list('They promised', card.theirPromises)}
      {list('Talking points', card.talkingPoints)}
      {card.toRaise?.map(person => <div className="today-proactive__list" key={person.personId}>
        <Link className="today-proactive__label" to={`/people?personId=${encodeURIComponent(person.personId)}`}>To raise with {person.person}</Link>
        <ul>{person.items.map(item => <li key={item.id}>{item.text}</li>)}</ul>
      </div>)}
      {card.dealNoteId && <div className="today-brief__actions">
        {card.dealStage && <span className="today-brief__meta">{card.dealStage}{card.dealStageAgeDays === null ? ' · stage date unknown' : ` · ${card.dealStageAgeDays} days in stage`}</span>}
        <Link className="today-brief__quiet" to={noteLink(card.dealNoteId)}>Open deal brief <ArrowRight size={16} /></Link>
      </div>}
    </li>
  );
}

function Decision({ p, act, accept, dismiss, acceptLabel, children }: {
  p: PromiseProposal | CadenceNudge | ChaseProposal; act: ReturnType<typeof useProactiveAction>;
  accept?: ProactiveAction; dismiss: ProactiveAction; acceptLabel?: string; children: React.ReactNode;
}): React.ReactElement {
  const taskId = 'taskId' in p && p.status !== 'proposed' ? p.taskId : null;
  return (
    <li className="today-goals__date">
      {children}
      {p.status === 'proposed'
        ? <div className="today-brief__actions">
          {accept && <button type="button" className="today-brief__primary" disabled={act.isPending} onClick={() => { act.mutate({ action: accept, args: { id: p.id }, key: `a:${p.id}` }); }}>
            {busy(act, `a:${p.id}`) ? 'Creating...' : acceptLabel}</button>}
          {'draftId' in p && p.draftId && <Link className="today-brief__quiet" to={draftLink(p.draftId)}>Open draft <ArrowRight size={16} /></Link>}
          <button type="button" className="today-brief__quiet" disabled={act.isPending} onClick={() => { act.mutate({ action: dismiss, args: { id: p.id }, key: `d:${p.id}` }); }}>
            {busy(act, `d:${p.id}`) ? 'Saving...' : 'Dismiss'}</button>
        </div>
        : <div className="today-brief__actions"><span className="today-goals__decided">{p.status === 'accepted' ? 'Accepted' : 'Dismissed'}</span>
          {taskId && <Link className="today-brief__quiet" to={taskLink(taskId)}>Open task <ArrowRight size={16} /></Link>}
          {'draftId' in p && p.draftId && p.status === 'accepted' && <Link className="today-brief__quiet" to={draftLink(p.draftId)}>Open draft <ArrowRight size={16} /></Link>}
        </div>}
    </li>
  );
}

/** Today › Meeting preparation: prep cards from the Daily Briefing, then promises, chases and keep-in-touch nudges. */
export function MeetingPrepPanel(): React.ReactElement {
  const q = useProactive();
  const act = useProactiveAction();
  const prep = q.data?.meetingPrep;
  const running = Boolean(prep?.running) || busy(act, 'refresh');
  const allPromises = prep?.promises.filter(p => p.status === 'proposed' || p.reportDate === prep.reportDate) ?? [];
  const allChases = prep?.chases.filter(c => c.status === 'proposed') ?? [];
  const allCadence = prep?.cadence.filter(c => c.status === 'proposed') ?? [];
  const promises = allPromises.filter(p => !p.held);
  const chases = allChases.filter(c => !c.held);
  const cadence = allCadence.filter(c => !c.held);
  const heldCount = allPromises.length + allChases.length + allCadence.length - promises.length - chases.length - cadence.length;
  return (
    <div className="today-proactive">
      {q.isPending && <p className="today-brief__meta" role="status">Loading meeting prep...</p>}
      {q.isError && <p className="today-brief__error" role="alert">{describeApiError(q.error)}</p>}
      {prep && <>
        <p className="today-brief__meta">{prep.generatedAt ? `Prepared ${when(prep.generatedAt, true)} from the ${prep.reportDate ? when(prep.reportDate) : 'latest'} Daily Briefing.` : 'Athena prepares this after each Daily Briefing.'}</p>
        {prep.cards.length > 0
          ? <ul className="today-proactive__cards" aria-label="Prep cards">{prep.cards.map(c => <PrepCardView key={c.id} card={c} />)}</ul>
          : <p className="today-brief__empty">No meetings to prepare from the latest briefing.</p>}
        <section className="today-goals__section" aria-labelledby="prep-promises">
          <h4 id="prep-promises">Promises</h4>
          {promises.length === 0 ? <p className="today-brief__empty">{allPromises.length ? 'Promises are held for your next peak window.' : 'No new promises in the latest briefing.'}</p>
            : <ul className="today-goals__dates">{promises.map(p => <Decision key={p.id} p={p} act={act} accept="accept-promise" dismiss="dismiss-promise"
              acceptLabel={p.owner === 'richard' ? 'Create task and draft' : 'Track as Waiting on'}>
              <span className="today-goals__tidy-title">{p.owner === 'richard' ? 'You' : p.who}: {p.text}</span>
              <span className="today-brief__meta">{p.due ? `By ${when(p.due)}` : 'No date given'}{p.draft ? ` · Draft to ${p.draft.to || 'recipient'} on accept` : ''}</span>
            </Decision>)}</ul>}
        </section>
        <section className="today-goals__section" aria-labelledby="prep-chases">
          <h4 id="prep-chases">Chases</h4>
          {chases.length === 0 ? <p className="today-brief__empty">{allChases.length ? 'Chases are held for your next peak window.' : 'Nothing has been waiting five working days.'}</p>
            : <ul className="today-goals__dates">{chases.map(c => <Decision key={c.id} p={c} act={act} accept="accept-chase" dismiss="dismiss-chase" acceptLabel={c.draftId ? 'Accept' : c.dealProjectId ? 'Create task and draft' : 'Create draft'}>
                {c.dealNoteId ? <Link className="today-goals__tidy-title" to={noteLink(c.dealNoteId)}>{c.taskTitle}</Link>
                  : c.taskId ? <Link className="today-goals__tidy-title" to={taskLink(c.taskId)}>{c.taskTitle}</Link>
                    : <span className="today-goals__tidy-title">{c.taskTitle}</span>}
                <span className="today-brief__meta">{c.dealProjectId
                  ? `Stalled ${c.dealStalledDays ?? c.workingDays} days${c.dealStage ? ` in ${c.dealStage}` : ''}. Review and accept to create a linked Plan task and draft.`
                  : `${c.waitingOn ? `Waiting on ${c.waitingOn}` : 'Waiting'} for ${c.workingDays} working days. ${c.draftId ? 'A chase draft is ready.' : `Chase${c.draft?.to ? ` to ${c.draft.to}` : ''} drafted only if you accept.`}`}</span>
            </Decision>)}</ul>}
        </section>
        <section className="today-goals__section" aria-labelledby="prep-cadence">
          <h4 id="prep-cadence">Keep in touch</h4>
          {cadence.length === 0 ? <p className="today-brief__empty">{allCadence.length ? 'Keep-in-touch nudges are held for your next peak window.' : 'No one is overdue a note worth sending.'}</p>
            : <ul className="today-goals__dates">{cadence.map(c => <Decision key={c.id} p={c} act={act} accept="accept-cadence" dismiss="dismiss-cadence" acceptLabel="Create task and draft">
              <span className="today-goals__tidy-title">{c.person}</span>
              <span className="today-brief__meta">{c.workingDays} working days since {c.lastSeen ? when(c.lastSeen) : 'you last spoke'}. {c.reason}</span>
            </Decision>)}</ul>}
        </section>
        <HeldNote count={heldCount} data={q.data} />
        <div className="today-brief__actions">
          <button type="button" className="today-brief__quiet" disabled={running} onClick={() => { act.mutate({ action: 'refresh-meeting-prep', key: 'refresh' }); }}>
            <Renew size={16} /> {running ? 'Athena is preparing...' : 'Refresh meeting prep'}</button>
        </div>
        <p className="today-brief__meta">Nothing is sent and no task is created until you accept.</p>
      </>}
      <ActionError m={act} />
    </div>
  );
}

/** Work Athena stopped after five failures in a row, each with one question: try again, or leave it. */
function PausedWork({ paused, act }: { paused: LoopPause[]; act: ReturnType<typeof useProactiveAction> }): React.ReactElement | null {
  const open = paused.filter(p => p.status === 'open');
  if (!open.length) return null;
  return <>{open.map(p => <div key={p.key} className="today-goals__date today-goals__date--paused">
    <span className="today-goals__tidy-title">Paused: {p.kind === 'job' ? p.subjectTitle : `${p.specialistName ?? p.specialist ?? 'Specialist'} on “${p.subjectTitle}”`}</span>
    <span className="today-brief__meta">{p.question}</span>
    <div className="today-brief__actions">
      <button type="button" className="today-brief__primary" disabled={act.isPending} onClick={() => { act.mutate({ action: 'resume-paused', args: { id: p.key }, key: `r:${p.key}` }); }}>
        {busy(act, `r:${p.key}`) ? 'Starting...' : 'Try again'}</button>
      <button type="button" className="today-brief__quiet" disabled={act.isPending} onClick={() => { act.mutate({ action: 'stop-paused', args: { id: p.key }, key: `s:${p.key}` }); }}>
        {busy(act, `s:${p.key}`) ? 'Saving...' : 'Leave it'}</button>
    </div>
  </div>)}</>;
}

/** Scorecard footer: Athena's own record, and which kinds of proposal it has stopped making. */
export function ProposalLedger(): React.ReactElement | null {
  const q = useProactive();
  const act = useProactiveAction();
  const [open, setOpen] = useState(false);
  const l = q.data?.ledger;
  if (!l) return null;
  return (
    <section className="today-goals__athena" aria-labelledby="goals-ledger">
      <h4 id="goals-ledger">Athena's record</h4>
      <PausedWork paused={q.data?.paused ?? []} act={act} />
      <p className="today-brief__reason">{l.proposed} proposed · {l.accepted} accepted · {l.open} open · {l.ignored} ignored · {l.dismissed} rejected <span className="today-brief__meta">since {when(l.since)}</span></p>
      {l.stopped.map(s => <div key={s.type} className="today-goals__date">
        <span className="today-goals__tidy-title">Stopping: {s.label}</span>
        <span className="today-brief__meta">{s.reason}</span>
        <div className="today-brief__actions"><button type="button" className="today-brief__quiet" disabled={act.isPending}
          onClick={() => { act.mutate({ action: 'enable-proposal-type', args: { type: s.type }, key: s.type }); }}>{busy(act, s.type) ? 'Saving...' : 'Start again'}</button></div>
      </div>)}
      <button type="button" className="today-brief__quiet" aria-expanded={open} onClick={() => { setOpen(o => !o); }}>{open ? 'Hide breakdown' : 'Show breakdown'}</button>
      {open && <ul className="today-proactive__rows">{l.byType.filter(t => t.proposed > 0).map(t => <li key={t.type} className="today-proactive__row">
        <div className="today-goals__measure-top"><span className="today-goals__measure-label">{t.label}</span>
          <span className="today-brief__meta">{t.proposed} proposed · {t.accepted} accepted · {t.open} open · {t.ignored} ignored · {t.dismissed} rejected</span></div>
      </li>)}</ul>}
      <ActionError m={act} />
    </section>
  );
}
