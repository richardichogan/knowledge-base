import React, { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { describeApiError, requireApiData } from '../services/apiError';
import type { AgendaItem } from '../types/people';

const MAX_TEXT = 500;
/** Query keys that show "To raise" items elsewhere (Today prep cards, Prepare meeting). */
const RELATED_KEYS = [['today', 'proactive'], ['meeting-preparation']] as const;

/** A person's running agenda: things to bring up the next time you talk. Athena adds to it when asked. */
export function PersonAgenda({ personId, name }: { personId: string; name: string }): React.ReactElement {
  const qc = useQueryClient();
  const agenda = useQuery({ queryKey: ['person-agenda', personId], queryFn: async () => requireApiData(await api.getPersonAgenda(personId)) });
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const run = async <T,>(action: () => Promise<Parameters<typeof requireApiData<T>>[0]>): Promise<boolean> => {
    if (working.current) return false;
    working.current = true; setBusy(true); setError('');
    try {
      requireApiData(await action());
      await Promise.all([qc.invalidateQueries({ queryKey: ['person-agenda', personId] }), ...RELATED_KEYS.map(queryKey => qc.invalidateQueries({ queryKey }))]);
      return true;
    } catch (cause) { setError(describeApiError(cause)); return false; }
    finally { working.current = false; setBusy(false); }
  };
  const open = agenda.data?.filter(item => item.status === 'open') ?? [];
  const raised = agenda.data?.filter(item => item.status === 'raised') ?? [];
  const row = (item: AgendaItem): React.ReactElement => <li key={item.id} className={`people-page__agenda-item${item.status === 'raised' ? ' people-page__agenda-item--raised' : ''}`}>
    <label className="people-page__checkbox">
      <input type="checkbox" checked={item.status === 'raised'} disabled={busy}
        onChange={event => { void run(() => api.setPersonAgendaItemRaised(personId, item.id, event.target.checked)); }} />
      <span>{item.text}</span>
    </label>
    <span className="people-page__agenda-meta">
      {item.createdBy === 'athena' ? 'Added by Athena' : 'Added'} {new Date(item.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
      {item.raisedAt && ` · raised ${new Date(item.raisedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`}
    </span>
    <button type="button" className="people-page__button people-page__button--danger" disabled={busy} aria-label={`Remove: ${item.text}`}
      onClick={() => { void run(() => api.removePersonAgendaItem(personId, item.id)); }}>Remove</button>
  </li>;
  return <section className="people-page__agenda" aria-label={`To raise with ${name}`}>
    <h3>To raise</h3>
    <p>Things to bring up the next time you talk to {name}. Open items appear under their meetings in meeting preparation.</p>
    {agenda.isPending && <p role="status">Loading the list...</p>}
    {agenda.error && <p className="people-page__notice people-page__notice--error" role="alert">{describeApiError(agenda.error)}{' '}
      <button className="people-page__button" onClick={() => { void agenda.refetch(); }}>Retry</button></p>}
    {error && <p className="people-page__notice people-page__notice--error" role="alert">{error}</p>}
    {agenda.data && !open.length && <p>Nothing to raise yet.</p>}
    {open.length > 0 && <ul className="people-page__agenda-list" aria-label="Open items">{open.map(row)}</ul>}
    <form className="people-page__agenda-add" onSubmit={event => {
      event.preventDefault();
      if (!text.trim()) return;
      void run(() => api.addPersonAgendaItem(personId, text.trim())).then(saved => { if (saved) setText(''); });
    }}>
      <label>Add an item
        <input value={text} maxLength={MAX_TEXT} disabled={busy} placeholder="What do you want to raise?" onChange={event => { setText(event.target.value); }} />
      </label>
      <button className="people-page__button" disabled={busy || !text.trim()}>{busy ? 'Saving...' : 'Add'}</button>
    </form>
    {raised.length > 0 && <details className="people-page__agenda-raised">
      <summary>Recently raised ({raised.length})</summary>
      <ul className="people-page__agenda-list" aria-label="Recently raised items">{raised.map(row)}</ul>
    </details>}
  </section>;
}
