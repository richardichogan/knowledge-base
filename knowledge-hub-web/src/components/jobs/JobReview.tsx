import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';
import { describeApiError } from '../../services/apiError';
import type { BuiltinRoutineSchedule, JobDefinition, JobProposal } from '../../types/jobs';
import { jobKinds, outputNames, scheduleLabel } from './jobPresentation';
import { confirmInWatchlistEditor } from '../discover/watchlistDraftEditor';

export function builtinScheduleLabel(schedule: BuiltinRoutineSchedule): string {
  if (schedule.kind === 'startup') return 'At production server startup';
  if (schedule.kind === 'interval') return `Every ${schedule.minutes} minutes`;
  if (schedule.kind === 'window') return `${schedule.day === null ? 'Daily' : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][schedule.day]} ${String(schedule.startHour).padStart(2, '0')}:00–${String(schedule.endHour).padStart(2, '0')}:00 · ${schedule.timezone}`;
  const time = `${String(schedule.hour).padStart(2, '0')}:00`;
  if (schedule.kind === 'weekdays') return `${schedule.days.map(day => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]).join(', ')} from ${time} · ${schedule.timezone}`;
  return schedule.kind === 'weekly'
    ? `${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][schedule.day]} at ${time} · ${schedule.timezone}`
    : `Daily from ${time} · ${schedule.timezone}`;
}

