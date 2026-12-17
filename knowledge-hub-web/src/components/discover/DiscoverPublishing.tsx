import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AppDialog } from '../AppDialog';
import { BlockingProgress } from '../BlockingProgress';
import { ReviewWorkspace, ReviewItem } from '../ReviewWorkspace';
import { useAthenaContext } from '../../context/AthenaContext';
import { BlogPostEditor } from './BlogPostEditor';
import { api } from '../../services/api';
import { describeApiError } from '../../services/apiError';
import { sanitizeHtml } from '../../utils/sanitizeHtml';
import { confirmDialog } from '../../services/appDialogs';
import { CampaignArtwork } from '../../notes/PodcastCampaign';
import type { FeedPolicy, PublishingFeed, PublishingTopic, PublishingDraft, PublishingDetail, PublishingDelivery, PublishingEvent, PublishingScheduleEntry, ScheduledPodcastPost, PublishingPicks, PublishingReplyPost } from '../../types/publishing';

const names = { bluesky: 'Bluesky', 'blog-linkedin': 'Blog / LinkedIn', blog: 'Blog', linkedin: 'LinkedIn' };
const when = (value: string | null): string => value ? new Date(value).toLocaleString('en-GB') : 'Not yet';
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
type Action = (path: string, method: 'POST' | 'PUT', body: unknown) => Promise<boolean>;
function sourceLink(value: string): string | undefined {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined; }
  catch { return undefined; }
}
export function PublishingFeedControls({ feeds, act, busy }: { feeds: PublishingFeed[]; act: Action; busy: boolean }): React.ReactElement {
  return <>{feeds.map(feed => <section className="kh-publishing__feed" key={feed.id}>
    <div><h3>{names[feed.id]}</h3><p>{feed.id === 'bluesky' ? 'Microsoft-first updates and coordinated blog promotion. Send a draft for scheduling once; spacing is preferred but does not block delivery.' : 'Selective Microsoft-focused analysis, blog first. Send the package for scheduling once; spacing is preferred but does not block delivery.'}</p></div>
    <button type="button" role="switch" className="kh-publishing__switch" aria-label={`${names[feed.id]} posting automation`} aria-checked={feed.enabled} disabled={busy}
      onClick={() => { void act(`/feeds/${feed.id}`, 'PUT', { ...feed, enabled: !feed.enabled }); }}><span aria-hidden="true" />{feed.enabled ? 'On' : 'Off'}</button>
    <details className="kh-publishing__policy"><summary>Schedule and guidance</summary><PolicyEditor key={feed.revision} feed={feed} act={act} busy={busy} /></details>
  </section>)}</>;
}

