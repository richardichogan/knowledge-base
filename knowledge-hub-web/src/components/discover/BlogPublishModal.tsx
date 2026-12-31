import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { InlineLoading } from '@carbon/react';
import { alertDialog, confirmDialog } from '../../services/appDialogs';
import { Launch, Renew, TrashCan } from '@carbon/icons-react';
import { api, type BlogDraft, type BlogJobResult } from '../../services/api';
import type { ApiResponse } from '../../types';
import { describeApiError, requireApiData } from '../../services/apiError';
import { AppDialog } from '../AppDialog';
import { BlockingProgress } from '../BlockingProgress';
import { BlogPostEditor } from './BlogPostEditor';
import { forgetDeletedBlogJobs, rememberAgentJob } from '../../services/agentJobStore';
import type { AssignmentSummary } from '../../types/agentJobs';
import { blogTeamNotice, blogTeamWorking } from './blogReviewState';
interface Edits { excerpt?: string; postType?: BlogDraft['postType']; title?: string; summary?: string; content?: string; takeaways?: string; categories?: string; tags?: string }

const lines = (value: string): string[] => value.split('\n').map(v => v.trim()).filter(Boolean);
const commas = (value: string): string[] => value.split(',').map(v => v.trim()).filter(Boolean);

type PublishResult = { editUrl: string | null; url: string | null; status: 'draft' | 'published' };

const stageLabels: Record<string, string> = {
  sourceResearch: 'Official product documentation',
  authorContext: 'Anonymised author perspective',
  editorialReview: 'Argument and practical application',
  editorialReviewError: 'Editorial review error',
  paragraphReview: 'Paragraph review',
  paragraphReviewError: 'Paragraph review error',
  paragraphRecheck: 'Read-only paragraph recheck',
  paragraphRecheckError: 'Paragraph recheck error',
  paragraphFieldRecheck: 'Read-only changed passage recheck',
  factReview: 'Fact review', styleReview: 'Style review', consolidation: 'Editorial consolidation',
  draftGeneration: 'Complete draft', validation: 'Initial validation', remediation: 'Remediation',
  postRemediationfactReview: 'Fact recheck', postRemediationstyleReview: 'Style recheck',
  recheckfactReview: 'Fact recheck', recheckstyleReview: 'Style recheck',
  recheckfactReviewError: 'Fact recheck error', recheckstyleReviewError: 'Style recheck error',
  finalValidation: 'Final validation', publicationValidation: 'Publication validation', error: 'Review error',
  factReviewError: 'Fact review error', styleReviewError: 'Style review error', remediationError: 'Remediation error',
  postRemediationfactReviewError: 'Fact recheck error', postRemediationstyleReviewError: 'Style recheck error',
};

function stageDetails(result: unknown): string[] {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return [];
  const value = result as Record<string, unknown>;
  const details: string[] = [];
  if (typeof value['id'] === 'string' && typeof value['field'] === 'string' && typeof value['action'] === 'string') {
    const kind = typeof value['kind'] === 'string' ? `, ${value['kind']}` : '';
    details.push(`${value['id']} (${value['field']}${kind}): ${value['action']}`);
    if (typeof value['before'] === 'string' && value['action'] !== 'keep') details.push(`Original: ${value['before']}`);
    if (typeof value['after'] === 'string' && value['after']) details.push(`Proposed: ${value['after']}`);
  }
  if (Array.isArray(value['findings'])) {
    for (const finding of value['findings']) {
      if (finding && typeof finding === 'object' && 'reason' in finding && typeof finding.reason === 'string') {
        const passage = 'before' in finding && typeof finding.before === 'string' ? finding.before
          : 'claim' in finding && typeof finding.claim === 'string' ? finding.claim : '';
        details.push(passage ? `${finding.reason} (${passage})` : finding.reason);
        if ('sourcePassages' in finding && Array.isArray(finding.sourcePassages)) {
          for (const source of finding.sourcePassages) {
            if (source && typeof source === 'object' && 'id' in source && 'text' in source
              && typeof source.id === 'string' && typeof source.text === 'string') {
              details.push(`Source ${source.id}: ${source.text}`);
            }
          }
        }
      }
    }
    if (!value['findings'].length) details.push('No findings.');
  }
  if (Array.isArray(value['issues'])) details.push(...value['issues'].filter((item): item is string => typeof item === 'string'));
  if (Array.isArray(value['documents'])) {
    for (const document of value['documents']) {
      if (document && typeof document === 'object' && 'title' in document && 'url' in document
        && typeof document.title === 'string' && typeof document.url === 'string') {
        details.push(`${document.title}: ${document.url}`);
      }
    }
  }
  if (typeof value['message'] === 'string') details.push(value['message']);
  if (Array.isArray(value['edits'])) details.push(`${value['edits'].length} targeted correction(s) proposed.`);
  if ('verified' in value && typeof value['verified'] === 'boolean') details.push(value['verified'] ? 'Automated checks passed.' : 'Automated checks incomplete or findings remain.');
  if (value['verification'] && typeof value['verification'] === 'object' && 'verified' in value['verification']) {
    details.push(value['verification'].verified === true ? 'Automated checks passed.' : 'Automated checks incomplete or findings remain.');
    if ('issues' in value['verification'] && Array.isArray(value['verification'].issues)) {
      details.push(...value['verification'].issues.filter((issue): issue is string => typeof issue === 'string'));
    }
  }
  if (value['draft']) details.push('Complete draft saved.');
  return [...new Set(details)];
}