export function JobSummary({ definition: d }: { definition: JobDefinition }): React.ReactElement {
  const publishes = d.outputs.some(output => ['slack', 'blog', 'bluesky', 'linkedin'].includes(output));
  return <div className="kh-jobs__summary">
    <strong>{d.name}</strong>
    <p>{scheduleLabel(d.schedule)} <span className="kh-jobs__muted">· {d.schedule.timezone}</span></p>
    <p className="kh-jobs__muted">{jobKinds[d.kind]} · {d.outputs.map(output => outputNames[output]).join(', ') || 'Source ingestion'}
      {publishes && ` · ${d.approval === 'required' ? 'Approval required' : 'Automatic publishing'}`}</p>
    {(d.deviceId || d.prompt) && <details className="kh-jobs__event"><summary>Prompt and file settings</summary>
      {d.deviceId && <p>Desktop: {d.deviceId} · Input: {d.inputFolder || 'none'} · File output: {d.outputFolder || 'none'}</p>}
      {d.prompt && <pre className="kh-jobs__content">{d.prompt}</pre>}
    </details>}
  </div>;
}
export function JobArtifacts({ value }: { value: unknown }): React.ReactElement {
  const links = new Set<string>();
  function visit(v: unknown): void {
    if (typeof v === 'string' && /^(https:\/\/[^\s]+|\/(?:think|chat|jobs)\?[^\s]+)$/.test(v)) links.add(v);
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  }
  visit(value);
  const artifacts = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const contentKeys = ['markdown', 'slackText', 'bluesky', 'linkedin'];
  const hasContent = artifacts && contentKeys.some(key => typeof artifacts[key] === 'string');
  return <><div className="kh-jobs__actions">{[...links].map(url => <a key={url} href={url} target="_blank" rel="noreferrer">{url}</a>)}</div>
    {hasContent && contentKeys.map(key => typeof artifacts[key] === 'string' && artifacts[key] ? <section key={key}>
      <h4>{key === 'markdown' ? 'Generated content' : key === 'slackText' ? 'Slack summary' : `${key === 'bluesky' ? 'Bluesky' : 'LinkedIn'} copy (published blog link appended at delivery)`}</h4>
      <pre className="kh-jobs__content">{artifacts[key]}</pre>
    </section> : null)}
    {hasContent && artifacts.blog !== undefined && <section><h4>Exact blog payload</h4><pre className="kh-jobs__content">{JSON.stringify(artifacts.blog, null, 2)}</pre></section>}
    {hasContent ? <details className="kh-jobs__event"><summary>Source evidence, account details and delivery receipts</summary><pre className="kh-jobs__content">{JSON.stringify(value, null, 2)}</pre></details>
      : <pre className="kh-jobs__content">{JSON.stringify(value, null, 2)}</pre>}</>;
}
export function JobChatConfirmations({ sessionId }: { sessionId: string | null }): React.ReactElement | null {
  const queryClient = useQueryClient();
  const [items, setItems] = useState<JobProposal[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [previousSessionId, setPreviousSessionId] = useState(sessionId);
  if (previousSessionId !== sessionId) {
    setPreviousSessionId(sessionId);
    setItems([]);
    setError('');
  }
  useEffect(() => {
    let active = true;
    if (!sessionId) return;
    const load = (): void => {
      void api.jobs<JobProposal[]>(`/proposals?sessionId=${encodeURIComponent(sessionId)}`)
        .then(result => { if (active) setItems(result); })
        .catch(err => { if (active) setError(describeApiError(err)); });
    };
    load();
    const timer = window.setInterval(load, 10000);
    return () => { active = false; window.clearInterval(timer); };
  }, [sessionId]);
  async function decide(id: string, confirm: boolean): Promise<void> {
    setBusy(true); setError('');
    try {
      const proposal = items.find(item => item.id === id)?.payload;
      const handled = confirm && proposal
        && (proposal.operation === 'watchlist-draft-update' || proposal.operation === 'new-watchlist-draft-update')
        && await confirmInWatchlistEditor(id, proposal);
      if (!handled) await api.jobs(`/proposals/${id}/${confirm ? 'confirm' : 'reject'}`, 'POST', {});
      setItems(current => current.filter(p => p.id !== id));
      if (confirm && items.some(item => item.id === id && ['feature-guidance', 'feature-guidance-create', 'memory-update', 'memory-create'].includes(item.payload.operation))) {
        void queryClient.invalidateQueries({ queryKey: ['memories'] });
        void queryClient.invalidateQueries({ queryKey: ['skill-catalogue'] });
      }
      if (confirm && items.some(item => item.id === id && (item.payload.operation === 'watchlist-update' || item.payload.operation === 'watchlist-draft-update'))) {
        void queryClient.invalidateQueries({ queryKey: ['watchlists'] });
      }
    } catch (err) { setError(describeApiError(err)); }
    finally { setBusy(false); }
  }
  if (!items.length && !error) return null;
  return <section className="kh-jobs kh-jobs--chat" aria-label="Job confirmations">
    {error && <p role="alert" className="kh-jobs__error">{error}</p>}
    {items.map(item => <article className="kh-jobs__card" key={item.id}>
      {item.payload.operation === 'watchlist-draft-update' || item.payload.operation === 'new-watchlist-draft-update' ? <>
        <h3>Review shared draft: {item.payload.name}</h3>
        <p>Current shared draft</p><pre className="kh-jobs__content">{JSON.stringify(item.payload.current, null, 2)}</pre>
        <p>Proposed shared draft</p><pre className="kh-jobs__content">{JSON.stringify(item.payload.draft, null, 2)}</pre>
        <p>Confirmation changes the shared draft only; it does not {item.payload.operation === 'new-watchlist-draft-update' ? 'create a watchlist' : 'change the saved watchlist'}. A different editor or newer draft blocks the change. The open editor must be synchronised first.</p>
      </> : item.payload.operation === 'watchlist-update' ? <>
        <h3>Review watchlist: {item.payload.name}</h3>
        <p>Current configuration</p><pre className="kh-jobs__content">{JSON.stringify(item.payload.current, null, 2)}</pre>
        <p>Proposed configuration</p><pre className="kh-jobs__content">{JSON.stringify(item.payload.config, null, 2)}</pre>
        <p>Confirmation checks the saved revision and blocks changes while an edit or shared draft is protected.</p>
      </> : item.payload.operation === 'feature-guidance' ? <>
        <h3>Review guidance for {item.payload.name}</h3>
        <p>Current guidance</p><pre className="kh-jobs__content">{item.payload.current}</pre>
        <p>Proposed changes</p><pre className="kh-jobs__content">{JSON.stringify(item.payload.patch, null, 2)}</pre>
        <p>Confirmation checks the saved revision and blocks changes while an unsaved edit is protected.</p>
      </> : item.payload.operation === 'feature-guidance-create' ? <>
        <h3>Add guidance for {item.payload.name}</h3>
        <p>Built-in guidance</p><pre className="kh-jobs__content">{item.payload.current}</pre>
        <p>Proposed saved guidance</p><pre className="kh-jobs__content">{item.payload.content}</pre>
        <p>Confirmation adds an instruction to this feature. It does not replace any existing unsaved edit or saved instruction.</p>
      </> : item.payload.operation === 'memory-update' ? <>
        <h3>Change a saved {item.payload.name}</h3>
        <p>Current text</p><pre className="kh-jobs__content">{item.payload.current}</pre>
        <p>Proposed changes</p><pre className="kh-jobs__content">{JSON.stringify(item.payload.patch, null, 2)}</pre>
        <p>Athena applies saved entries to later replies. Confirmation checks the saved revision and blocks changes while an unsaved edit is protected.</p>
      </> : item.payload.operation === 'memory-create' ? <>
        <h3>Save {item.payload.kind === 'rule' ? 'a written rule' : 'an instruction'} ({item.payload.scopeValue ? `${item.payload.scopeType}: ${item.payload.scopeValue}` : 'everywhere'})</h3>
        <pre className="kh-jobs__content">{item.payload.content}</pre>
        <p>Athena applies saved {item.payload.kind === 'rule' ? 'rules' : 'instructions'} to later replies. Nothing is saved until you confirm.</p>
      </> : item.payload.operation === 'blog-publish' ? <>
        <h3>Publish to the blog: {item.payload.title || 'Untitled'}</h3>
        {item.payload.excerpt && <p>{item.payload.excerpt}</p>}
        {item.payload.missing.length > 0 && <p>Fields the note does not supply: {item.payload.missing.join(', ')}</p>}
        <p>Confirmation publishes the saved version of this note publicly. It cannot be undone from Athena.</p>
      </> : item.payload.operation === 'builtin-settings' ? <>
        <h3>Review {item.payload.name}</h3>
        <p>{item.payload.enabled ? 'Enabled' : 'Paused'} · {builtinScheduleLabel(item.payload.schedule)}</p>
        <p>Confirming changes the production routine settings; existing running work is not cancelled.</p>
      </> : item.payload.operation === 'feed-settings' ? <>
        <h3>Review {item.payload.id === 'bluesky' ? 'Bluesky' : 'Blog / LinkedIn'} automation</h3>
        <p>Posting automation: <strong>{item.payload.enabled ? 'On' : 'Off'}</strong></p>
        <p>{item.payload.policy.startHour}:00–{item.payload.policy.endHour}:00 · {item.payload.policy.timezone} · {item.payload.policy.days.map(d => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ')}</p>
        <p>Expires after {item.payload.policy.expiryHours} hours. {item.payload.policy.guidance || 'Standing editorial guidance applies.'}</p>
        {item.payload.id === 'bluesky' && item.payload.policy.hashtagWords && <p>Bluesky hashtag words: {item.payload.policy.hashtagWords.join(', ') || 'None'}</p>}
        <p>Editorial checks still apply. Blog and LinkedIn each require human approval.</p>
        <a href="/discover?publishing=1">Open publishing review</a>
      </> : <>
        <h3>{item.payload.operation === 'save' ? 'Review job configuration' : item.payload.operation === 'approve' ? 'Approve delivery' : item.payload.preview ? 'Preview job' : 'Run job now'}</h3>
        <JobSummary definition={item.payload.definition} />
        {item.payload.artifacts && <JobArtifacts value={item.payload.artifacts} />}
        <p>{item.payload.operation === 'save' ? item.payload.enabled ? 'Confirming enables this schedule and its stated permissions.' : 'This will save a paused draft.' : 'Confirm only after reviewing the configuration and outgoing content.'}</p>
      </>}
      <div className="kh-jobs__actions">
        <button type="button" disabled={busy} onClick={() => { void decide(item.id, true); }}>Confirm</button>
        <button type="button" disabled={busy} onClick={() => { void decide(item.id, false); }}>Reject</button>
      </div>
    </article>)}
  </section>;
}
