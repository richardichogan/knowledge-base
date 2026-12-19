import type { Pool } from 'pg';
import { generateLinkedInDraft, generateShortSocialDraft, sourceUrl, type LinkedInDraft, type LinkedInSource } from '../ai/linkedInDraft.js';
import { hasDraftableSource, readArticle } from '../ai/sourceReader.js';
import { effectiveOperationalGuidance } from '../ai/operationalGuidance.js';
import { recordBlogDelivery } from '../ai/aiWorkflow.js';
import { sendToBlog, type BlogPublishBody, type BlogSendResult } from './blogPublisher.js';
import { recordBlogOverride, withVerifiedBlogPublication } from './blogJobs.js';
import { ConflictError, NotFoundError } from '../types/errors.js';
import { BlueskyPostUnconfirmedError, postToBluesky, type BlueskyPostResult } from '../integrations/social/bluesky.js';
import { LinkedInPostUnconfirmedError, postToLinkedIn, type LinkedInPostResult } from '../integrations/social/linkedin.js';
import { deliver, destinationAccount, PublicationUnconfirmed } from '../publishing/delivery.js';

type DiscoverDraftSource = LinkedInSource & {
  bluesky_post_url: string | null; linkedin_post_url: string | null; linkedin_post_status: string | null;
};

export type DiscoverSocialDraft =
  | { kind: 'not-found' }
  | { kind: 'no-source' }
  | { kind: 'drafted'; draft: LinkedInDraft; source: DiscoverDraftSource };

export async function draftDiscoverSocialPost(db: Pool, id: string, format: 'linkedin' | 'short'): Promise<DiscoverSocialDraft> {
  const { rows } = await db.query<DiscoverDraftSource>(
    `SELECT title, body, source, url, metadata->'blueskyPost'->>'url' AS bluesky_post_url,
       metadata->'linkedinPost'->>'url' AS linkedin_post_url,
       metadata->'linkedinPost'->>'status' AS linkedin_post_status
     FROM content_items WHERE id = $1 AND source IN ('email', 'discovered-article')`,
    [id],
  );
  const source = rows[0];
  if (!source) return { kind: 'not-found' };
  const readableSource = source.source === 'discovered-article' && source.url
    ? await readArticle(source.url, source.title).then(article => ({ ...source, title: article.title, body: article.text, url: article.finalUrl,
      ...(article.roadmapItemId ? { roadmapItemId: article.roadmapItemId } : {}) }))
    : source;
  if (!hasDraftableSource(readableSource)) return { kind: 'no-source' };
  const draft = await (format === 'short'
    ? generateShortSocialDraft(readableSource, undefined, await effectiveOperationalGuidance(db, 'short-social-drafting'))
    : generateLinkedInDraft(readableSource));
  return { kind: 'drafted', draft, source };
}

export async function postDiscoverToLinkedIn(
  db: Pool, id: string, copy: string, memberId: string,
): Promise<LinkedInPostResult & { warning?: string }> {
  const { rows } = await db.query<{ title: string; url: string | null }>(
    `UPDATE content_items
       SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('linkedinPost', jsonb_build_object('status', 'posting', 'claimedAt', NOW(), 'ledgerManaged', TRUE))
     WHERE id = $1 AND source = 'discovered-article' AND metadata->'linkedinPost' IS NULL
     RETURNING title, url`, [id],
  );
  const item = rows[0];
  if (!item) {
    const existing = await db.query<{ post_url: string | null; status: string | null }>(
      `SELECT metadata->'linkedinPost'->>'url' AS post_url, metadata->'linkedinPost'->>'status' AS status
       FROM content_items WHERE id = $1 AND source = 'discovered-article'`, [id],
    );
    const state = existing.rows[0];
    if (!state) throw new NotFoundError('Discover article');
    if (state.post_url) throw new ConflictError(`This article is already on LinkedIn: ${state.post_url}`, 'LINKEDIN_ALREADY_POSTED');
    throw new ConflictError(
      'An earlier LinkedIn post for this article is in progress or may have gone out. Check your LinkedIn profile; Athena will not send it again.',
      'LINKEDIN_POST_IN_PROGRESS',
    );
  }
  let posted;
  try {
    const link = sourceUrl(item.url);
    posted = await deliver(db, 'linkedin', memberId, { identity: `discover:${id}`, independentSchedule: true },
      () => postToLinkedIn(copy, link ? { url: link, title: item.title } : null, memberId));
  } catch (err) {
    try {
      if (err instanceof LinkedInPostUnconfirmedError || err instanceof PublicationUnconfirmed) {
        await db.query(
          `UPDATE content_items SET metadata = jsonb_set(metadata, '{linkedinPost,status}', '"unconfirmed"')
           WHERE id = $1 AND metadata->'linkedinPost'->>'status' = 'posting'`, [id],
        );
      } else {
        await db.query(
          `UPDATE content_items SET metadata = metadata - 'linkedinPost'
           WHERE id = $1 AND metadata->'linkedinPost'->>'status' = 'posting'`, [id],
        );
      }
    } catch (claimError) {
      console.error('[linkedin] Could not update the post claim; the existing claim still blocks retries:', claimError);
    }
    throw err;
  }
  let warning: string | undefined;
  try {
    const recorded = await db.query(
      `UPDATE content_items SET workflow_state = 'published',
         metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('linkedinPost', jsonb_build_object('status', 'posted', 'url', $2::text, 'urn', $3::text, 'postedAt', NOW()))
       WHERE id = $1 AND metadata->'linkedinPost'->>'status' = 'posting' RETURNING id`,
      [id, posted.url, posted.urn],
    );
    if (recorded.rows.length !== 1) throw new Error('The published article was not updated.');
  } catch (recordError) {
    console.error(`[linkedin] Posted ${posted.url} but could not record it on ${id}:`, recordError);
    warning = 'Posted to LinkedIn, but Athena could not record the post or move the article to Published. Do not post it again; use the LinkedIn link to check it.';
  }
  return { ...posted, ...(warning !== undefined && { warning }) };
}

