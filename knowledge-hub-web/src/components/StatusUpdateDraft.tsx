/**
 * components/StatusUpdateDraft.tsx — "Draft status update": Athena writes an update from saved evidence for the last
 * seven days and saves it unsent in Plan › Drafts with a task to send it. One workstream (on the workstream page) or
 * the whole week (on the Friday scorecard). Nothing is sent.
 */
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { describeApiError, requireApiData } from '../services/apiError';

const MAX_RECIPIENT = 200;

export function StatusUpdateDraft({ projectId }: { projectId: string | null }): React.ReactElement {
  const qc = useQueryClient();
  const weekly = projectId === null;
  const [recipient, setRecipient] = useState('');
  const draft = useMutation({
    mutationFn: async () => requireApiData(await api.draftStatusUpdate(projectId, recipient)),
    onSuccess: () => { for (const queryKey of [['work-drafts'], ['tasks'], ['today-tasks'], ['project-cockpit']]) void qc.invalidateQueries({ queryKey }); },
  });
  const result = draft.data;
  const fieldId = `status-update-for-${projectId ?? 'weekly'}`;
  const intro = `Athena drafts ${weekly ? 'one update across all your work' : 'an update on this workstream'} from saved evidence for the last seven days: completed tasks, work in progress, anything blocked or waiting, and open risks and issues. It is saved unsent in Plan › Drafts with a task to send it. Nothing is sent.`;
  const status = <>
    {draft.isPending && <p className={weekly ? 'today-brief__meta' : undefined} role="status">Athena is reading the saved evidence and drafting the update. This takes up to a minute.</p>}
    {draft.isError && <p className={weekly ? 'today-brief__error' : 'kh-work-context__warning'} role="alert">The update could not be drafted. {describeApiError(draft.error)}</p>}
    {result && !draft.isPending && <p className={weekly ? 'today-brief__meta' : undefined} role="status">
      Draft saved, unsent: <Link to={result.url}>{result.title}</Link>. Written from {result.evidence.completed} completed task{result.evidence.completed === 1 ? '' : 's'},
      {' '}{result.evidence.heldUp} blocked or waiting and {result.evidence.openRegister} open {result.evidence.openRegister === 1 ? 'risk, issue or question' : 'risks, issues or questions'}
      {result.evidence.truncated ? '; some evidence was beyond the limits read' : ''}. Check it before you send it.
    </p>}
  </>;
  if (weekly) {
    return <section className="today-goals__section" aria-labelledby="goals-weekly-update">
      <h4 id="goals-weekly-update">Weekly update</h4>
      <p className="today-brief__meta">{intro}</p>
      <div className="today-goals__record">
        <label className="today-brief__sr" htmlFor={fieldId}>Who the update is for (optional)</label>
        <input id={fieldId} value={recipient} maxLength={MAX_RECIPIENT} disabled={draft.isPending} placeholder="Who it is for (optional), e.g. your manager" onChange={event => { setRecipient(event.target.value); }} />
        <button type="button" className="today-brief__primary" disabled={draft.isPending} onClick={() => { draft.mutate(); }}>{draft.isPending ? 'Drafting...' : 'Draft weekly update'}</button>
      </div>
      {status}
    </section>;
  }
  return <section className="kh-work-context kh-progress-review" aria-label="Status update">
    <h3>Status update</h3>
    <p>{intro}</p>
    <div className="kh-work-context__actions">
      <label className="kh-work-context__field" htmlFor={fieldId}>For (optional)
        <input id={fieldId} value={recipient} maxLength={MAX_RECIPIENT} disabled={draft.isPending} placeholder="Client or stakeholder the update is for" onChange={event => { setRecipient(event.target.value); }} />
      </label>
      <button className="kh-btn-accent" type="button" disabled={draft.isPending} onClick={() => { draft.mutate(); }}>{draft.isPending ? 'Drafting...' : 'Draft status update'}</button>
    </div>
    {status}
  </section>;
}
