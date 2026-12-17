import type { Pool, PoolClient } from 'pg';
import { getFoundryClient } from '../ai/foundryClient.js';
import type { BlogDraft, BlogVoiceSample } from '../ai/blogDraft.js';
import { hasArticleContent, hasCurrentBlogEditorialReview, paragraphReviewCoverage, recheckParagraphUnits, sourceReferenceIssues, verifyBlogDraft, type BlogVerification } from '../ai/blogEditorial.js';
import { handOff, type AgentJob } from '../agents/engine.js';
import { ConflictError, NotFoundError, ValidationError } from '../types/errors.js';
import { parseBlogReviewBody, parsePublishBody, type BlogPublishBody } from './blogPublisher.js';

export const BLOG_SPECIALIST = 'blog-writer';
export const blogJobUrl = (id: string): string => `?blogJob=${encodeURIComponent(id)}`;

export interface BlogCheckpoint {
  draft: BlogDraft; originalDraft?: BlogDraft; evidence: string;
  stages?: Array<{ stage: string; result: unknown; at: string }>; voiceSamples?: BlogVoiceSample[];
  remediationUsed?: boolean; reviewBaseDraft?: BlogDraft;
}
interface BlogJobRow {
  id: string;
  specialist: string;
  subject_id: string;
  status: string;
  input: { blogCheckpoint?: BlogCheckpoint };
  result: { data?: Record<string, unknown>; summary?: string } | null;
}

function signature(post: BlogPublishBody): string {
  return JSON.stringify([
    post.postType, post.title, post.excerpt, post.summary, post.content,
    post.keyTakeaways, post.categories, post.tags,
  ]);
}

export function reviewedDraftSignature(draft: BlogDraft): string {
  return signature(parseBlogReviewBody({ ...draft, sourceUrl: undefined }));
}

/** Match what the editor sends, not the sourceUrl appended to the article. */
export function verifiedPost(draft: BlogDraft): string {
  return signature(parsePublishBody({
    postType: draft.postType, title: draft.title, excerpt: draft.excerpt, summary: draft.summary,
    content: draft.content, keyTakeaways: draft.keyTakeaways, categories: draft.categories, tags: draft.tags, status: 'draft',
  }));
}

export function jobData(id: string, subjectId: string, draft: BlogDraft, verification: BlogVerification): Record<string, unknown> {
  return { url: blogJobUrl(id), subjectId, draft, verification };
}

/**
 * Checks the draft being sent is the reviewed one. The user may publish their own draft with the review unfinished or
 * findings open (`allowUnverified`): the user is the editor, and the editor names what is open before the user confirms.
 * Returns true when that override was needed.
 */
export async function assertVerifiedBlogJob(
  db: Pool | PoolClient, jobId: unknown, subjectId: string, post: BlogPublishBody, owner?: string, allowUnverified = false,
): Promise<boolean> {
  if (typeof jobId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(jobId)) {
    throw new ValidationError('A verified blog draft is required before sending.');
  }
  const { rows } = await db.query<BlogJobRow>(`SELECT j.* FROM agent_jobs j WHERE j.id=$1 AND j.specialist=$2 AND
    (j.assignment_id IS NULL OR EXISTS (SELECT 1 FROM agent_assignments a WHERE a.id=j.assignment_id AND a.owner_id=$3))`,
  [jobId, BLOG_SPECIALIST, owner ?? null]);
  const job = rows[0];
  if (!job || job.subject_id !== subjectId) throw new NotFoundError('Blog draft');
  const data = job.result?.data;
  const verification = data?.['verification'];
  const verified = verification && typeof verification === 'object' && 'verified' in verification && verification.verified === true;
  const checkpoint = job.input?.blogCheckpoint;
  const coverage = checkpoint?.originalDraft
    ? paragraphReviewCoverage(checkpoint.originalDraft, checkpoint.stages ?? [], signature(post))
    : ['The original paragraph review is unavailable.'];
  // A slug or source URL in the body is a malformed request, not an editorial matter: it is refused either way.
  if (post.slug || post.sourceUrl) throw new ConflictError('The current draft has not been verified. Recheck it before sending.', 'BLOG_VERIFICATION_REQUIRED');
  const unverified = job.status !== 'done' || !verified
    || data?.['verifiedSignature'] !== signature(post) || coverage.length > 0
    || !checkpoint?.draft || !hasCurrentBlogEditorialReview({ ...checkpoint.draft, ...post }, checkpoint.stages ?? []);
  if (unverified && !allowUnverified) {
    throw new ConflictError('The current draft has not been verified. Recheck it before sending.', 'BLOG_VERIFICATION_REQUIRED');
  }
  return unverified;
}

/** Notes on the draft's job that the user published it themselves with the review unfinished or findings open. */
export async function recordBlogOverride(db: Pool, jobId: string): Promise<void> {
  try {
    await db.query(`UPDATE agent_jobs SET result=COALESCE(result,'{}'::jsonb) || jsonb_build_object('publishedWithOpenFindings',
        jsonb_build_object('at', clock_timestamp(), 'issues', COALESCE(result->'data'->'verification'->'issues', '[]'::jsonb))),
      updated_at=clock_timestamp() WHERE id=$1`, [jobId]);
  } catch (error) {
    console.error('[blog] The post was sent but the editor override was not recorded:', jobId, error);
  }
}

export async function lockBlogSubject(client: PoolClient, subjectType: string, subjectId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`agent-subject:${subjectType}:${subjectId}`]);
}