/** Where the draft comes from and where the post is sent; defaults to a Discover item. */
export interface BlogPublishSource {
  key: string;
  /** `publishWithOpenFindings`: he confirmed publishing with the review unfinished or findings open. */
  publish: (post: Omit<BlogDraft, 'sourceUrl'> & { status: 'draft' | 'published'; jobId: string; publishWithOpenFindings?: boolean }) => Promise<ApiResponse<PublishResult>>;
  onSent?: (result: PublishResult) => void;
}

type Props = { itemId?: string; source?: BlogPublishSource; title: string; onClose: () => void; initialLength?: 'short' | 'long' };

async function startBlogJob(subjectId: string, length: 'short' | 'long', requestId: string): Promise<void> {
  const result = requireApiData(await api.createContentDraft(subjectId, length, requestId));
  window.dispatchEvent(new CustomEvent('athena-assignment-updated', { detail: { assignmentId: result.assignment.id } }));
}

const BlogDraftStartedDialog: React.FC<{ title: string; onClose: () => void }> = ({ title, onClose }) =>
  <AppDialog title="Draft in progress" onClose={onClose} actions={
    <button type="button" className="kh-dialog__button kh-dialog__button--primary" data-dialog-autofocus onClick={onClose}>Close</button>
  }>
    <div className="dc-blog-start">
      <p className="dc-blog-start__source">{title}</p>
      <div className="dc-blog-start__notice" role="status">
        <h3>Your draft is being prepared</h3>
        <p>The work is not complete yet. Athena will notify you when it is ready to review.</p>
      </div>
      <p className="dc-blog-start__description">You can close this window and continue working. Nothing has been published to the blog.</p>
    </div>
  </AppDialog>;

export const BlogPublishModal: React.FC<Props> = ({ itemId, source, title, onClose, initialLength }) => {
  const [length, setLength] = useState<'short' | 'long' | null>(initialLength ?? null);
  const [startRequest] = useState(() => crypto.randomUUID());
  const [starting, setStarting] = useState(false);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const subjectId = source?.key ?? `discover:${itemId ?? ''}`;
  async function start(): Promise<void> {
    if (!length || starting) return;
    setStarting(true);
    setError(null);
    try { await startBlogJob(subjectId, length, `${startRequest}:${length}`); setStarted(true); }
    catch (e) { setError(describeApiError(e)); }
    finally { setStarting(false); }
  }
  if (started) return <BlogDraftStartedDialog title={title} onClose={onClose} />;
  return <AppDialog title="Publish to blog" onClose={onClose} actions={<>
    <button type="button" className="kh-dialog__button" disabled={starting} onClick={onClose}>Cancel</button>
    <button type="button" className="kh-dialog__button kh-dialog__button--primary" disabled={!length || starting}
      onClick={() => { void start(); }}>{starting ? 'Starting...' : 'Start drafting'}</button>
  </>}>
    <div className="dc-blog-start" aria-busy={starting}>
      <p className="dc-blog-start__source">{title}</p>
      <div>
        <h3 className="dc-blog-start__heading">Choose a draft format</h3>
        <p className="dc-blog-start__description">Athena will prepare a draft in the background for you to review before publishing.</p>
      </div>
      <div className="dc-blog-start__formats" role="group" aria-label="Draft format">
        <button type="button" disabled={starting} aria-pressed={length === 'short'} onClick={() => { setLength('short'); }}>
          <span className="dc-blog-start__format-title">Quick take</span>
          <span className="dc-blog-start__format-description">A concise post focused on the key points.</span>
        </button>
        <button type="button" disabled={starting} aria-pressed={length === 'long'} onClick={() => { setLength('long'); }}>
          <span className="dc-blog-start__format-title">Article</span>
          <span className="dc-blog-start__format-description">A longer post with more context and detail.</span>
        </button>
      </div>
      {starting && <div role="status"><InlineLoading description="Starting background drafting..." /></div>}
      {error && <p className="dc-blog-start__error" role="alert">{error}</p>}
    </div>
  </AppDialog>;
};

