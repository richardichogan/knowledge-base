import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown } from '@carbon/icons-react';
import { AppDialog } from '../components/AppDialog';
import { api } from '../services/api';
import { describeApiError, requireApiData } from '../services/apiError';
import type { DealDeskRow, ProactiveAction } from '../types/goals';
import { DEAL_STAGES, type DealStage } from './constants';

const DEAL_STAGES_KEY = ['deal-stages'] as const;
const isStage = (value: string | undefined): value is DealStage => DEAL_STAGES.some(stage => stage === value);
type DialogState = { kind: 'proposal'; transition: boolean } | { kind: 'outcome'; stage: 'Won' | 'Lost' };
type EventFields = Record<string, string>;

/** Stage per Deal desk note, including the event-backed properties shown beside the existing selector. */
export function useDealStages(enabled = true) {
  return useQuery({
    queryKey: DEAL_STAGES_KEY,
    queryFn: async () => requireApiData(await api.getDealStages()),
    enabled,
    staleTime: 30_000,
  });
}

export const DealStageBadge: React.FC<{ stage: string | undefined }> = ({ stage }) => {
  if (!isStage(stage)) return null;
  return <span className={`kh-deal-stage kh-deal-stage--${stage.toLowerCase()}`}>{stage}</span>;
};

/** Shared confirmation for stage changes, proposal records and outcomes. */
export const DealEventDialog: React.FC<{
  state: DialogState; onClose: () => void; onConfirm: (fields: EventFields) => void; busy: boolean; error?: string | undefined;
}> = ({ state, onClose, onConfirm, busy, error }) => {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [proposalKind, setProposalKind] = useState<'new' | 'revision'>('new');
  const [evidenceType, setEvidenceType] = useState<'draft' | 'note' | 'word'>('draft');
  const [evidence, setEvidence] = useState('');
  const [reason, setReason] = useState('');
  const [lesson, setLesson] = useState('');
  const [valueText, setValueText] = useState('');
  const proposal = state.kind === 'proposal';
  const ready = Boolean(date && (proposal ? evidence.trim() : reason.trim()));
  const title = proposal ? 'Confirm proposal sent' : `Record ${state.stage.toLowerCase()} outcome`;
  const submit = (): void => {
    if (!ready || busy) return;
    onConfirm(proposal
      ? { proposalDate: date, proposalKind, evidenceType, evidence }
      : { outcomeDate: date, outcomeReason: reason, lesson, valueText });
  };
  return <AppDialog title={title} className="kh-deal-event-dialog" onClose={onClose} actions={<>
    <button type="button" className="kh-dialog__button" disabled={busy} onClick={onClose}>Cancel</button>
    <button type="button" className="kh-dialog__button kh-dialog__button--primary" disabled={!ready || busy} onClick={submit}>
      {busy ? 'Saving…' : proposal ? 'Confirm and record' : `Save ${state.stage}`}
    </button>
  </>}>
    <div className="kh-deal-event-form">
      {proposal
        ? <>
          <label className="kh-deal-event-form__field"><span>Proposal date</span>
            <input type="date" value={date} max={new Date().toISOString().slice(0, 10)} onChange={e => { setDate(e.target.value); }} />
          </label>
          <label className="kh-deal-event-form__field"><span>Proposal type</span>
            <select value={proposalKind} onChange={e => { setProposalKind(e.target.value as 'new' | 'revision'); }}>
              <option value="new">New proposal — counts toward the goal</option>
              <option value="revision">Revision — logged, not counted again</option>
            </select>
          </label>
          <label className="kh-deal-event-form__field"><span>Evidence source</span>
            <select value={evidenceType} onChange={e => { setEvidenceType(e.target.value as 'draft' | 'note' | 'word'); }}>
              <option value="draft">Sent draft / proposal</option>
              <option value="note">Note or meeting record</option>
              <option value="word">Confirmed by Richard</option>
            </select>
          </label>
          <label className="kh-deal-event-form__field"><span>Evidence or reference</span>
            <textarea rows={3} maxLength={1000} value={evidence} onChange={e => { setEvidence(e.target.value); }} placeholder="A document title, note, link reference or confirmation" />
          </label>
          <p>Only a confirmed new proposal increases the Imagine goal count. Revisions are recorded without adding another count.</p>
        </>
        : <>
          <label className="kh-deal-event-form__field"><span>Outcome date</span>
            <input type="date" value={date} max={new Date().toISOString().slice(0, 10)} onChange={e => { setDate(e.target.value); }} />
          </label>
          <label className="kh-deal-event-form__field"><span>Reason</span>
            <textarea rows={2} maxLength={1000} value={reason} onChange={e => { setReason(e.target.value); }} />
          </label>
          <label className="kh-deal-event-form__field"><span>Lesson (optional)</span>
            <textarea rows={2} maxLength={1500} value={lesson} onChange={e => { setLesson(e.target.value); }} />
          </label>
          <label className="kh-deal-event-form__field"><span>Value, including currency if known (optional)</span>
            <input maxLength={100} value={valueText} onChange={e => { setValueText(e.target.value); }} />
          </label>
        </>}
      {error && <p className="kh-deal-event-form__error" role="alert">{error}</p>}
    </div>
  </AppDialog>;
};