function PolicyEditor({ feed, act, busy }: { feed: PublishingFeed; act: Action; busy: boolean }): React.ReactElement {
  const [policy, setPolicy] = useState<FeedPolicy>(feed.policy);
  function field<K extends keyof FeedPolicy>(key: K, value: FeedPolicy[K]): void { setPolicy(p => ({ ...p, [key]: value })); }
  return <form className="kh-publishing__form" onSubmit={e => { e.preventDefault(); void act(`/feeds/${feed.id}`, 'PUT', { ...feed, policy }); }}>
    <div className="kh-publishing__fields">
      <label>Timezone<input spellCheck={false} required value={policy.timezone} onChange={e => field('timezone', e.target.value)} /></label>
      <label>From<input required type="number" min={0} max={23} value={policy.startHour} onChange={e => field('startHour', Number(e.target.value))} /></label>
      <label>Until<input required type="number" min={1} max={24} value={policy.endHour} onChange={e => field('endHour', Number(e.target.value))} /></label>
    </div>
    <fieldset className="kh-publishing__days"><legend>Publishing days</legend>{weekdays.map((day, i) => <label key={day}>
      <input type="checkbox" checked={policy.days.includes(i)} onChange={e => field('days', e.target.checked ? [...policy.days, i] : policy.days.filter(d => d !== i))} />{day}
    </label>)}</fieldset>
    <label>Editorial guidance<textarea rows={3} maxLength={4000} value={policy.guidance} onChange={e => field('guidance', e.target.value)} /></label>
    <p className="kh-publishing__meta">Hours use the selected timezone, including daylight saving.</p>
    <button disabled={busy} type="submit">Save policy</button>
  </form>;
}
function DraftEditor({ draft, busy, onDone }: { draft: PublishingDraft; busy: boolean; onDone: () => void }): React.ReactElement {
  const qc = useQueryClient();
  const [content, setContent] = useState(draft.content);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const dirty = useRef(false);
  const closed = useRef(false);
  const identity = useRef<{ editorId: string; registrationId: string } | null>(null);
  const key = `athena-publishing-draft:${draft.id}`;
  useEffect(() => {
    let active = true;
    let unlock = (): void => {};
    const start = (async (): Promise<void> => {
      const saved = sessionStorage.getItem(key);
      if (saved) {
        const recovery: unknown = JSON.parse(saved);
        if (!recovery || typeof recovery !== 'object' || !('version' in recovery) || !('content' in recovery)
          || recovery.version !== draft.version || !recovery.content || typeof recovery.content !== 'object' || Array.isArray(recovery.content)) {
          throw new Error('The saved local draft needs its original version. Your local edits have been retained.');
        }
        dirty.current = true;
        if (active) setContent(recovery.content as Record<string, unknown>);
      }
      const identityKey = `${key}:editor`;
      let editorId = sessionStorage.getItem(identityKey) ?? crypto.randomUUID();
      if (navigator.locks) {
        const release = await new Promise<(() => void) | null>((resolve, reject) => {
          void navigator.locks.request(`athena-publishing-editor:${editorId}`, { ifAvailable: true }, async lock => {
            if (!lock) { resolve(null); return; }
            await new Promise<void>(done => resolve(done));
          }).catch(reject);
        });
        if (release) unlock = release;
        else editorId = crypto.randomUUID();
      } else editorId = crypto.randomUUID();
      sessionStorage.setItem(identityKey, editorId);
      const registrationId = crypto.randomUUID();
      await api.publishing(`/drafts/${draft.id}/editor-presence`, 'POST', { version: draft.version, editorId, registrationId, open: true });
      identity.current = { editorId, registrationId };
      if (active) setReady(true);
    })().catch((failure: unknown) => {
      if (active) setError(`Editing could not start: ${describeApiError(failure)}`);
      unlock();
    });
    return () => {
      active = false;
      void start.then(async () => {
        const registered = identity.current;
        if (!closed.current && !dirty.current && registered) {
          try {
            await api.publishing(`/drafts/${draft.id}/editor-presence`, 'POST', { version: draft.version, ...registered, open: false });
          } catch (failure) { console.error('[Publishing] Could not close editor:', failure); }
        }
        unlock();
      });
    };
  }, [draft.id, draft.version, key]);
  const field = (name: string, value: unknown): void => {
    const next = { ...content, [name]: value };
    try {
      sessionStorage.setItem(key, JSON.stringify({ version: draft.version, content: next }));
      dirty.current = true;
      setContent(next);
    } catch (failure) { setError(`The local draft could not be saved: ${describeApiError(failure)}`); }
  };
  async function finish(discard: boolean): Promise<void> {
    try {
      const registered = identity.current;
      if (registered) await api.publishing(`/drafts/${draft.id}/editor-presence`, 'POST', { version: draft.version, ...registered, open: false });
      closed.current = true;
      if (discard || dirty.current) sessionStorage.removeItem(key);
      sessionStorage.removeItem(`${key}:editor`);
      dirty.current = false;
      onDone();
      if (saved) void qc.invalidateQueries({ queryKey: ['publishing'] });
    } catch (failure) { setError(`Could not finish editing: ${describeApiError(failure)}`); }
  }
  async function save(): Promise<void> {
    setSaving(true); setError('');
    try {
      await api.publishing(`/drafts/${draft.id}`, 'PUT', { version: draft.version, content });
      setSaved(true);
      dirty.current = false;
      sessionStorage.removeItem(key);
      const registered = identity.current;
      if (!registered) throw new Error('The saved editor registration is unavailable.');
      await api.publishing(`/drafts/${draft.id}/editor-presence`, 'POST', { version: draft.version, ...registered, open: false });
      closed.current = true;
      sessionStorage.removeItem(`${key}:editor`);
      onDone();
      void qc.invalidateQueries({ queryKey: ['publishing'] });
    } catch (failure) { setError(`Could not finish saving: ${describeApiError(failure)}`); }
    finally { setSaving(false); }
  }
  return <form className="kh-publishing__form" onSubmit={e => {
    e.preventDefault();
    if (ready && !busy && !saving && !saved) void save();
  }}>
    {error && <p role="alert" className="kh-publishing__error">{error}</p>}
    {!ready && !error && <p role="status">Preparing the editor…</p>}
    {draft.destination === 'blog' ? <>
      {['title', 'slug', 'excerpt', 'summary'].map(key => <label key={key}>{key === 'title' ? 'Title' : key === 'slug' ? 'Slug' : key === 'excerpt' ? 'Excerpt' : 'Summary'}
        <textarea disabled={!ready || busy || saving || saved} required={key !== 'excerpt'} rows={key === 'summary' ? 3 : 2} value={String(content[key] ?? '')} onChange={e => field(key, e.target.value)} />
      </label>)}
      <BlogPostEditor value={String(content.content ?? '')} onChange={value => field('content', value)} disabled={!ready || busy || saving || saved} />
      <label>Key takeaways (one per line)<textarea disabled={!ready || busy || saving || saved} rows={4} value={Array.isArray(content.keyTakeaways) ? content.keyTakeaways.join('\n') : ''}
        onChange={e => field('keyTakeaways', e.target.value.split('\n').filter(Boolean))} /></label>
      {['categories', 'tags'].map(key => <label key={key}>{key === 'categories' ? 'Categories' : 'Tags'} (comma-separated)
        <input disabled={!ready || busy || saving || saved} value={Array.isArray(content[key]) ? content[key].join(', ') : ''} onChange={e => field(key, e.target.value.split(',').map(s => s.trim()).filter(Boolean))} />
      </label>)}
    </> : <label>{names[draft.destination]} copy<textarea disabled={!ready || busy || saving || saved} required rows={5} value={String(content.copy ?? '')} onChange={e => field('copy', e.target.value)} /></label>}
    <p className="kh-publishing__meta">{draft.approval === 'approved'
      ? 'Saving creates a new version and retains its existing scheduling authorization.'
      : 'Saving creates a new version. Blog edits also invalidate hook review.'}</p>
    <div className="kh-publishing__actions"><button type="submit" disabled={!ready || busy || saving || saved}>Save new version</button><button type="button" disabled={busy || saving || (!ready && !error)} onClick={() => { void finish(!saved); }}>{saved ? 'Finish editing' : 'Cancel edit'}</button></div>
  </form>;
}
function ReplyEditor({ post, busy, onDone }: { post: PublishingReplyPost; busy: boolean; onDone: () => void }): React.ReactElement {
  const [copy, setCopy] = useState(post.copy ?? '');
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dirty = useRef(false);
  const closed = useRef(false);
  const identity = useRef<{ editorId: string; registrationId: string } | null>(null);
  const key = `athena-bluesky-reply:${post.replyId}`;
  useEffect(() => {
    let active = true;
    let unlock = (): void => {};
    const start = (async (): Promise<void> => {
      const saved = sessionStorage.getItem(key);
      if (saved) {
        const recovery: unknown = JSON.parse(saved);
        if (!recovery || typeof recovery !== 'object' || !('version' in recovery) || !('copy' in recovery)
          || recovery.version !== post.version || typeof recovery.copy !== 'string') {
          throw new Error('Your saved local reply needs its original version. Your edits have been retained.');
        }
        dirty.current = true;
        if (active) setCopy(recovery.copy);
      }
      const identityKey = `${key}:editor`;
      let editorId = sessionStorage.getItem(identityKey) ?? crypto.randomUUID();
      if (navigator.locks) {
        const release = await new Promise<(() => void) | null>((resolve, reject) => {
          void navigator.locks.request(`athena-bluesky-reply-editor:${editorId}`, { ifAvailable: true }, async lock => {
            if (!lock) { resolve(null); return; }
            await new Promise<void>(done => resolve(done));
          }).catch(reject);
        });
        if (release) unlock = release;
        else editorId = crypto.randomUUID();
      } else editorId = crypto.randomUUID();
      sessionStorage.setItem(identityKey, editorId);
      const registrationId = crypto.randomUUID();
      await api.publishing(`/replies/${post.replyId}/editor-presence`, 'POST', { version: post.version, editorId, registrationId, open: true });
      identity.current = { editorId, registrationId };
      if (active) setReady(true);
    })().catch((failure: unknown) => {
      if (active) setError(`Editing could not start: ${describeApiError(failure)}`);
      unlock();
    });
    return () => {
      active = false;
      void start.then(async () => {
        const registered = identity.current;
        if (!closed.current && !dirty.current && registered) {
          try { await api.publishing(`/replies/${post.replyId}/editor-presence`, 'POST', { version: post.version, ...registered, open: false }); }
          catch (failure) { console.error('[Publishing] Could not close reply editor:', failure); }
        }
        unlock();
      });
    };
  }, [key, post.replyId, post.version]);
  function change(value: string): void {
    try {
      sessionStorage.setItem(key, JSON.stringify({ version: post.version, copy: value }));
      dirty.current = true;
      setCopy(value);
    } catch (failure) { setError(`The local reply could not be saved: ${describeApiError(failure)}`); }
  }
  async function finish(save: boolean): Promise<void> {
    setSaving(true); setError('');
    try {
      if (save) await api.publishing(`/replies/${post.replyId}`, 'PUT', { version: post.version, copy });
      const registered = identity.current;
      if (registered) await api.publishing(`/replies/${post.replyId}/editor-presence`, 'POST', { version: post.version, ...registered, open: false });
      closed.current = true;
      sessionStorage.removeItem(key);
      sessionStorage.removeItem(`${key}:editor`);
      dirty.current = false;
      onDone();
    } catch (failure) { setError(`Could not ${save ? 'save' : 'close'} the reply: ${describeApiError(failure)}`); }
    finally { setSaving(false); }
  }
  return <form className="kh-publishing__form" onSubmit={event => { event.preventDefault(); if (ready && !saving && !busy) void finish(true); }}>
    {error && <p role="alert" className="kh-publishing__error">{error}</p>}
    {!ready && !error && <p role="status">Preparing the editor…</p>}
    <label>Reply<textarea required rows={5} value={copy} disabled={!ready || busy || saving} onChange={event => change(event.target.value)} /></label>
    <div className="kh-publishing__actions">
      <button type="submit" disabled={!ready || busy || saving}>Save reply</button>
      <button type="button" disabled={busy || saving || (!ready && !error)} onClick={() => { void finish(false); }}>Cancel edit</button>
    </div>
  </form>;
}