// Posts the reviewed quick-social copy plus the original article link to Bluesky, then files the article as Published.
export async function postDiscoverToBluesky(db: Pool, id: string, copy: string): Promise<BlueskyPostResult> {
  // Atomic claim: only one request can move the article from "never posted" to "posting".
  const { rows } = await db.query<{ title: string; body: string; url: string | null }>(
    `UPDATE content_items
       SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('blueskyPost', jsonb_build_object('status', 'posting', 'claimedAt', NOW(), 'ledgerManaged', TRUE))
     WHERE id = $1 AND source = 'discovered-article' AND metadata->'blueskyPost' IS NULL
     RETURNING title, body, url`, [id],
  );
  const item = rows[0];
  if (!item) {
    const existing = await db.query<{ post_url: string | null; status: string | null }>(
      `SELECT metadata->'blueskyPost'->>'url' AS post_url, metadata->'blueskyPost'->>'status' AS status
       FROM content_items WHERE id = $1 AND source = 'discovered-article'`, [id],
    );
    const state = existing.rows[0];
    if (!state) throw new NotFoundError('Discover article');
    if (state.post_url) throw new ConflictError(`This article is already on Bluesky: ${state.post_url}`, 'BLUESKY_ALREADY_POSTED');
    throw new ConflictError(
      state.status === 'unconfirmed'
        ? 'An earlier Bluesky post for this article may have gone out. Check your Bluesky profile; it will not be posted again from here.'
        : 'This article is already being posted to Bluesky.',
      'BLUESKY_POST_IN_PROGRESS',
    );
  }

  const link = sourceUrl(item.url);
  const description = item.body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  let posted;
  try {
    posted = await deliver(db, 'bluesky', destinationAccount('bluesky'), { identity: `discover:${id}`, independentSchedule: true },
      () => postToBluesky(copy, link ? { url: link, title: item.title, description } : null));
  } catch (err) {
    // Release the claim only when nothing could have been published; otherwise keep it so a retry cannot duplicate.
    await (err instanceof BlueskyPostUnconfirmedError || err instanceof PublicationUnconfirmed
      ? db.query(
        `UPDATE content_items SET metadata = jsonb_set(metadata, '{blueskyPost,status}', '"unconfirmed"')
         WHERE id = $1 AND metadata->'blueskyPost'->>'status' = 'posting'`, [id],
      )
      : db.query(
        `UPDATE content_items SET metadata = metadata - 'blueskyPost'
         WHERE id = $1 AND metadata->'blueskyPost'->>'status' = 'posting'`, [id],
      )).catch((releaseErr: unknown) => { console.error('[bluesky] could not update the post claim:', releaseErr); });
    throw err;
  }
  try {
    await db.query(
      `UPDATE content_items SET workflow_state = 'published',
         metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('blueskyPost', jsonb_build_object('status', 'posted', 'url', $2::text, 'uri', $3::text, 'postedAt', NOW()))
       WHERE id = $1`,
      [id, posted.url, posted.uri],
    );
  } catch (recordErr) {
    // The post is live and the "posting" claim still blocks a repeat, so report success rather than invite a retry.
    console.error(`[bluesky] posted ${posted.url} but could not record it on ${id}:`, recordErr);
  }
  return posted;
}

export async function publishDiscoverBlogPost(
  db: Pool, id: string, post: BlogPublishBody, jobId: unknown, userId: string | undefined, publishWithOpenFindings: boolean,
): Promise<BlogSendResult> {
  const item = await db.query(`SELECT id FROM content_items WHERE id=$1 AND source IN ('email','discovered-article')`, [id]);
  if (item.rows.length === 0) throw new NotFoundError('Discover item');
  // The user may publish their own draft with findings open; the editor has already named them and the user confirmed.
  let overridden = false;
  const override = publishWithOpenFindings
    ? { used: (): void => { overridden = true; } } : undefined;
  const sent = await withVerifiedBlogPublication(db, jobId, `discover:${id.toLowerCase()}`, post,
    userId, () => sendToBlog(post), override);
  if (sent.payload.success && typeof jobId === 'string') await recordBlogDelivery(db, jobId, post.status, sent.postId);
  if (sent.payload.success && overridden && typeof jobId === 'string') await recordBlogOverride(db, jobId);
  if (sent.payload.success && post.status === 'published') {
    await db.query(`UPDATE content_items SET workflow_state='published',
      metadata=COALESCE(metadata,'{}'::jsonb) || jsonb_build_object('blogPost', jsonb_build_object('status','posted'))
      WHERE id=$1 AND source='discovered-article'`, [id]);
  }
  return sent;
}