/** Serialises deletion and recheck commissioning with the verification and external send. */
export async function withVerifiedBlogPublication<T>(
  db: Pool, jobId: unknown, subjectId: string, post: BlogPublishBody, owner: string | undefined, send: () => Promise<T>,
  /** Set when the user chose to publish with findings open; `used` is called if the draft really was unverified. */
  override?: { used: () => void },
): Promise<T> {
  const client = await db.connect();
  const key = `agent-subject:blog-source:${subjectId}`;
  let locked = false;
  let discard = false;
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [key]);
    locked = true;
    if (await assertVerifiedBlogJob(client, jobId, subjectId, post, owner, override !== undefined)) override?.used();
    return await send();
  } finally {
    if (locked) {
      try { await client.query('SELECT pg_advisory_unlock(hashtext($1))', [key]); }
      catch (error) { discard = true; console.error('[blog] Could not release publication lock:', error); }
    }
    client.release(discard);
  }
}

export async function loadBlogRecheckCheckpoint(db: Pool, id: string, subjectId?: string): Promise<{ checkpoint: BlogCheckpoint; subjectId: string }> {
  const { rows } = await db.query<BlogJobRow>('SELECT * FROM agent_jobs WHERE id = $1 AND specialist = $2', [id, BLOG_SPECIALIST]);
  const job = rows[0];
  if (!job) throw new NotFoundError('Blog draft');
  if (subjectId && job.subject_id !== subjectId) throw new NotFoundError('Blog draft');
  if (job.status === 'running' || job.status === 'queued') throw new ConflictError('The blog specialist is still working.', 'BLOG_JOB_RUNNING');
  const checkpoint = job.input.blogCheckpoint;
  if (!checkpoint?.draft || !checkpoint.evidence) throw new ValidationError('The original draft or its source evidence is unavailable.');
  return { checkpoint, subjectId: job.subject_id };
}

export async function queueBlogRecheck(db: Pool, id: string, body: unknown): Promise<AgentJob> {
  const assigned = await db.query('SELECT id FROM agent_jobs WHERE id=$1 AND assignment_id IS NOT NULL', [id]);
  if (assigned.rowCount) throw new ConflictError('Workforce drafts require the explicit, budgeted workforce recheck action.', 'BLOG_WORKFORCE_RECHECK_REQUIRED');
  const { checkpoint, subjectId } = await loadBlogRecheckCheckpoint(db, id);
  const post = parseBlogReviewBody(body);
  if (post.slug || post.sourceUrl) throw new ValidationError('A blog draft recheck cannot change the source or slug.');
  if (!hasArticleContent({ ...checkpoint.draft, ...post })) throw new ValidationError('The blog draft must contain article text.');
  const queued = await handOff(db, {
    specialist: BLOG_SPECIALIST, subjectId, requestedBy: 'app',
    input: { mode: 'recheck', sourceJobId: id, post, length: post.postType === 'quick' ? 'short' : 'long' },
  });
  if (queued.status === 'already_running') throw new ConflictError('The blog specialist is already working on this source.', 'BLOG_JOB_RUNNING');
  if (queued.status !== 'queued') throw new ConflictError('The blog recheck could not be started.', 'BLOG_RECHECK_NOT_QUEUED');
  return queued.job;
}

export async function evaluateBlogRecheck(
  draft: BlogDraft, checkpoint: BlogCheckpoint,
  record: (stage: string, result: unknown) => Promise<void>,
  progress?: (current: number, total: number) => void,
): Promise<BlogVerification> {
  const post = parseBlogReviewBody({ ...draft, sourceUrl: undefined });
  if (!hasArticleContent(draft)) throw new ValidationError('The blog draft must contain article text.');
  const stages = [...(checkpoint.stages ?? [])];
  const draftSignature = signature(post);
  const client = getFoundryClient('blog-verification');
  const paragraph = checkpoint.originalDraft
    ? await recheckParagraphUnits(checkpoint.originalDraft, draft, checkpoint.evidence, stages, client, checkpoint.voiceSamples, draftSignature,
      async result => {
        const saved = { ...result, draftSignature };
        stages.push({ stage: 'paragraphRecheck', result: saved, at: new Date().toISOString() });
        await record('paragraphRecheck', saved);
      }, progress, record, checkpoint.reviewBaseDraft)
    : { issues: ['The original draft is unavailable, so the unfinished paragraph review cannot be checked.'], results: [] };
  const coverage = checkpoint.originalDraft ? paragraphReviewCoverage(checkpoint.originalDraft, stages, draftSignature) : paragraph.issues;
  const sourceIssues = checkpoint.originalDraft ? sourceReferenceIssues(checkpoint.originalDraft, draft) : [];
  let verification = await verifyBlogDraft(draft, checkpoint.evidence, client, checkpoint.voiceSamples, record,
    [...paragraph.issues, ...sourceIssues]);
  if (coverage.length) verification = {
    ...verification, verified: false, issues: [...new Set([...verification.issues, ...coverage])],
  };
  if (verification.verified) {
    try {
      if (signature(parsePublishBody({ ...draft, sourceUrl: undefined })) !== signature(post)) {
        verification = { ...verification, verified: false, issues: ['The draft contains punctuation that would be changed during publishing. Edit it before rechecking.'] };
      }
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      verification = { ...verification, verified: false, issues: [error.message] };
    }
  }
  return verification;
}