/** Properties-panel selector; proposal and outcome transitions are recorded only after confirmation. */
export const DealStageProperties: React.FC<{ noteId: string; disabled: boolean }> = ({ noteId, disabled }) => {
  const queryClient = useQueryClient();
  const stages = useDealStages();
  const details = stages.data?.[noteId];
  const stage = details?.stage ?? undefined;
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const invalidate = async (): Promise<void> => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: DEAL_STAGES_KEY }),
      queryClient.invalidateQueries({ queryKey: ['today', 'proactive'] }),
      queryClient.invalidateQueries({ queryKey: ['today', 'goals'] }),
    ]);
  };
  const change = useMutation({
    mutationFn: async ({ next, fields }: { next: DealStage; fields?: EventFields }) =>
      requireApiData(await api.setDealStage(noteId, next, fields)),
    onSuccess: invalidate,
  });
  const recordProposal = useMutation({
    mutationFn: async (fields: EventFields) =>
      requireApiData(await api.proactiveAction('record-proposal-sent' as ProactiveAction, { noteId, ...fields })),
    onSuccess: invalidate,
  });
  const error = change.error ?? recordProposal.error ?? stages.error;
  const choose = (next: DealStage): void => {
    if (next === 'Propose') setDialog({ kind: 'proposal', transition: true });
    else if (next === 'Won' || next === 'Lost') setDialog({ kind: 'outcome', stage: next });
    else change.mutate({ next });
  };
  const confirm = (fields: EventFields): void => {
    if (!dialog) return;
    if (dialog.kind === 'proposal') {
      if (dialog.transition) change.mutate({ next: 'Propose', fields });
      else recordProposal.mutate(fields);
    } else change.mutate({ next: dialog.stage, fields });
    setDialog(null);
  };
  return (
    <section className="kh-deal-properties" aria-label="Deal stage">
      <h3>Deal stage <DealStageBadge stage={stage} /></h3>
      <label className="kh-deal-properties__field">
        <span className="notes-meta-section-label">Stage</span>
        <span className="notes-meta-select-field">
          <select className="notes-meta-type-select" value={isStage(stage) ? stage : ''}
            disabled={disabled || stages.isLoading || change.isPending || recordProposal.isPending}
            onChange={event => { if (isStage(event.target.value)) choose(event.target.value); }}>
            {!isStage(stage) && <option value="" disabled>{stages.isLoading ? 'Loading…' : 'Not set'}</option>}
            {DEAL_STAGES.map(option => <option key={option} value={option}>{option}</option>)}
          </select>
          <ChevronDown size={16} aria-hidden="true" />
        </span>
      </label>
      {details?.stageAgeDays !== null && details?.stageAgeDays !== undefined
        ? <p>In this stage for {details.stageAgeDays} day{details.stageAgeDays === 1 ? '' : 's'}{details.stageSince ? ` since ${new Date(details.stageSince).toLocaleDateString('en-GB')}` : ''}.</p>
        : <p>Stage date unknown; it predates the event history.</p>}
      {details?.stalled && <p className="kh-deal-properties__stalled">No recent stage move, evidence or open next step for at least 14 days.</p>}
      {details?.outcome && <div className="kh-deal-properties__outcome">
        <strong>{details.outcome.toStage} · {details.outcome.outcomeDate}</strong>
        <p>{details.outcome.outcomeReason}</p>
        {details.outcome.lesson && <p>Lesson: {details.outcome.lesson}</p>}
        {details.outcome.valueText && <p>Value: {details.outcome.valueText}</p>}
      </div>}
      {stage === 'Propose' && <button type="button" className="kh-btn-ghost" disabled={change.isPending || recordProposal.isPending}
        onClick={() => { setDialog({ kind: 'proposal', transition: false }); }}>Record proposal sent</button>}
      {error && <p className="kh-deal-properties__error" role="alert">{describeApiError(error)}</p>}
      {(change.isPending || recordProposal.isPending) && <p role="status">Saving…</p>}
      <p>The weekly job adds next steps and people and moves the stage. It never changes your headings or rows you have edited.</p>
      {dialog && <DealEventDialog state={dialog} onClose={() => { setDialog(null); }}
        onConfirm={confirm} busy={change.isPending || recordProposal.isPending}
        error={change.error || recordProposal.error ? describeApiError(change.error ?? recordProposal.error) : undefined} />}
    </section>
  );
};