export const BlogDraftEditor: React.FC<Props & { jobId: string; initial: BlogJobResult; team?: AssignmentSummary | null }> = ({ itemId, source, title, onClose, jobId, initial, team = null }) => {
  const target: BlogPublishSource = source ?? {
    key: `discover:${itemId ?? ''}`,
    publish: (post) => api.publishBlogPost(itemId ?? '', post),
  };
  const queryClient = useQueryClient();
  const [edits, setEdits] = useState<Edits>({});
  const [editRequest] = useState(() => crypto.randomUUID());
  const [startRequest] = useState(() => crypto.randomUUID());
  const recheckRequest = useRef<{ signature: string; id: string } | null>(null);
  const editingAcknowledged = useRef(false);
  const editingPromise = useRef<Promise<void> | null>(null);
  // Follow the team's saves until the user edits; their first edit stops the team, so the draft is then fixed.
  const [editedFrom, setEditedFrom] = useState<BlogJobResult | null>(null);
  const job = editedFrom ?? initial;
  const [publishing, setPublishing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [started, setStarted] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  const [presenceError, setPresenceError] = useState<string | null>(null);
  const editorId = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PublishResult | null>(null);
  useEffect(() => {
    if (started || result) return;
    let active = true;
    let registering = false;
    const identity = crypto.randomUUID();
    const register = async (): Promise<void> => {
      if (registering) return;
      registering = true;
      try {
        requireApiData(await api.setBlogEditorPresence(jobId, identity, true));
        if (!active) {
          requireApiData(await api.setBlogEditorPresence(jobId, identity, false));
          return;
        }
        editorId.current = identity;
        setEditorReady(true);
        setPresenceError(null);
      } catch (failure) {
        if (active) {
          setEditorReady(false);
          setPresenceError(`The draft editor could not be protected: ${describeApiError(failure)}. Your current edits remain here; reconnect before continuing.`);
        } else console.error('[blog] Could not close draft editor:', failure);
      } finally { registering = false; }
    };
    void register();
    const heartbeat = window.setInterval(() => { void register(); }, 30_000);
    return () => {
      active = false;
      window.clearInterval(heartbeat);
      if (editorId.current === identity) {
        editorId.current = null;
        void api.setBlogEditorPresence(jobId, identity, false).then(requireApiData)
          .catch((failure: unknown) => { console.error('[blog] Could not close draft editor:', failure); });
      }
    };
  }, [jobId, started, result]);
  const categories = useQuery({
    queryKey: ['blog-categories'],
    queryFn: async () => {
      const response = await api.getBlogCategories();
      if (!response.success) throw new Error(response.error?.message ?? 'Could not load blog categories.');
      return response.data;
    },
    retry: false, refetchOnWindowFocus: false,
  });
  const d = job.draft;
  /** Stops the team's run once; the purpose sets the reason shown on the stopped run. */
  function stopTeam(purpose: 'edit' | 'regenerate' | 'publish'): Promise<void> {
    if (!job.workforceAssignmentId || editingAcknowledged.current) return Promise.resolve();
    if (editingPromise.current) return editingPromise.current;
    const originalSignature = JSON.stringify([d.postType, d.title, d.excerpt, d.summary, d.content, d.keyTakeaways, d.categories, d.tags]);
    editingPromise.current = api.beginWorkforceBlogEdit(jobId, originalSignature, editRequest, purpose).then(response => {
      const receipt = requireApiData(response);
      editingAcknowledged.current = true;
      window.dispatchEvent(new CustomEvent('athena-assignment-updated', { detail: { assignmentId: receipt.assignmentId } }));
      if (purpose === 'edit' && receipt.changedBeforeEditing) setError('A newer team version was saved before editing started. Your local edits are retained; recheck your chosen draft before sending.');
    }).finally(() => { editingPromise.current = null; });
    return editingPromise.current;
  }
  function changeEdits(patch: Partial<Edits>): void {
    setEdits(current => ({ ...current, ...patch }));
    setEditedFrom(current => current ?? job);
    void stopTeam('edit').catch((error: unknown) => {
      setError(`Background editing could not be stopped: ${describeApiError(error)}. Your edits remain local. Recheck will retry before starting.`);
    });
  }
  const value = {
    postType: edits.postType ?? d?.postType ?? 'article',
    title: edits.title ?? d?.title ?? '',
    excerpt: edits.excerpt ?? d?.excerpt ?? '',
    summary: edits.summary ?? d?.summary ?? '',
    content: edits.content ?? d?.content ?? '',
    takeaways: edits.takeaways ?? d?.keyTakeaways.join('\n') ?? '',
    categories: edits.categories ?? d?.categories.join(', ') ?? '',
    tags: edits.tags ?? d?.tags.join(', ') ?? '',
  };
  const post = {
    postType: value.postType, title: value.title.trim(), excerpt: value.excerpt.trim(), summary: value.summary.trim(),
    content: value.content.trim(), keyTakeaways: lines(value.takeaways), categories: commas(value.categories), tags: commas(value.tags),
  };
  const signature = JSON.stringify([post.postType, post.title, post.excerpt, post.summary, post.content, post.keyTakeaways, post.categories, post.tags]);
  const editorialReview = [...(job.workflow?.stages ?? [])].reverse().find(stage => stage.stage === 'editorialReview')?.result;
  const riskReviewComplete = !!editorialReview && typeof editorialReview === 'object'
    && 'majorRisks' in editorialReview && Array.isArray(editorialReview.majorRisks) && editorialReview.majorRisks.length === 0;
  const verified = riskReviewComplete && job.verification.verified && job.verifiedSignature === signature;

  async function recheck(): Promise<void> {
    setChecking(true);
    setError(null);
    try {
      await stopTeam('edit');
      if (job.workforceAssignmentId) {
        const signature = JSON.stringify(post);
        if (recheckRequest.current?.signature !== signature) recheckRequest.current = { signature, id: crypto.randomUUID() };
        const receipt = requireApiData(await api.recheckWorkforceBlog(jobId, post, recheckRequest.current.id));
        window.dispatchEvent(new CustomEvent('athena-assignment-updated', { detail: { assignmentId: receipt.assignment.id } }));
        onClose();
        return;
      }
      const response = await api.recheckBlogJob(jobId, post);
      if (!response.success) throw new Error(response.error?.message ?? 'Could not recheck the draft.');
      rememberAgentJob(response.data);
      onClose();
    } catch (e) { setError(describeApiError(e)); }
    finally { setChecking(false); }
  }

  async function generateAgain(): Promise<void> {
    setStarting(true);
    setError(null);
    try { await stopTeam('regenerate'); await startBlogJob(target.key, d.postType === 'quick' ? 'short' : 'long', startRequest); setStarted(true); }
    catch (e) { setError(describeApiError(e)); }
    finally { setStarting(false); }
  }

  async function removeDraft(): Promise<void> {
    const identity = editorId.current;
    if (!identity || !editorReady) return;
    setDeleting(true);
    setError(null);
    try {
      const originalSignature = JSON.stringify([d.postType, d.title, d.excerpt, d.summary, d.content, d.keyTakeaways, d.categories, d.tags]);
      const preview = requireApiData(await api.previewBlogDeletion(jobId, originalSignature));
      const linked = preview.linkedRechecks === 0 ? '' : ` and ${preview.linkedRechecks} linked draft${preview.linkedRechecks === 1 ? '' : 's'}, including their rechecks and edits`;
      const local = Object.keys(edits).length ? ' Unsaved edits in this editor will also be lost.' : '';
      const confirmed = await confirmDialog(
        `Permanently delete this Athena draft${linked}? Related background work will stop. The source and published posts will remain.${local} Backups and unattributed logs may retain copies.`,
        { title: 'Delete blog draft', confirmLabel: 'Delete draft', tone: 'danger' },
      );
      if (!confirmed) return;
      const receipt = requireApiData(await api.deleteBlogDraft(jobId, preview.version, identity));
      forgetDeletedBlogJobs(receipt.deletedJobIds, receipt.assignmentIds);
      for (const assignmentId of receipt.assignmentIds) {
        window.dispatchEvent(new CustomEvent('athena-assignment-updated', { detail: { assignmentId } }));
      }
      for (const deletedId of receipt.deletedJobIds) {
        void queryClient.invalidateQueries({ queryKey: ['blog-job', deletedId] });
      }
      onClose();
    } catch (failure) { setError(describeApiError(failure)); }
    finally { setDeleting(false); }
  }

  // Publish live is never disabled: he is the editor. Anything that stops a send is said when he presses it,
  // and an unfinished review or open findings are named in the confirmation, not used to lock the button.
  async function publish(status: 'draft' | 'published'): Promise<void> {
    if (busy) return;
    if (!editorReady) {
      setError('The draft editor is still getting ready. Try again in a moment.');
      return;
    }
    const missing = [!value.title.trim() && 'a title', !value.summary.trim() && 'a summary', !value.content.trim() && 'the article text']
      .filter((part): part is string => typeof part === 'string');
    if (missing.length > 0) {
      setError(`Add ${missing.join(' and ')} before publishing.`);
      return;
    }
    if (!categories.data || invalidCategories.length > 0) {
      setError('Choose only accepted blog categories before sending. Other topics belong in tags.');
      return;
    }
    const openFindings = status === 'published' && !verified;
    if (status === 'published') {
      const warning = value.postType === 'newsletter' ? ' This is a newsletter, so subscribers will be emailed.' : '';
      const open = !openFindings ? ''
        : reviewing ? ' The team is still reviewing this draft; publishing now stops that review.'
          : job.verifiedSignature && job.verifiedSignature !== signature ? ' The draft has changed since it was reviewed and has not been rechecked.'
            : job.verification.issues.length > 0 ? ` The review still has open findings: ${job.verification.issues.join(' ')}`
              : ' The review has not passed for this draft.';
      const ok = await confirmDialog(`Publish "${value.title.trim()}" live on themicrosoftcloudblog.com now?${warning}${open}`,
        openFindings ? { title: 'Publish with the review open', confirmLabel: 'Publish anyway' } : { title: 'Publish live', confirmLabel: 'Publish live' });
      if (!ok) return;
    }
    setPublishing(true);
    setError(null);
    try {
      // The team must not go on revising a post that is now live.
      if (openFindings && reviewing) await stopTeam('publish').catch(() => undefined);
      const r = await target.publish({
        status,
        ...post, jobId, ...(openFindings && { publishWithOpenFindings: true }),
      });
      if (!r.success) throw new Error(r.error?.message ?? 'Could not publish the post.');
      setResult(r.data);
      target.onSent?.(r.data);
      if (status === 'published') {
        void queryClient.invalidateQueries({ queryKey: ['discover'] });
        void queryClient.invalidateQueries({ queryKey: ['discover-sources'] });
      }
    } catch (e) {
      setError(describeApiError(e));
      void alertDialog(describeApiError(e), { title: 'Blog post not sent', tone: 'danger' });
    }
    setPublishing(false);
  }

  const invalidCategories = commas(value.categories).filter(category =>
    !categories.data?.some(accepted => accepted.toLowerCase() === category.toLowerCase()));
  const ready = !!(value.title.trim() && value.summary.trim() && value.content.trim() && categories.data && invalidCategories.length === 0);
  const busy = publishing || checking || starting || deleting;
  // After the user's first edit the team has been stopped, so only an untouched draft is still under review.
  const workingTeam = blogTeamWorking(team);
  const reviewing = workingTeam !== null && editedFrom === null;
  const reviewStages = job.workflow?.stages.filter(stage => stageLabels[stage.stage]) ?? [];
  if (started) return <BlogDraftStartedDialog title={title} onClose={onClose} />;
  if (result) return <AppDialog key="blog-send-success" title={result.status === 'published' ? 'Post published' : 'Draft saved'} tone="success"
    onClose={onClose} actions={
      <button type="button" className="kh-dialog__button kh-dialog__button--primary" data-dialog-autofocus onClick={onClose}>Done</button>
    }>
    <p className="kh-dialog__message">{result.status === 'published'
      ? `"${value.title.trim()}" is now live on The Microsoft Cloud Blog.`
      : `"${value.title.trim()}" was saved as a draft on the blog.`}</p>
    {(result.url || result.editUrl) && <p className="dc-linkedin__status">
      {result.status === 'published' && result.url && <a href={result.url} target="_blank" rel="noreferrer"><Launch size={16} /> View post</a>}{' '}
      {result.editUrl && <a href={result.editUrl} target="_blank" rel="noreferrer"><Launch size={16} /> Open in blog admin</a>}
    </p>}
  </AppDialog>;
  return <AppDialog title="Publish to blog" wide className="dc-blog-dialog" onClose={() => { if (!busy) onClose(); }}
    actions={<>
      <button type="button" className="kh-dialog__button" disabled={busy} onClick={onClose}>Close</button>
        <button type="button" className="kh-dialog__button" disabled={busy || !editorReady} onClick={() => { void generateAgain(); }}>
          <Renew size={16} /> {starting ? 'Starting...' : 'Generate again'}
        </button>
        <button type="button" className="kh-dialog__button" disabled={busy || !editorReady || verified || !ready || reviewing} onClick={() => { void recheck(); }}>
          <Renew size={16} /> {checking ? 'Checking...' : 'Recheck draft'}
        </button>
        <button type="button" className="kh-dialog__button kh-dialog__button--danger"
          disabled={busy || !editorReady} onClick={() => { void removeDraft(); }}>
          <TrashCan size={16} /> {deleting ? 'Deleting...' : 'Delete'}
        </button>
        <button type="button" className="kh-dialog__button kh-dialog__button--primary" onClick={() => { void publish('published'); }}>
          <Launch size={16} /> Publish live
        </button>
    </>}>
    <BlockingProgress message={publishing ? 'Sending to The Microsoft Cloud Blog...' : null} />
    <div className="dc-blog-review">
    <p className="dc-blog-review__source">Source: {title}</p>
    {!editorReady && !presenceError && <p className="dc-blog-review__status" role="status">Protecting the draft editor...</p>}
    {presenceError && <p className="dc-linkedin__error" role="alert">{presenceError}</p>}
    {checking && <div className="dc-loading" role="status"><InlineLoading description="Starting the draft recheck..." /></div>}
    {reviewing && workingTeam && <div className="dc-blog-verification" role="status">
      <InlineLoading description={blogTeamNotice(workingTeam)} />
    </div>}
    {!verified && !reviewing && <div className="dc-blog-verification" role="status">
      <p>{job.verifiedSignature && job.verifiedSignature !== signature
        ? 'Draft changed since it was reviewed. Recheck it, or publish as it is.'
        : 'The review has not passed for this draft. You can still publish; these findings will be shown for you to confirm first.'}</p>
      {job.verification.issues.length > 0 && <ul>{job.verification.issues.map((issue, index) => <li key={`${index.toString()}-${issue}`}>{issue}</li>)}</ul>}
    </div>}
    {verified && <p className="dc-blog-review__status" role="status">
      Ready to send. No major reputational blockers identified; automated review does not guarantee accuracy.
    </p>}
    {categories.isError && <p className="dc-linkedin__error" role="alert">
      Blog categories could not be loaded: {describeApiError(categories.error)}{' '}
      <button type="button" className="kh-dialog__button" onClick={() => { void categories.refetch(); }}>Retry categories</button>
    </p>}
    {categories.data && invalidCategories.length > 0 && <p className="dc-linkedin__error" role="alert">
      Unsupported categories: {invalidCategories.join(', ')}. Update them in Post details before sending.
    </p>}
    <fieldset className="dc-blog-fields" disabled={busy || !editorReady}>
      <div className="dc-blog-review__heading-fields">
        <div>
          <label className="dc-linkedin__label" htmlFor="blog-title">Title</label>
          <input id="blog-title" className="dc-linkedin__url" value={value.title} onChange={e => { changeEdits({ title: e.target.value }); }} />
        </div>
        <div>
          <label className="dc-linkedin__label" htmlFor="blog-type">Post type</label>
          <select id="blog-type" className="dc-filter-select" value={value.postType}
            onChange={(e) => { const next = e.target.value as BlogDraft['postType']; changeEdits({ postType: next }); }}>
            <option value="article">Article</option><option value="quick">Quick take</option><option value="weekly">Weekly</option>
            <option value="newsletter">Newsletter</option><option value="podcast">Podcast</option>
          </select>
        </div>
      </div>
      <BlogPostEditor value={value.content} disabled={busy || !editorReady}
        onChange={content => { changeEdits({ content }); }} />
      <details className="dc-blog-section">
      <summary>Post details</summary>
      <div className="dc-blog-section__fields">
      <label className="dc-linkedin__label" htmlFor="blog-excerpt">Excerpt (search and preview text)</label>
      <textarea id="blog-excerpt" className="dc-linkedin__copy" rows={2} value={value.excerpt} onChange={e => { changeEdits({ excerpt: e.target.value }); }} />
      <label className="dc-linkedin__label" htmlFor="blog-summary">{value.postType === 'quick' ? 'Summary (search and AI only, not shown on quick takes)' : 'Summary'}</label>
      <textarea id="blog-summary" className="dc-linkedin__copy" rows={2} value={value.summary} onChange={e => { changeEdits({ summary: e.target.value }); }} />
      <label className="dc-linkedin__label" htmlFor="blog-takeaways">{value.postType === 'quick' ? 'Key takeaways (optional, not shown on quick takes)' : 'Key takeaways (one per line)'}</label>
      <textarea id="blog-takeaways" className="dc-linkedin__copy" rows={4} value={value.takeaways} onChange={e => { changeEdits({ takeaways: e.target.value }); }} />
      <label className="dc-linkedin__label" htmlFor="blog-categories">Categories (comma separated)</label>
      <input id="blog-categories" className="dc-linkedin__url" value={value.categories} onChange={e => { changeEdits({ categories: e.target.value }); }}
        aria-describedby="blog-category-help" aria-invalid={invalidCategories.length > 0} />
      <p id="blog-category-help" className="dc-linkedin__status">
        {categories.data ? `Accepted: ${categories.data.join(', ')}.` : 'Loading accepted categories...'}{' '}
        Use tags for topics such as Dynamics 365. Quick take is a post type, not a category.
      </p>
      <label className="dc-linkedin__label" htmlFor="blog-tags">Tags (comma separated)</label>
      <input id="blog-tags" className="dc-linkedin__url" value={value.tags} onChange={e => { changeEdits({ tags: e.target.value }); }} />
      </div>
      </details>
    </fieldset>
    {!!job.verification.warnings?.length && <details className="dc-blog-section">
      <summary>Advisory suggestions ({job.verification.warnings.length})</summary>
      <p>Suggestions only. These do not block publication.</p>
      <ul>{job.verification.warnings.map((warning, index) => <li key={`${index.toString()}-${warning}`}>{warning}</li>)}</ul>
    </details>}
    {job.workflow && <details className="dc-blog-section dc-blog-workflow">
      <summary>Review history ({reviewStages.length})</summary>
      {!job.workflow.originalAvailable && <p>The original draft was not recorded for this older job.</p>}
      <ul>{reviewStages.map((stage, index) => {
        const details = stageDetails(stage.result);
        return <li key={`${stage.stage}-${stage.at}-${index.toString()}`}>
          <strong>{stageLabels[stage.stage]}</strong>
          {details.length > 0 && <ul>{details.map((detail, i) => <li key={`${i.toString()}-${detail}`}>{detail}</li>)}</ul>}
        </li>;
      })}</ul>
    </details>}
    {error && <p className="dc-linkedin__error" role="alert">{error}</p>}
    </div>
  </AppDialog>;
};