function PublishingReplyPreview({ post, act, busy, refresh }: { post: PublishingReplyPost; act: Action; busy: boolean; refresh: () => void }): React.ReactElement {
  const [editing, setEditing] = useState(false);
  const [presenceError, setPresenceError] = useState('');
  const detail = useQuery({
    queryKey: ['publishing', 'reply', post.replyId],
    queryFn: () => api.publishing<{ delivery: PublishingDelivery | null }>(`/replies/${post.replyId}`),
    enabled: post.reply.status === 'approved', refetchInterval: 30000,
  });
  const parts = post.reply.sourceUri.split('/');
  const sourceUrl = parts.length >= 5 ? `https://bsky.app/profile/${encodeURIComponent(parts[2]!)}/post/${encodeURIComponent(parts[4]!)}` : undefined;
  async function releaseEditors(): Promise<void> {
    setPresenceError('');
    try {
      const editors = await api.publishing<Array<{ editorId: string; registrationId: string }>>(`/replies/${post.replyId}/editors`);
      if (!editors.length) { setPresenceError('No editor registrations need clearing.'); return; }
      if (!await confirmDialog('Confirm that every editor for this reply on every device is saved or its edits have been discarded.', {
        title: 'Clear disconnected editors', confirmLabel: 'Editors are finished',
      })) return;
      await act(`/replies/${post.replyId}/editors/release`, 'POST', { editors });
    } catch (failure) { setPresenceError(describeApiError(failure)); }
  }
  return <section className="kh-publishing__review">
    <h3>Reply to @{post.reply.sourceAuthorHandle}</h3>
    {presenceError && <p role="alert" className="kh-publishing__error">{presenceError}</p>}
    <h4>Original from @{post.reply.sourceAuthorHandle}</h4>
    <div className="kh-publishing__copy">{post.reply.sourceText}</div>
    {sourceUrl && <p><a href={sourceUrl} target="_blank" rel="noreferrer">View original on Bluesky</a></p>}
    {post.reply.kind === 'reply' && Array.isArray(post.reply.sourceContext) && post.reply.sourceContext.map((item, index) => {
      if (!item || typeof item !== 'object' || !('record' in item) || !item.record || typeof item.record !== 'object'
        || !('text' in item.record) || typeof item.record.text !== 'string') return null;
      return <div className="kh-publishing__copy" key={index}><strong>{'author' in item && typeof item.author === 'string' ? `@${item.author}` : 'Original post'}</strong><p>{item.record.text}</p></div>;
    })}
    <h4>Suggested reply</h4>
    {editing ? <ReplyEditor post={post} busy={busy} onDone={() => { setEditing(false); refresh(); }} /> : <>
      {post.copy ? <div className="kh-publishing__copy">{post.copy}</div> : <p role="status">{post.reason}</p>}
      {post.reply.status === 'draft' && <div className="kh-publishing__actions">
        <button type="button" disabled={busy} onClick={() => setEditing(true)}>Edit reply</button>
        <button type="button" disabled={busy} onClick={() => { void act(`/replies/${post.replyId}/decision`, 'POST', { version: post.version, action: 'approve' }); }}>Approve and send</button>
        <button type="button" disabled={busy} onClick={() => { void act(`/replies/${post.replyId}/decision`, 'POST', { version: post.version, action: 'reject' }); }}>Reject</button>
        <button type="button" disabled={busy} onClick={() => { void releaseEditors(); }}>Clear disconnected editors</button>
      </div>}
      {post.reply.status === 'approved' && <p className="kh-publishing__notice">{post.paused ? 'Approved; Bluesky posting is paused.' : post.reason}</p>}
      {detail.isError && <p role="alert" className="kh-publishing__error">{describeApiError(detail.error)}</p>}
      {detail.data?.delivery && ['sending', 'unconfirmed', 'failed'].includes(detail.data.delivery.status)
        && <Reconciliation delivery={detail.data.delivery} act={act} busy={busy} />}
    </>}
  </section>;
}
export function PublishingDraftPreview({ draft }: { draft: Pick<PublishingDraft, 'destination' | 'content'> }): React.ReactElement {
  if (!hasSavedDraftText(draft)) return <p className="kh-publishing__empty">No post text was saved for this record. It is not ready for approval and will not appear in your shortlist.</p>;
  return draft.destination === 'blog' ? <>
    <h4>{String(draft.content.title ?? 'Untitled blog draft')}</h4>
    {draft.content.summary && <p>{String(draft.content.summary)}</p>}
    <div className="kh-publishing__prose" dangerouslySetInnerHTML={{ __html: sanitizeHtml(String(draft.content.content ?? '')) }} />
    <details className="kh-publishing__evidence"><summary>Quick-take package</summary>
      <p className="kh-publishing__meta">Post type: {String(draft.content.postType ?? 'Not set')} · Slug: {String(draft.content.slug ?? 'Not set')}</p>
      <h4>Excerpt</h4><p>{String(draft.content.excerpt ?? '')}</p>
      <h4>Key takeaways</h4>{Array.isArray(draft.content.keyTakeaways) && draft.content.keyTakeaways.map((takeaway, index) => <p key={index}>{String(takeaway)}</p>)}
      <p>Categories: {Array.isArray(draft.content.categories) ? draft.content.categories.join(', ') : ''}</p>
      <p>Tags: {Array.isArray(draft.content.tags) ? draft.content.tags.join(', ') : ''}</p>
      {typeof draft.content.sourceUrl === 'string' && <p>Source: <a href={sourceLink(draft.content.sourceUrl)} target="_blank" rel="noreferrer">{draft.content.sourceUrl}</a></p>}
    </details>
  </> : <p className="kh-publishing__copy">{String(draft.content.copy ?? 'No copy has been saved yet.')}</p>;
}
function hasSavedDraftText(draft: Pick<PublishingDraft, 'destination' | 'content'>): boolean {
  return (draft.destination === 'blog' ? ['title', 'summary', 'content'] : ['copy'])
    .every(field => typeof draft.content[field] === 'string' && Boolean(draft.content[field].trim()));
}
function isReadyDraft(draft: PublishingDraft): boolean {
  return hasSavedDraftText(draft) && draft.review === 'pass' && !draft.held && draft.approval !== 'rejected'
    && draft.reviewedAt !== null;
}
export function plainReason(reason: string | null | undefined): string {
  if (!reason) return '';
  try {
    const parsed: unknown = JSON.parse(reason);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      const notes = ['error', 'accuracy', 'voice', 'style', 'validation'].flatMap(key => {
        const value = record[key];
        return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : typeof value === 'string' ? [value] : [];
      });
      return [...new Set(notes)].slice(0, 4).join(' ');
    }
  } catch { /* plain text reason */ }
  return reason;
}
export function publishingApprovalBlocker(draft: PublishingDraft): string | null {
  if (!hasSavedDraftText(draft)) return 'No post text was saved. This record is not ready for approval.';
  const why = plainReason(draft.reason);
  if (draft.held) return draft.review === 'pass'
    ? draft.reason || 'Publishing is on hold. Resolve the delivery issue before scheduling.'
    : `Athena could not finish preparing this draft.${why ? ` ${why}` : ''} Use Rewrite from source to have Athena draft it again.`;
  if (draft.review !== 'pass') return draft.review === 'pending'
    ? 'Editorial review is pending. Approval becomes available after accuracy and voice checks pass.'
    : `This draft did not pass its checks.${why ? ` ${why}` : ''} Use Rewrite from source to have Athena draft it again.`;
  return null;
}
export function TopicReview({ id, act, busy, feeds, readyOnly = false, unpublishedOnly = false, visibleDraftIds, initialDestination = null }: { id: string; act: Action; busy: boolean; feeds: PublishingFeed[]; readyOnly?: boolean; unpublishedOnly?: boolean; visibleDraftIds?: string[]; initialDestination?: PublishingDraft['destination'] | null }): React.ReactElement {
  const { setAthenaContext } = useAthenaContext();
  const [editing, setEditing] = useState<string | null>(null);
  const [destination, setDestination] = useState<PublishingDraft['destination'] | null>(initialDestination);
  const [reason, setReason] = useState('');
  const [presenceError, setPresenceError] = useState('');
  const detail = useQuery({ queryKey: ['publishing', 'topic', id], queryFn: () => api.publishing<PublishingDetail>(`/topics/${id}`), refetchInterval: editing ? false : 30000 });
  const d = detail.data;
  const destinationOrder = { blog: 0, linkedin: 1, bluesky: 2 };
  const visibleDrafts = (d?.drafts ?? []).filter(draft => draft.approval !== 'rejected' && (!readyOnly || isReadyDraft(draft))
    && (!unpublishedOnly || visibleDraftIds?.includes(draft.id))
    && (!unpublishedOnly || draft.approval === 'approved' || !d?.deliveries.some(delivery => delivery.destination === draft.destination && delivery.status === 'sent'))
    && (!unpublishedOnly || !d?.deliveries.some(delivery => delivery.draftId === draft.id && delivery.version === draft.version && delivery.status === 'sent')))
    .sort((a, b) => destinationOrder[a.destination] - destinationOrder[b.destination]);
  const current = visibleDrafts.find(draft => draft.destination === destination)
    ?? visibleDrafts.find(draft => draft.approval !== 'approved') ?? visibleDrafts[0];
  const currentId = current?.id;
  const currentDestination = current?.destination;
  const scheduledPackage = d?.schedule?.some(post => post.scheduledAt !== null) === true;
  const canRecover = Boolean(d && !scheduledPackage && d.deliveries.length === 0
    && d.drafts.length > 0 && !d.drafts.some(item => item.approval === 'rejected'));
  const canPrepare = canRecover && Boolean(d?.drafts.some(item => item.approval === 'pending' && item.review !== 'pass'));
  useEffect(() => {
    setAthenaContext({ type: 'publishing topic', title: d?.topic.title ?? 'Publishing draft', id,
      ...(currentId ? { selectedId: currentId } : {}),
      detail: detail.isError ? 'The selected publishing draft could not be retrieved. Do not claim to have read it.'
        : `Saved publishing content, evidence, revisions, approval and delivery state:\n${JSON.stringify(d ?? null)}\nSelected destination: ${currentDestination ?? 'none'}.\n${editing ? 'A user editor is open. Saved content may differ from unsaved work. Do not mutate this draft through Athena until the editor is saved or closed.' : 'Use existing publishing tools with version checks and explicit approval boundaries; selecting this item is not approval. On explicit request, delete the selected unapproved draft with delete_draft after reading the topic and its current versions.'}` });
  }, [id, d, currentId, currentDestination, editing, detail.isError, setAthenaContext]);
  if (detail.isError) return <p role="alert" className="kh-publishing__error">{describeApiError(detail.error)}</p>;
  if (!d) return <p role="status">Loading evidence and drafts…</p>;
  function decide(draft: PublishingDraft, action: string): void { void act(`/drafts/${draft.id}/decision`, 'POST', { version: draft.version, action, reason }); }
  async function releaseEditors(draftId: string): Promise<void> {
    setPresenceError('');
    try {
      const editors = await api.publishing<Array<{ editorId: string; registrationId: string }>>(`/drafts/${draftId}/editors`);
      if (!editors.length) { setPresenceError('No editor registrations need clearing.'); return; }
      if (!await confirmDialog('Confirm that every editor for this draft on every device is saved or its edits have been discarded. Publishing may resume after this.', {
        title: 'Clear disconnected editors', confirmLabel: 'Editors are finished',
      })) return;
      await act(`/drafts/${draftId}/editors/release`, 'POST', { editors });
    } catch (failure) { setPresenceError(describeApiError(failure)); }
  }
  return <div className="kh-publishing__review">
    <h3 className="kh-publishing__review-title">{d.topic.title}</h3>
    {presenceError && <p role="alert" className="kh-publishing__error">{presenceError}</p>}
    {d.editors?.some(editor => editor.count > 0) && <p className="kh-publishing__notice" role="status">Delivery is waiting for open or disconnected editors in this package to finish.</p>}
    {d.topic.error && <div className="kh-publishing__notice kh-publishing__stopped" role="status">
      <p><strong>Preparation stopped.</strong> {d.topic.error}</p>
      {d.topic.state === 'held' && d.drafts.some(item => item.approval === 'rejected') && d.deliveries.length === 0
        && <p className="kh-publishing__meta">A destination in this package was removed, so Athena cannot finish it. You can delete the remaining unapproved drafts or reject the topic under Sources and topic controls.</p>}
      {d.topic.state === 'held' && canRecover && <>
        <p className="kh-publishing__meta">Retry finishes only the unfinished copies. Passed reviews and approved copy are retained.</p>
        <div className="kh-publishing__actions"><button type="button" className="kh-publishing__primary" disabled={busy}
          onClick={() => { void act(`/topics/${id}/decision`, 'POST', { action: 'retry' }); }}>Retry preparation</button></div></>}
    </div>}
    {visibleDrafts.length === 0 && <p className="kh-publishing__empty">Athena has not completed this draft’s preparation. Only finished, reviewed posts are offered for scheduling.</p>}
    {visibleDrafts.length > 0 && <nav className="kh-publishing__destinations" aria-label="Draft destination">
      {visibleDrafts.map(draft => <button type="button" key={draft.destination} aria-pressed={current?.id === draft.id}
        disabled={Boolean(editing)} onClick={() => setDestination(draft.destination)}>{names[draft.destination]}</button>)}
    </nav>}
    {current && [current].map(draft => {
      const sent = d.deliveries.find(delivery => delivery.draftId === draft.id && delivery.version === draft.version && ['sent', 'sending', 'unconfirmed'].includes(delivery.status));
      const packageDraft = draft.variant === 'blog' && draft.destination !== 'bluesky';
      const blog = d.drafts.find(candidate => candidate.destination === 'blog');
      const linkedin = d.drafts.find(candidate => candidate.destination === 'linkedin');
      const pair = [blog, linkedin];
      const packageBlocker = d.topic.state !== 'ready' ? 'This package is on hold or still being prepared. Use the preparation controls to finish its unfinished copies; passed reviews and approved copy are retained.'
        : !blog || !linkedin ? 'The blog and LinkedIn copy must both be prepared before scheduling.'
        : pair.map(candidate => candidate && publishingApprovalBlocker(candidate)
          ? `${names[candidate.destination]}: ${publishingApprovalBlocker(candidate)}` : null).find(Boolean)
          ?? (linkedin.reviewedBlogVersion !== blog.version ? 'The LinkedIn hook has not been checked against this blog version.' : null);
      const assigned = d.schedule?.find(post => post.draftId === draft.id && post.version === draft.version && post.scheduledAt !== null);
      const approved = packageDraft ? pair.every(candidate => candidate?.approval === 'approved') : draft.approval === 'approved';
      const blocker = approved && !draft.held
        ? assigned ? null : d.schedule?.find(post => post.draftId === draft.id)?.reason ?? 'Scheduling needs attention.'
        : packageDraft ? packageBlocker : publishingApprovalBlocker(draft);
      const canApprove = blocker === null && !sent;
      const canRewrite = canPrepare && d.drafts.some(item => item.held || item.review === 'hold' || item.review === 'revise' || d.topic.state === 'held');
      const feedId = draft.destination === 'bluesky' ? 'bluesky' : 'blog-linkedin';
      const feed = feeds.find(f => f.id === feedId);
      return <section className="kh-publishing__draft" key={draft.id}>
        <div className="kh-publishing__draft-heading"><h3>{names[draft.destination]} <span>v{draft.version}</span></h3>
          <span className="kh-publishing__meta">{sent?.status ?? (draft.held ? 'Needs attention' : assigned ? 'Scheduled' : approved ? 'Needs attention' : blocker ? 'Needs review' : 'Ready for scheduling')}</span></div>
        <p className="kh-publishing__meta">Account: {String(draft.content.accountName ?? draft.content.account ?? 'Not connected')}</p>
        {editing === draft.id ? <DraftEditor key={`${draft.id}:${draft.version}`} draft={draft} busy={busy} onDone={() => setEditing(null)} /> : <>
          <div className="kh-publishing__actions kh-publishing__draft-actions">
            {!blocker && <button type="button" className="kh-publishing__primary" disabled={busy || !canApprove || approved} onClick={() => {
              if (packageDraft && blog && linkedin) void act(`/topics/${id}/approve`, 'POST', { versions: { blog: blog.version, linkedin: linkedin.version } });
              else decide(draft, 'approve');
            }}>
              {approved ? assigned ? 'Scheduled' : 'Needs attention' : packageDraft ? 'Send package for scheduling' : 'Send for scheduling'}</button>}
            {canRewrite && <button type="button" className="kh-publishing__primary" disabled={busy}
              onClick={() => { void act(`/topics/${id}/decision`, 'POST', { action: 'regenerate' }); }}>Rewrite from source</button>}
            {hasSavedDraftText(draft) && <button type="button" disabled={busy || Boolean(sent)} onClick={() => setEditing(draft.id)}>Edit draft</button>}
            {draft.approval === 'pending' && <button type="button" className="kh-publishing__danger"
              disabled={busy}
              onClick={() => { void (async () => {
                if (!await confirmDialog(packageDraft
                  ? 'Delete the unapproved Blog and LinkedIn drafts? The source and any approved or scheduled posts are kept.'
                  : 'Delete this draft? The source and any approved or scheduled posts are kept.',
                { title: 'Delete draft', confirmLabel: 'Delete draft' })) return;
                await act(`/drafts/${draft.id}/discard`, 'POST', { versions: Object.fromEntries(d.drafts.map(item => [item.id, item.version])) });
              })(); }}>Delete draft</button>}
            <details className="kh-publishing__more"><summary>More actions</summary><div className="kh-publishing__actions">
              <button type="button" disabled={busy || Boolean(sent)} onClick={() => { void act(`/drafts/${draft.id}/review`, 'POST', { version: draft.version }); }}>Request fresh review</button>
              {!draft.held && <button type="button" disabled={busy || Boolean(sent)} onClick={() => decide(draft, 'hold')}>Hold draft</button>}
              {draft.held && <button type="button" disabled={busy || Boolean(sent)} onClick={() => decide(draft, 'resume')}>Resume draft</button>}
              <button type="button" disabled={busy || Boolean(sent)} onClick={() => { void act(`/drafts/${draft.id}/account`, 'POST', { version: draft.version }); }}>Rebind account</button>
              <button type="button" disabled={busy || Boolean(editing)} onClick={() => { void releaseEditors(draft.id); }}>Clear disconnected editors</button>
              <button type="button" className="kh-publishing__danger" disabled={busy || Boolean(sent)} onClick={() => decide(draft, 'reject')}>Reject this destination</button>
            </div></details>
          </div>
          {!sent && <p className="kh-publishing__notice">{blocker ?? (assigned ? `Scheduled for ${when(assigned.scheduledAt)}.`
            : approved ? d.schedule?.find(post => post.draftId === draft.id)?.reason || 'Scheduling needs attention. See Scheduling for details.'
            : packageDraft ? 'Read the Blog and LinkedIn tabs, then send the package for scheduling once. This approves both saved versions together.'
              : 'Editorial checks passed. Read the draft, then send this exact version for scheduling.')}
            {feed?.enabled === false ? ` ${names[feedId]} automation is off; planned times are paused, not promised delivery times.`
              : feed?.enabled ? ' See Scheduling for the assigned time and any delivery blockers.' : ' Feed settings are unavailable; scheduling cannot be confirmed.'}</p>}
          <div className="kh-publishing__post"><PublishingDraftPreview draft={draft} /></div>
          {draft.destination !== 'blog' && <p className="kh-publishing__meta">{draft.destination === 'bluesky' && draft.variant === 'blog'
            ? 'The verified blog URL is used if published; otherwise the original source link is used.'
            : draft.variant === 'blog' ? 'The verified public blog URL is appended at delivery.' : `Source link: ${d.sources[0]?.url ?? 'Unavailable'}`}</p>}
          {draft.reason && <details className="kh-publishing__evidence"><summary>Publishing status and findings</summary><pre>{draft.reason}</pre></details>}
        </>}
        <details className="kh-publishing__evidence"><summary>Version history, accuracy and voice findings</summary>
          {d.versions.filter(v => v.draft_id === draft.id).map(v => <section key={v.version}>
            <h4>Version {v.version} · {v.approved_by ? `Approved by ${v.approved_by} at ${when(v.approved_at)}` : 'No approval recorded'}</h4>
            <pre>{JSON.stringify(v.reviews, null, 2)}</pre><details><summary>Exact version content</summary><pre>{JSON.stringify(v.content, null, 2)}</pre></details>
          </section>)}
        </details>
      </section>;
    })}
    <details className="kh-publishing__evidence"><summary>Sources and topic controls</summary>
      <p>{d.topic.rationale || 'Editorial assessment is pending.'}</p>
      {d.topic.error && <pre>{d.topic.error}</pre>}
      {d.sources.map(source => <section key={source.itemId}>
        <a href={sourceLink(source.url)} target="_blank" rel="noreferrer">{source.title}</a><p className="kh-publishing__meta">Read: {when(source.readAt)}</p>
        <pre>{source.body || 'Source not yet read. No publication is permitted without evidence.'}</pre>
      </section>)}
      <label>Editorial feedback or hold reason<textarea rows={2} maxLength={4000} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <div className="kh-publishing__actions">
        <button type="button" disabled={busy} onClick={() => { void act(`/topics/${id}/decision`, 'POST', { action: 'hold', reason }); }}>Hold topic</button>
        <button type="button" className="kh-publishing__danger" disabled={busy} onClick={() => { void act(`/topics/${id}/decision`, 'POST', { action: 'reject', reason }); }}>Reject topic</button>
        {d.drafts.length === 0 && ['held', 'rejected'].includes(d.topic.state) && <button type="button" disabled={busy}
          onClick={() => { void act(`/topics/${id}/decision`, 'POST', { action: 'reassess' }); }}>Reassess</button>}
      </div>
    </details>
  </div>;
}
function Reconciliation({ delivery, act, busy }: { delivery: PublishingDelivery; act: Action; busy: boolean }): React.ReactElement {
  const [url, setUrl] = useState('');
  const [publishedAt, setPublishedAt] = useState('');
  const [reason, setReason] = useState('');
  return <details className="kh-publishing__evidence"><summary>Reconcile or retry this delivery</summary>
    <form className="kh-publishing__form" onSubmit={e => { e.preventDefault(); void act(`/deliveries/${delivery.id}/reconcile`, 'POST', { delivered: true, url, publishedAt: new Date(publishedAt).toISOString(), reason }); }}>
      <p>Check the destination first. An unresolved request is never retried automatically.</p>
      <label>Public post URL<input required type="url" value={url} onChange={e => setUrl(e.target.value)} /></label>
      <label>Actual publication time (your local time)<input required type="datetime-local" value={publishedAt} onChange={e => setPublishedAt(e.target.value)} /></label>
      <label>Reconciliation note<input value={reason} onChange={e => setReason(e.target.value)} /></label>
      <div className="kh-publishing__actions"><button type="submit" disabled={busy}>Confirm delivered</button>
        <button type="button" disabled={busy} onClick={() => { void act(`/deliveries/${delivery.id}/reconcile`, 'POST', { delivered: false, reason }); }}>Confirm not delivered; allow retry</button></div>
    </form>
  </details>;
}
export function PublishingDraftList({ topics, selected, onSelect }: {
  topics: PublishingTopic[]; selected: string | undefined; onSelect: (id: string) => void;
}): React.ReactElement {
  const prepared = topics.filter(topic => topic.drafts.length > 0);
  function row(topic: PublishingTopic): React.ReactElement {
    const blog = topic.drafts.find(draft => draft.destination === 'blog');
    const preview = blog?.content.summary ?? topic.drafts[0]?.content.copy;
    return <button className="kh-publishing__draft-row" type="button" key={topic.id} aria-pressed={selected === topic.id}
      onClick={() => onSelect(topic.id)}>
      <strong>{String(blog?.content.title ?? topic.title)}</strong>
      {typeof preview === 'string' && <span className="kh-publishing__snippet">{preview}</span>}
      <span className="kh-publishing__meta">{topic.drafts.length
        ? `${topic.drafts.map(draft => names[draft.destination]).join(' · ')}${topic.state === 'held' || topic.drafts.some(draft => draft.held) ? ' · Needs attention' : ''}`
        : 'No draft yet'}</span>
    </button>;
  }
  return <aside className="kh-publishing__draft-list" aria-label="Draft posts">
    <h3>Draft posts <span>{prepared.length}</span></h3>
    {prepared.map(row)}
    {!prepared.length && <p className="kh-publishing__empty">No finished drafts ready for approval. Athena prepares and reviews the shortlist before it appears here.</p>}
  </aside>;
}
function scheduleStatus(post: PublishingScheduleEntry): string {
  if (post.status && post.status !== 'Scheduled') return post.status;
  if ('noteId' in post) {
    if (post.deliveryStatus === 'sending') return 'Sending';
    if (post.deliveryStatus === 'unconfirmed') return 'Awaiting confirmation';
    if (post.campaignPaused) return 'Paused · campaign';
    if (post.deliveryStatus === 'failed') return 'Needs attention';
  }
  return !post.scheduledAt ? 'Cannot schedule' : post.paused ? 'Paused · automation off'
    : new Date(post.scheduledAt) <= new Date() ? 'Due · awaiting delivery' : 'Scheduled';
}
export function ScheduledPodcastPreview({ post, onOpen, act, busy }: { post: ScheduledPodcastPost; onOpen: () => void; act?: Action; busy?: boolean }): React.ReactElement {
  return <section className="kh-publishing__review">
    <h3 className="kh-publishing__review-title">{post.title}</h3>
    <p className="kh-publishing__meta">Podcast campaign · {names[post.destination]} · {scheduleStatus(post)}</p>
    <h4>{post.label}</h4>
    {post.asset && <CampaignArtwork post={{ id: post.draftId.split(':').at(-1)!, destination: post.destination, asset: post.asset }} noteId={post.noteId} />}
    {post.blog ? <PublishingDraftPreview draft={{ destination: 'blog', content: { ...post.blog } }} />
      : <div className="kh-publishing__copy">{post.copy}</div>}
    <p className="kh-publishing__notice">{post.reason}</p>
    {post.approved === false && act && <div className="kh-publishing__actions">
      <button type="button" className="kh-publishing__danger" disabled={busy} onClick={() => { void (async () => {
        if (!await confirmDialog('Delete this post? The source and other campaign posts will be kept.', {
          title: 'Delete draft', confirmLabel: 'Delete draft',
        })) return;
        const postId = post.draftId.split(':').at(-1) ?? '';
        await act(`/podcasts/${encodeURIComponent(post.noteId)}/posts/${encodeURIComponent(postId)}/delete`, 'POST', { revision: post.version });
      })(); }}>Delete draft</button>
    </div>}
    <Link className="kh-publishing__campaign-link" to={`/think?noteId=${encodeURIComponent(post.noteId)}&panel=campaign`} onClick={onOpen}>
      Open campaign to review or pause/resume
    </Link>
  </section>;
}
export function PublishingSources({ post }: { post: PublishingScheduleEntry }): React.ReactElement {
  return <section className="kh-publishing__sources" aria-label="Publishing source">
    <h4>Source · {post.origin ?? ('noteId' in post ? 'Podcast campaign' : 'Discover')}</h4>
    {post.sources?.length ? <ul>{post.sources.map((source, index) => <li key={`${source.id}:${index}`}>
      {source.url && sourceLink(source.url) ? <a href={sourceLink(source.url)} target="_blank" rel="noreferrer">{source.title}</a>
        : 'noteId' in post ? <Link to={`/think?noteId=${encodeURIComponent(source.id)}&panel=campaign`}>{source.title}</Link> : source.title}
    </li>)}</ul> : <p className="kh-publishing__meta">No saved source references are available for this item.</p>}
  </section>;
}
function PublishingJobPreview({ post, onOpen }: { post: Extract<PublishingScheduleEntry, { jobId: string }>; onOpen: () => void }): React.ReactElement {
  return <section className="kh-publishing__review">
    <h3>{post.title}</h3>
    <p className="kh-publishing__meta">{names[post.destination]} · {scheduleStatus(post)}</p>
    {post.blog ? <PublishingDraftPreview draft={{ destination: 'blog', content: post.blog }} />
      : post.copy ? <div className="kh-publishing__copy">{post.copy}</div>
        : <p role="status">This output has not been prepared yet. No generated copy is available.</p>}
    <p className="kh-publishing__notice">{post.reason}</p>
    <Link to={`/jobs?jobId=${encodeURIComponent(post.jobId)}&runId=${encodeURIComponent(post.runId)}`} onClick={onOpen}>Open job to review publishing status and approvals</Link>
  </section>;
}
export function PublishingSchedule({ posts, selected, onSelect }: { posts: PublishingScheduleEntry[]; selected: string | undefined; onSelect: (id: string) => void }): React.ReactElement {
  const groups = new Map<string, PublishingScheduleEntry[]>();
  for (const post of posts) {
    const day = post.scheduledAt ? `${new Date(post.scheduledAt).toLocaleDateString('en-GB', {
      timeZone: post.timezone, weekday: 'long', day: 'numeric', month: 'short', year: 'numeric',
    })} · ${post.timezone}` : 'Needs attention';
    groups.set(day, [...(groups.get(day) ?? []), post]);
  }
  return <aside className="kh-publishing__agenda" aria-label="Prepared publishing posts">
    {[...groups].map(([day, entries]) => <section className="kh-publishing__schedule-day" key={day}>
      <h3>{day}</h3>
      {entries.map(post => <button type="button" className="kh-publishing__schedule-row" key={post.draftId}
        aria-pressed={selected === post.draftId} onClick={() => onSelect(post.draftId)}>
        <span className="kh-publishing__schedule-time">{post.scheduledAt ? <time dateTime={post.scheduledAt}>{new Date(post.scheduledAt).toLocaleString('en-GB', {
          timeZone: post.timezone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
        })} · {post.timezone}</time> : 'Unscheduled'}
          <span>{'noteId' in post ? 'Podcast · ' : ''}{names[post.destination]} · v{post.version}</span></span>
        <strong>{post.title}</strong>
        {post.origin && <span className="kh-publishing__meta">Source: {post.origin}</span>}
        {'noteId' in post && <span className="kh-publishing__meta">{post.label}</span>}
        <span className={`kh-publishing__schedule-status${post.paused || !post.scheduledAt || ('noteId' in post && post.deliveryStatus) ? ' kh-publishing__schedule-status--waiting' : ''}`}>
          {scheduleStatus(post)}</span>
        <span className={post.scheduledAt ? 'kh-publishing__meta' : 'kh-publishing__schedule-reason'}>{post.reason}</span>
        {post.paused && !post.scheduledAt && <span className="kh-publishing__meta">Automation is also off.</span>}
      </button>)}
    </section>)}
  </aside>;
}
export function publishingContentForView(posts: PublishingScheduleEntry[], view: 'drafts' | 'schedule'): PublishingScheduleEntry[] {
  return posts.filter(post => post.status !== 'Rejected' && post.status !== 'Published'
    && (view === 'schedule' ? post.approved === true : post.approved === false));
}
export function PublishingContentDraftList({ posts, selected, onSelect }: {
  posts: PublishingScheduleEntry[]; selected: string | undefined; onSelect: (id: string) => void;
}): React.ReactElement {
  const groups = new Map<string, PublishingScheduleEntry[]>();
  for (const post of posts) {
    const key = 'topicId' in post ? post.topicId : post.draftId;
    groups.set(key, [...(groups.get(key) ?? []), post]);
  }
  return <aside className="kh-publishing__draft-list" aria-label="Draft posts">
    {[...groups.values()].map(entries => {
      const post = entries.find(entry => entry.destination === 'blog') ?? entries[0]!;
      return <button className="kh-publishing__draft-row" type="button" key={post.draftId}
        aria-pressed={entries.some(entry => entry.draftId === selected)} onClick={() => onSelect(post.draftId)}>
        <strong>{post.title}</strong>
        <span className="kh-publishing__meta">{[...new Set(entries.map(entry => names[entry.destination]))].join(' / ')} · {post.status}</span>
        <span className="kh-publishing__meta">Source: {post.origin}</span>
        {'noteId' in post && <span className="kh-publishing__meta">{post.label}</span>}
      </button>;
    })}
  </aside>;
}
export function PublishingPickList({ picks, selected, onSelect }: {
  picks: PublishingPicks['picks']; selected: string | undefined; onSelect: (id: string) => void;
}): React.ReactElement {
  return <ol className="kh-publishing__draft-list kh-publishing__picks" aria-label="Today's picks">
    {picks.map((pick, i) => <li key={pick.draftId}>
      <button className="kh-publishing__draft-row kh-publishing__pick" type="button" aria-pressed={pick.draftId === selected} onClick={() => onSelect(pick.draftId)}>
        <span className="kh-publishing__pick-rank" aria-hidden="true">{i + 1}</span>
        <span className="kh-publishing__pick-body">
          <strong>{pick.title}</strong>
          <span className="kh-publishing__pick-reason">{pick.reason}</span>
          <span className="kh-publishing__meta">{pick.destinations.map(d => names[d as keyof typeof names] ?? d).join(' / ')}</span>
        </span>
      </button>
    </li>)}
  </ol>;
}
const pickTime = (value: string): string => new Date(value).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const pickDay = (value: string): string => new Date(value).toDateString() === new Date().toDateString() ? 'today' : new Date(value).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
export function DiscoverPublishing({ onClose, initialSettingsOpen = false }: { onClose: () => void; initialSettingsOpen?: boolean }): React.ReactElement {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'picks' | 'review' | 'upcoming' | 'history' | 'audit'>('review');
  const [selected, setSelected] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const feeds = useQuery({ queryKey: ['publishing', 'feeds'], queryFn: () => api.publishing<PublishingFeed[]>('/feeds') });
  const content = useQuery({ queryKey: ['publishing', 'content'], queryFn: () => api.publishing<PublishingScheduleEntry[]>('/content'), enabled: tab === 'picks' || tab === 'review' || tab === 'upcoming', refetchInterval: 30000 });
  const picks = useQuery({ queryKey: ['publishing', 'picks'], queryFn: () => api.publishing<PublishingPicks | null>('/picks'), enabled: tab === 'picks', refetchInterval: 30000 });
  const refresh = useQuery({
    queryKey: ['publishing', 'draft-refresh'], queryFn: () => api.publishing<{ running: boolean; message: string; updatedAt: string | null }>('/drafts/refresh'),
    enabled: tab === 'review', refetchInterval: query => query.state.data?.running ? 3000 : false,
  });
  const lastRefresh = useRef<string | null>(null);
  useEffect(() => {
    if (refresh.data?.running || !refresh.data?.updatedAt || refresh.data.updatedAt === lastRefresh.current) return;
    lastRefresh.current = refresh.data.updatedAt;
    void qc.invalidateQueries({ queryKey: ['publishing', 'topics'] });
    void qc.invalidateQueries({ queryKey: ['publishing', 'content'] });
  }, [qc, refresh.data]);
  const history = useQuery({ queryKey: ['publishing', 'history', offset], queryFn: () => api.publishing<PublishingDelivery[]>(`/history?offset=${offset}`), enabled: tab === 'history', refetchInterval: 30000 });
  const audit = useQuery({ queryKey: ['publishing', 'audit', offset], queryFn: () => api.publishing<PublishingEvent[]>(`/audit?offset=${offset}`), enabled: tab === 'audit' });
  const active = tab === 'history' ? history : tab === 'audit' ? audit : content;
  const shown = tab === 'picks' ? picks : active;
  const act: Action = async (path, method, body) => {
    setBusy(true); setError(''); setMessage('');
    if (path.endsWith('/discard') || path.startsWith('/podcasts/') && path.endsWith('/delete')) setProgress('Deleting draft...');
    else if (path.startsWith('/replies/') && path.endsWith('/decision') && typeof body === 'object' && body !== null && 'action' in body && body.action === 'approve') setProgress('Sending reply...');
    else if (path.endsWith('/approve') || path.endsWith('/decision') && typeof body === 'object' && body !== null && 'action' in body && body.action === 'approve') setProgress('Sending for scheduling...');
    try {
      const result = await api.publishing<unknown>(path, method, body);
      await qc.invalidateQueries({ queryKey: ['publishing'] });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['discover'] }),
        qc.invalidateQueries({ queryKey: ['today', 'discover-picks'] }),
      ]);
      if (path.startsWith('/podcasts/') && path.endsWith('/delete')) await qc.invalidateQueries({ queryKey: ['podcast-campaign'] });
      const held = path === '/drafts/hold-cold' && typeof result === 'object' && result !== null && 'held' in result ? Number(result.held) : 0;
      setMessage(path.startsWith('/replies/') && path.endsWith('/decision') && typeof result === 'object' && result !== null && 'status' in result
        ? result.status === 'sent' ? 'Reply sent.' : result.status === 'paused' ? 'Reply approved; it will send when Bluesky posting resumes.' : 'Reply rejected.'
        : path === '/picks/refresh' ? 'Athena chose again from the drafts awaiting approval. Nothing was approved.'
        : path === '/drafts/hold-cold' ? `${held} older ${held === 1 ? 'draft' : 'drafts'} held. Saved content is retained outside Drafts.`
        : path === '/drafts/refresh' ? 'Draft refresh started. New candidates are being prepared and reviewed; approved and scheduled posts are unchanged.'
        : path.endsWith('/reject-draft') ? 'Draft rejected. All destination copies were removed from Drafts; the source article is unchanged.'
        : path.endsWith('/discard') ? 'Draft deleted. The source article and all approved/scheduled posts are unchanged.'
        : path.startsWith('/podcasts/') && path.endsWith('/delete') ? 'Draft deleted. The source and other campaign posts are unchanged.'
        : path.endsWith('/review') ? 'Review queued. Your saved copy is unchanged; approval will be needed after review.'
        : path.endsWith('/approve') ? 'Package sent for scheduling. Blog and LinkedIn approved together; the blog publishes first.'
        : path.endsWith('/decision') && typeof body === 'object' && body !== null && 'action' in body && body.action === 'approve'
          ? 'Sent for scheduling. See Scheduling for its time or any delivery issue. Automation remains unchanged.'
        : path === '/schedule/refresh' ? 'Unassigned posts checked for scheduling. Existing assigned times and posting switches are unchanged.'
        : path.endsWith('/decision') ? 'Decision saved.'
          : 'Saved. Changes apply to the next unclaimed publishing opportunity.'); return true;
    } catch (err) {
      if (path.startsWith('/replies/')) await qc.invalidateQueries({ queryKey: ['publishing'] });
      setError(describeApiError(err)); return false;
    }
    finally { setBusy(false); setProgress(null); }
  };
  const drafts = publishingContentForView(content.isError ? [] : content.data ?? [], 'drafts');
  const schedule = publishingContentForView(content.isError ? [] : content.data ?? [], 'schedule');
  const scheduled = schedule.find(post => post.draftId === selected) ?? schedule[0];
  const draft = drafts.find(post => post.draftId === selected) ?? drafts[0];
  const pickList = picks.data?.picks ?? [];
  const pickEntry = drafts.find(post => post.draftId === selected && pickList.some(p => p.draftId === post.draftId))
    ?? drafts.find(post => post.draftId === pickList[0]?.draftId);
  const pick = pickList.find(p => p.draftId === pickEntry?.draftId);
  const holdCold = async (): Promise<void> => {
    const count = picks.data?.cold ?? 0;
    if (!await confirmDialog(`Hold ${count} older Discover ${count === 1 ? 'draft' : 'drafts'}? Saved content is retained outside Drafts.`, { title: 'Hold cold drafts?', confirmLabel: 'Hold drafts' })) return;
    await act('/drafts/hold-cold', 'POST', {});
  };
  const historyEntry = history.data?.find(entry => entry.id === selected) ?? history.data?.[0];
  const auditEntry = audit.data?.find(entry => entry.id === selected) ?? audit.data?.[0];
  return <AppDialog title="Publishing" wide settings onClose={onClose}
    actions={<button className="kh-dialog__button" type="button" onClick={onClose}>Close</button>}>
    <BlockingProgress message={progress} />
    <div className="kh-publishing" aria-busy={busy}>
      <p className="kh-publishing__meta">Discover, podcast and job drafts appear for up to seven days; replies remain until decided. Discover Blog / LinkedIn packages count as one entry. Scheduling contains approved, unpublished posts.</p>
      <details className="kh-publishing__settings" open={initialSettingsOpen || undefined}>
      <summary>Automation and schedule{feeds.data ? ` · Bluesky ${feeds.data.find(feed => feed.id === 'bluesky')?.enabled ? 'on' : 'off'} · Blog / LinkedIn ${feeds.data.find(feed => feed.id === 'blog-linkedin')?.enabled ? 'on' : 'off'}` : ''}</summary>
      <div className="kh-publishing__feeds" aria-label="Posting automation">
        {feeds.isLoading && <p role="status">Loading feed settings…</p>}
        {feeds.isError && <p role="alert" className="kh-publishing__error">{describeApiError(feeds.error)}</p>}
        {feeds.data && <PublishingFeedControls feeds={feeds.data} act={act} busy={busy} />}
      </div>
      <p className="kh-publishing__meta">Off pauses new publication, not preparation or review. It cannot retract a request already in flight. Limits cover Athena posts, not posts made directly on the platforms.</p>
      </details>
      {(error || message) && <p role={error ? 'alert' : 'status'} className={error ? 'kh-publishing__error' : 'kh-publishing__notice'}>{error || message}</p>}
      <nav className="kh-publishing__tabs" aria-label="Publishing views">{(['picks', 'review', 'upcoming', 'history', 'audit'] as const).map(value =>
        <button type="button" key={value} aria-pressed={tab === value} onClick={() => { setTab(value); setOffset(0); setSelected(null); }}>{value === 'picks' ? 'Today\u2019s picks' : value === 'review' ? 'Drafts' : value === 'upcoming' ? 'Scheduling' : value === 'history' ? 'History' : 'Audit'}</button>)}</nav>
      {tab === 'review' && <div className="kh-publishing__schedule-toolbar" aria-label="Draft refresh">
        <div className="kh-publishing__refresh-status">
          <p className="kh-publishing__meta" role="status">{refresh.isLoading ? 'Checking draft preparation…' : refresh.data?.message}</p>
          {refresh.isError && <p className="kh-publishing__error" role="alert">{describeApiError(refresh.error)}</p>}
        </div>
        <button type="button" disabled={busy || refresh.isLoading || refresh.data?.running === true}
          onClick={() => { void act('/drafts/refresh', 'POST', {}); }}>{refresh.data?.running ? 'Refreshing drafts…' : 'Refresh drafts'}</button>
      </div>}
      {tab === 'picks' && <div className="kh-publishing__schedule-toolbar" aria-label="Today's picks">
        <p className="kh-publishing__meta" role="status">{picks.isFetching && !picks.data ? 'Loading picks…'
          : picks.data?.generatedAt ? `Athena chose these ${pickDay(picks.data.generatedAt)} at ${pickTime(picks.data.generatedAt)} from ${picks.data.considered} ${picks.data.considered === 1 ? 'draft' : 'drafts'} awaiting approval. Picking never approves anything.`
            : 'Each morning at 08:30 Athena picks the three drafts most worth approving.'}</p>
        <button type="button" disabled={busy || picks.isLoading} onClick={() => { void act('/picks/refresh', 'POST', {}); }}>{busy ? 'Choosing…' : 'Re-pick'}</button>
      </div>}
      {tab === 'picks' && (picks.data?.cold ?? 0) > 0 && <section className="kh-publishing__blocker kh-publishing__cold" aria-label="Cold drafts">
        <p>{picks.data!.cold} Discover {picks.data!.cold === 1 ? 'draft has' : 'drafts have'} waited more than {picks.data!.coldDays} days for approval.</p>
        <button type="button" disabled={busy} onClick={() => { void holdCold(); }}>Hold them</button>
      </section>}
      {tab === 'upcoming' && <div className="kh-publishing__schedule-toolbar">
        <p className="kh-publishing__meta">Assigned times and approved replies awaiting delivery. Discover preparation checks finish before a slot is assigned; refresh does not recheck or move scheduled posts. Explicit pauses and delivery outcomes remain visible. Campaign and job controls remain in their existing editors.</p>
        <button type="button" disabled={busy || content.isFetching} onClick={() => { void act('/schedule/refresh', 'POST', {}); }}>Refresh schedule</button>
      </div>}
      {shown.isLoading && <p role="status">Loading publishing {tab}…</p>}
      {shown.isError && <div className="kh-publishing__error" role="alert"><p>{describeApiError(shown.error)}</p><button type="button" onClick={() => { void shown.refetch(); }}>Retry loading</button></div>}
      {!shown.isLoading && !shown.isError && (tab === 'picks' ? !pickList.length : tab === 'review' ? !drafts.length : tab === 'upcoming' ? !schedule.length : active.data?.length === 0) && <p className="kh-publishing__empty">{tab === 'picks' ? (picks.data?.note ?? (picks.data?.removed ? 'You have dealt with today\u2019s picks. Re-pick to choose again.' : 'No picks yet. Re-pick to choose now.')) : tab === 'history' ? 'No delivery attempts yet.' : tab === 'audit' ? 'No publishing events yet.' : tab === 'upcoming' ? 'No posts have been sent for scheduling.' : 'No drafts awaiting preparation or scheduling.'}</p>}
      {tab === 'review' && <ReviewWorkspace storageKey="discover-publishing" label="Publishing drafts"
        context={{ type: 'publishing', title: draft?.title ?? 'Drafts', ...(draft ? { id: draft.draftId } : {}),
          detail: `Selected saved draft:\n${JSON.stringify(draft ?? null)}\nDraft preparation state:\n${JSON.stringify(refresh.data ?? null)}\nFeed settings:\n${JSON.stringify(feeds.data ?? null)}` }}
        list={<PublishingContentDraftList posts={drafts} selected={draft?.draftId} onSelect={setSelected} />}
        detail={<article className="kh-publishing__reading" aria-label="Selected draft">
          {draft && <><PublishingSources post={draft} />
            {'replyId' in draft ? <PublishingReplyPreview key={draft.replyId} post={draft} act={act} busy={busy} refresh={() => { void qc.invalidateQueries({ queryKey: ['publishing'] }); }} />
              : 'jobId' in draft ? <PublishingJobPreview post={draft} onOpen={onClose} />
              : 'noteId' in draft ? <ScheduledPodcastPreview post={draft} onOpen={onClose} act={act} busy={busy} />
                : <TopicReview key={draft.draftId} id={draft.topicId} initialDestination={draft.destination} unpublishedOnly visibleDraftIds={drafts.filter(post => 'topicId' in post && post.topicId === draft.topicId).map(post => post.draftId)} act={act} busy={busy} feeds={feeds.data ?? []} />}
          </>}
          {!draft && <p className="kh-publishing__empty">No draft is selected.</p>}
        </article>} />}
      {tab === 'picks' && pickList.length > 0 && <ReviewWorkspace storageKey="discover-publishing" label="Today's picks"
        context={{ type: 'publishing', title: pickEntry?.title ?? 'Today\u2019s picks', ...(pickEntry ? { id: pickEntry.draftId } : {}),
          detail: `Today's picks (Athena's choice of drafts most worth approving; not approvals):\n${JSON.stringify(picks.data ?? null)}\nSelected pick reason: ${pick?.reason ?? 'none'}\nSelected saved draft:\n${JSON.stringify(pickEntry ?? null)}` }}
        list={<PublishingPickList picks={pickList} selected={pickEntry?.draftId} onSelect={setSelected} />}
        detail={<article className="kh-publishing__reading" aria-label="Selected pick">
          {pickEntry && <>{pick && <p className="kh-publishing__pick-why"><strong>Why today:</strong> {pick.reason}</p>}
            <PublishingSources post={pickEntry} />
            {'replyId' in pickEntry ? <PublishingReplyPreview key={pickEntry.replyId} post={pickEntry} act={act} busy={busy} refresh={() => { void qc.invalidateQueries({ queryKey: ['publishing'] }); }} />
              : 'jobId' in pickEntry ? <PublishingJobPreview post={pickEntry} onOpen={onClose} />
              : 'noteId' in pickEntry ? <ScheduledPodcastPreview post={pickEntry} onOpen={onClose} act={act} busy={busy} />
                : <TopicReview key={pickEntry.draftId} id={pickEntry.topicId} initialDestination={pickEntry.destination} unpublishedOnly visibleDraftIds={drafts.filter(post => 'topicId' in post && post.topicId === pickEntry.topicId).map(post => post.draftId)} act={act} busy={busy} feeds={feeds.data ?? []} />}
          </>}
          {!pickEntry && <p className="kh-publishing__empty">{content.isLoading ? 'Loading draft…' : 'This draft is no longer awaiting approval.'}</p>}
        </article>} />}
      {tab === 'upcoming' && <ReviewWorkspace storageKey="discover-publishing" label="Publishing schedule"
        context={scheduled ? { type: 'publishing schedule', title: scheduled.title, id: scheduled.draftId,
          detail: `Selected saved schedule entry and delivery state:\n${JSON.stringify(scheduled)}\nFeed settings:\n${JSON.stringify(feeds.data ?? null)}` }
          : { type: 'publishing', title: 'Scheduling', detail: content.isError ? 'Publishing schedule could not be retrieved.' : 'No post selected.' }}
        list={<PublishingSchedule posts={schedule} selected={scheduled?.draftId} onSelect={setSelected} />}
        detail={<article className="kh-publishing__reading" aria-label="Publishing content">
          {scheduled && <>
          {!scheduled.scheduledAt && <section className="kh-publishing__blocker" aria-label="Scheduling blocker">
            <h3>Why this cannot be scheduled</h3>
            <p>{scheduled.reason}</p>
          </section>}
          <PublishingSources post={scheduled} />
          {'replyId' in scheduled ? <PublishingReplyPreview key={scheduled.replyId} post={scheduled} act={act} busy={busy} refresh={() => { void qc.invalidateQueries({ queryKey: ['publishing'] }); }} />
            : 'jobId' in scheduled ? <PublishingJobPreview post={scheduled} onOpen={onClose} />
            : 'noteId' in scheduled ? <ScheduledPodcastPreview post={scheduled} onOpen={onClose} act={act} busy={busy} />
            : <TopicReview key={scheduled.draftId} id={scheduled.topicId} initialDestination={scheduled.destination} act={act} busy={busy} feeds={feeds.data ?? []} />}
          </>}
          {!scheduled && <p className="kh-publishing__empty">No scheduled post is selected.</p>}
        </article>} />}
      {tab === 'history' && <ReviewWorkspace storageKey="discover-publishing" label="Publishing history"
        context={{ type: 'publishing delivery', title: 'Delivery history', ...(historyEntry ? { id: historyEntry.id } : {}),
          detail: `Selected saved delivery receipt and state:\n${JSON.stringify(historyEntry ?? null)}` }}
        list={<>{history.data?.map(delivery => <ReviewItem key={delivery.id}
          title={`${names[delivery.destination as keyof typeof names] ?? delivery.destination} · ${delivery.status}`}
          meta={`${delivery.account} · ${when(delivery.publishedAt ?? delivery.attemptedAt)}`}
          description={delivery.error ?? undefined} selected={delivery.id === historyEntry?.id} onSelect={() => { setSelected(delivery.id); }} />)}</>}
        detail={historyEntry ? (() => { const delivery = historyEntry; return <article className="kh-publishing__history" key={delivery.id}>
        <h3>{names[delivery.destination as keyof typeof names] ?? delivery.destination} · {delivery.status}</h3>
        <p className="kh-publishing__meta">{delivery.account} · {when(delivery.publishedAt ?? delivery.attemptedAt)}{delivery.nextAttemptAt && ` · Retry after ${when(delivery.nextAttemptAt)}`}</p>
        {delivery.error && <p className="kh-publishing__notice">{delivery.error}</p>}
        {typeof delivery.receipt?.url === 'string' && /^https:\/\//.test(delivery.receipt.url) && <a target="_blank" rel="noreferrer" href={delivery.receipt.url}>View published post</a>}
        {['unconfirmed', 'sending', 'failed'].includes(delivery.status) && <Reconciliation delivery={delivery} act={act} busy={busy} />}
      </article>; })() : <p className="kh-publishing__empty">No delivery selected.</p>} />}
      {tab === 'audit' && <ReviewWorkspace storageKey="discover-publishing" label="Publishing audit"
        context={{ type: 'publishing audit', title: auditEntry?.event ?? 'Audit', ...(auditEntry ? { id: auditEntry.id } : {}),
          detail: `Selected saved audit event:\n${JSON.stringify(auditEntry ?? null)}` }}
        list={<>{audit.data?.map(entry => <ReviewItem key={entry.id} title={entry.event} meta={`${when(entry.createdAt)} · ${entry.actor}`}
          selected={entry.id === auditEntry?.id} onSelect={() => { setSelected(entry.id); }} />)}</>}
        detail={auditEntry ? <section className="kh-publishing__evidence"><h3>{auditEntry.event}</h3>
          <p className="kh-publishing__meta">{when(auditEntry.createdAt)} · {auditEntry.actor}</p>
          <pre>{JSON.stringify(auditEntry.detail, null, 2)}</pre></section> : <p className="kh-publishing__empty">No audit event selected.</p>} />}
      {(tab === 'history' || tab === 'audit') && <div className="kh-publishing__actions kh-publishing__paging"><button type="button" disabled={offset === 0 || active.isFetching} onClick={() => { setOffset(v => Math.max(0, v - 50)); setSelected(null); }}>Previous page</button>
        <button type="button" disabled={!active.data || active.data.length < 50 || active.isFetching || offset >= 10000} onClick={() => { setOffset(v => v + 50); setSelected(null); }}>Next page</button></div>}
    </div>
  </AppDialog>;
}
