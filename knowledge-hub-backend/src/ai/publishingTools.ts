import type { Pool } from 'pg';
import type { LlmToolDefinition } from './foundryClient.js';
import { env } from '../config/env.js';
import { ValidationError } from '../types/errors.js';
import { object, text } from '../jobs/contracts.js';
import { proposeJob } from '../jobs/store.js';
import { feedId, parsePolicy, uuid, PUBLISH_LIMITS } from '../publishing/contracts.js';
import { discardDraft, feeds, holdTopic, listTopics, rejectDraftTopic, releaseTopic, requestRegeneration, topicDetail } from '../publishing/store.js';
import { deletePodcastDraftPost, getPodcastCampaign } from '../publishing/podcastCampaignStore.js';
import type { PodcastTurnState } from './podcastTools.js';
import { listPublishingContent } from '../publishing/content.js';
import { getPublishingPicks, holdColdDrafts, refreshPublishingPicks } from '../publishing/picks.js';
import { refreshSchedule } from '../publishing/schedule.js';
import { editBlueskyReply, readBlueskyReply } from '../publishing/blueskyReplies.js';
import { deliveryColumns } from '../publishing/store.js';
import type { Delivery } from '../publishing/contracts.js';

const CONTENT_PAGE_SIZE = 5;
const CONTENT_PAGE_CHARS = 128_000;
const REPLY_LOG_PAGE_SIZE = 20;
const REPLY_LOG_MAX_OFFSET = 10_000;

export const PUBLISHING_TOOL: LlmToolDefinition = {
  type: 'function', function: {
    name: 'manage_publishing_feeds',
    description: 'Inspect and configure Athena Discover publishing from any chat. Two feeds: bluesky and blog-linkedin. Work with the user on editorial guidance and saved settings. Read first; save produces an exact confirmation card, never silently enables posting. Can hold/reject topics with reasons. Use retry on a held topic whose preparation stopped (read shows the reason in topic.error); it releases the package for re-preparation and never approves anything. Use regenerate on a package whose Blog, LinkedIn or Bluesky draft is stuck in Needs review or Held after failed checks (the draft reason says why): it rewrites each failed draft from its sources and reviews it again, and never approves anything. To reject and remove an entire unapproved draft, use reject_draft only on explicit request after reading the topic and providing every current draft version. Approved, scheduled or attempted posts are protected; the source is retained. One human package approval in the publishing UI approves the exact Blog and LinkedIn versions together. Bluesky can be approved independently, and uses the verified blog URL if available or the original source otherwise; you CANNOT grant approval, reconcile deliveries or send a post. Drafts shows unapproved content at most seven days old; older saved records remain available outside Drafts, and approved schedules are retained. Queues, source evidence, accuracy/voice findings and audit are shared with the UI. There are no daily posting limits; audio/podcast preparation is independent. Today\'s picks: picks returns the three unapproved drafts Athena chose as most worth approving today (chosen each morning at 08:30 UK), each with a one-line reason, plus how many Discover drafts have waited over 7 days; repick chooses again now. Picking never approves anything. hold_cold holds older Discover drafts; their saved records remain outside Drafts. Use hold_cold only when the user explicitly asks in this chat.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['list', 'content', 'read', 'read_hashtag_words', 'save_hashtag_words', 'read_podcast', 'read_reply', 'read_reply_log', 'edit_reply', 'delete_draft', 'delete_podcast_draft', 'save', 'hold', 'reject', 'reject_draft', 'retry', 'regenerate', 'picks', 'repick', 'hold_cold'],
        description: 'Read the central Bluesky hashtag word list with read_hashtag_words; on explicit request use save_hashtag_words with the read revision and complete updated words. This proposes a confirmation, it does not change settings until confirmed. For a Bluesky reply use read_reply with its replyId from content, then edit_reply only on explicit request with that version and full replacement copy. Never approve or send. For an explicit deletion request, read the current topic or podcast campaign first. delete_draft deletes the selected pending Bluesky draft or pending Blog/LinkedIn package; delete_podcast_draft deletes only the selected unapproved campaign post. Both preserve approved posts and source content.' },
      offset: { type: 'integer', description: 'For content or read_reply_log: zero-based offset. The reply log includes saved text and delivery outcomes, with the latest language reviews.' },
      id: { type: 'string', description: 'Feed ID bluesky|blog-linkedin for save; topic UUID for read/hold/reject/retry.' },
      draftId: { type: 'string', description: 'Reply UUID from replyId for read_reply/edit_reply; Discover draft UUID for delete_draft, or podcast post UUID for delete_podcast_draft.' },
      noteId: { type: 'string', description: 'Podcast campaign note UUID for read_podcast or delete_podcast_draft.' },
      revision: { type: 'integer' }, enabled: { type: 'boolean' },
      words: { type: 'array', items: { type: 'string' }, description: 'Complete central Bluesky hashtag word list for save_hashtag_words; single words without #, matched with this capitalisation.' },
      copy: { type: 'string', description: 'For edit_reply: complete replacement reply text, only on explicit request after reading its current revision. Never approves or publishes.' },
      policy: { type: 'object', description: 'Complete existing policy with requested edits: timezone, startHour, endHour, days:[0 Sunday..6], guidance. Retain unspecified legacy fields; expiryHours is ignored for scheduling and delivery.', additionalProperties: true },
      reason: { type: 'string' },
      versions: { type: 'object', description: 'For reject_draft: every saved draft ID mapped to its current version from read.', additionalProperties: { type: 'integer' } },
    }, required: ['action'] },
  },
};
export async function executePublishingTool(db: Pool, args: Record<string, unknown>, sessionId?: string,
  access: { state?: PodcastTurnState; readOnly?: boolean; excludedIds?: ReadonlySet<string>; exclusionsFailed?: boolean; strictProjectId?: string | null } = {}): Promise<unknown> {
  if (args.action === 'read_reply_log') {
    if (access.exclusionsFailed || access.strictProjectId || (access.excludedIds?.size ?? 0) > 0) {
      throw new ValidationError('Bluesky replies are unavailable in this restricted conversation.');
    }
    const offset = args.offset ?? 0;
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > REPLY_LOG_MAX_OFFSET) {
      throw new ValidationError('Use a valid reply log offset.');
    }
    const replies = await db.query(`SELECT d.id,d.kind,d.source_author_handle AS "sourceAuthor",d.source_text AS "sourceText",
        d.copy,d.auto_reply AS automatic,p.status,p.error,p.receipt,p.published_at AS "publishedAt"
      FROM bluesky_reply_drafts d JOIN publishing_deliveries p
        ON p.identity='bluesky-reply:' || d.id::text AND p.destination='bluesky'
      ORDER BY COALESCE(p.published_at,p.attempted_at) DESC NULLS LAST,d.id LIMIT 20 OFFSET $1`, [offset]);
    const reviews = await db.query(`SELECT event,detail,created_at AS "createdAt" FROM publishing_events
      WHERE event IN ('bluesky-reply-language-reviewed','bluesky-reply-language-review-failed')
      ORDER BY created_at DESC LIMIT 5`);
    return { replies: replies.rows, nextOffset: replies.rows.length === REPLY_LOG_PAGE_SIZE ? offset + REPLY_LOG_PAGE_SIZE : null, reviews: reviews.rows };
  }
  if (args.action === 'content') {
    const offset = args.offset ?? 0;
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new ValidationError('Use a nonnegative publishing content offset.');
    const all = (await listPublishingContent(db)).filter(entry =>
      !('replyId' in entry) || (!access.exclusionsFailed && !access.strictProjectId && !(access.excludedIds?.size)));
    const entries = [];
    let size = 0;
    for (const entry of all.slice(offset, offset + CONTENT_PAGE_SIZE)) {
      const length = JSON.stringify(entry).length;
      if (size + length > CONTENT_PAGE_CHARS) break;
      entries.push(entry); size += length;
    }
    if (!entries.length && offset < all.length) throw new ValidationError('This entry exceeds the paged content limit. Retrieve the identified campaign or managed job through its existing read tool.');
    return { entries, total: all.length, nextOffset: offset + entries.length < all.length ? offset + entries.length : null,
      access: 'These are actual saved entries. Read Discover topics for full editorial copy/evidence, podcast campaigns for current review and artwork, and managed jobs for complete source bodies, approvals and delivery receipts. Displaying a draft never authorises publication.' };
  }
  if (args.action === 'list') return {
    feeds: await feeds(db), topics: await listTopics(db, 0, true), reviewUrl: '/discover?publishing=1',
    selectionPolicy: `This list is the finished, reviewed shortlist. The content action exposes unfinished drafts and posts sent for scheduling, including actual blockers. Microsoft-first, newest relevant evidence first. At most ${PUBLISH_LIMITS.draftShortlist} shortlist entries; blog/social packages count as one entry. Sending a Discover post for scheduling is its authorization; do not ask for it again. Existing assigned times are preserved, and saved user edits retain authorization without representing them as independently reviewed. Spacing is preferred, not a delivery blocker. Explicit holds and real delivery outcomes remain authoritative. Non-Microsoft stories need an exceptional, explicit audience-relevance rationale.`,
  };
  if (args.action === 'read_hashtag_words' || args.action === 'save_hashtag_words') {
    if (access.exclusionsFailed || access.strictProjectId || (access.excludedIds?.size ?? 0) > 0) {
      throw new ValidationError('Global Bluesky settings are unavailable in this restricted conversation.');
    }
    const current = (await feeds(db)).find(feed => feed.id === 'bluesky');
    if (!current || !Array.isArray(current.policy.hashtagWords)) throw new ValidationError('The Bluesky hashtag word list is unavailable.');
    if (args.action === 'read_hashtag_words') {
      if (access.state) access.state.readBlueskyHashtagRevision = current.revision;
      return { words: current.policy.hashtagWords, revision: current.revision };
    }
    if (access.readOnly || !sessionId || !access.state || access.state.readBlueskyHashtagRevision !== args.revision
      || current.revision !== args.revision) {
      throw new ValidationError('Read the current list in an editable saved chat before proposing changes.');
    }
    if (!Array.isArray(args.words)) throw new ValidationError('Provide the complete Bluesky hashtag word list.');
    const policy = parsePolicy({ ...current.policy, hashtagWords: args.words });
    const proposal = await proposeJob(db, sessionId, { operation: 'feed-settings', id: current.id,
      revision: current.revision, enabled: current.enabled, policy });
    delete access.state.readBlueskyHashtagRevision;
    return proposal;
  }
  if (args.action === 'read') {
    const id = uuid(args.id);
    const topic = await topicDetail(db, id);
    if (access.state) access.state.readPublishingTopicId = id;
    return topic;
  }
  if (args.action === 'read_reply' || args.action === 'edit_reply') {
    if (access.exclusionsFailed || access.strictProjectId || (access.excludedIds?.size ?? 0) > 0) {
      throw new ValidationError('Bluesky replies are unavailable in this restricted conversation.');
    }
    const id = uuid(args.draftId);
    if (args.action === 'read_reply') {
      const reply = await readBlueskyReply(db, id);
      const delivery = (await db.query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries
        WHERE identity=$1 AND destination='bluesky'`, [`bluesky-reply:${id}`])).rows[0] ?? null;
      if (access.state) { access.state.readBlueskyReplyId = id; access.state.readBlueskyReplyVersion = reply.version; }
      return { reply, delivery };
    }
    if (access.readOnly || !access.state || access.state.readBlueskyReplyId !== id
      || access.state.readBlueskyReplyVersion !== args.revision) {
      throw new ValidationError('Read the current reply in an editable turn before changing it.');
    }
    await editBlueskyReply(db, id, args.revision, args.copy, `chat:${sessionId ?? 'unsaved'}`);
    access.state.publishingChanged = true;
    access.state.changed = true;
    delete access.state.readBlueskyReplyVersion;
    return { saved: true, id, approved: false };
  }
  if (args.action === 'read_podcast' || args.action === 'delete_podcast_draft') {
    const noteId = uuid(args.noteId);
    if (access.exclusionsFailed || access.excludedIds?.has(noteId)) throw new ValidationError('This campaign is unavailable in the current conversation scope.');
    if ((access.excludedIds?.size ?? 0) > 0) {
      const owner = (await db.query<{ note_id: string }>('SELECT note_id FROM podcast_episodes WHERE show_notes_note_id=$1', [noteId])).rows[0];
      if (owner && access.excludedIds?.has(owner.note_id)) throw new ValidationError('This campaign is unavailable in the current conversation scope.');
    }
    if (access.strictProjectId && !(await db.query("SELECT id FROM notes WHERE id=$1 AND project_id=$2 AND status='active'", [noteId, access.strictProjectId])).rowCount) {
      throw new ValidationError('This campaign is outside the enforced workstream scope.');
    }
    if (args.action === 'read_podcast') {
      const campaign = await getPodcastCampaign(db, noteId);
      const offset = args.offset ?? 0;
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > (campaign.plan?.posts.length ?? 0)) throw new ValidationError('Use a valid post offset.');
      const posts: NonNullable<typeof campaign.plan>['posts'] = [];
      let size = 0;
      for (const post of (campaign.plan?.posts ?? []).slice(offset, offset + CONTENT_PAGE_SIZE)) {
        const length = JSON.stringify(post).length;
        if (size + length > CONTENT_PAGE_CHARS) break;
        posts.push(post); size += length;
      }
      if (!posts.length && offset < (campaign.plan?.posts.length ?? 0)) throw new ValidationError('This post exceeds the full-content read limit.');
      if (access.state) {
        if (access.state.readCampaignNoteId !== noteId || access.state.readCampaignRevision !== campaign.revision) access.state.readCampaignPostIds = new Set();
        access.state.readCampaignNoteId = noteId; access.state.readCampaignRevision = campaign.revision;
        for (const post of posts) access.state.readCampaignPostIds?.add(post.id);
      }
      return { ...campaign, plan: campaign.plan ? { ...campaign.plan, posts } : null,
        totalPosts: campaign.plan?.posts.length ?? 0,
        nextOffset: offset + posts.length < (campaign.plan?.posts.length ?? 0) ? offset + posts.length : null };
    }
    const postId = uuid(args.draftId);
    if (access.readOnly || !access.state || access.state.readCampaignNoteId !== noteId || access.state.readCampaignRevision !== args.revision
      || !access.state.readCampaignPostIds?.has(postId)) throw new ValidationError('Read the current campaign and selected post in an editable turn before deleting it.');
    const saved = await deletePodcastDraftPost(db, noteId, args.revision, postId, `chat:${sessionId ?? 'unsaved'}`);
    access.state.publishingChanged = true; access.state.changed = true;
    delete access.state.readCampaignRevision;
    return { deleted: true, noteId, postId, revision: saved.revision, sourceRetained: true };
  }
  if (args.action === 'picks') return (await getPublishingPicks(db)) ?? { picks: [], note: 'No picks have been chosen yet; use repick.' };
  if (args.action === 'repick') { await refreshPublishingPicks(db, 'athena'); return getPublishingPicks(db); }
  if (env.NODE_ENV !== 'production' && !env.isDevelopment) throw new ValidationError('Publishing changes require an application server.');
  if (args.action === 'save') {
    if (!sessionId) throw new ValidationError('Save this chat before proposing feed settings.');
    const id = feedId(args.id);
    const current = (await feeds(db)).find(f => f.id === id)!;
    if (args.revision !== current.revision || typeof args.enabled !== 'boolean') throw new ValidationError('Read the current feed revision and provide an explicit automation setting.');
    return proposeJob(db, sessionId, { operation: 'feed-settings', id, revision: current.revision, enabled: args.enabled, policy: parsePolicy(args.policy) });
  }
  if (args.action === 'hold_cold') {
    const result = await holdColdDrafts(db, `chat:${sessionId ?? 'unsaved'}`);
    await refreshSchedule(db);
    return { ...result, recoverable: 'Held drafts remain in Publishing > Drafts and can be resumed.' };
  }
  if (args.action === 'reject_draft') {
    await rejectDraftTopic(db, uuid(args.id), object(args.versions), `chat:${sessionId ?? 'unsaved'}`);
    return { rejected: true, sourceRetained: true };
  }
  if (args.action === 'delete_draft') {
    const topicId = uuid(args.id);
    if (access.readOnly || access.exclusionsFailed || access.strictProjectId || (access.excludedIds?.size ?? 0) > 0) {
      throw new ValidationError('Draft deletion is unavailable in this restricted conversation.');
    }
    if (!access.state || access.state.readPublishingTopicId !== topicId) throw new ValidationError('Read the current topic before deleting its selected draft.');
    const draftId = uuid(args.draftId);
    if (!(await db.query('SELECT id FROM publishing_drafts WHERE id=$1 AND topic_id=$2', [draftId, topicId])).rowCount) {
      throw new ValidationError('The selected draft is not part of this topic.');
    }
    await discardDraft(db, draftId, object(args.versions), `chat:${sessionId ?? 'unsaved'}`);
    access.state.publishingChanged = true;
    delete access.state.readPublishingTopicId;
    return { deleted: true, sourceRetained: true };
  }
  if (args.action === 'retry') {
    if (!await releaseTopic(db, uuid(args.id), `chat:${sessionId ?? 'unsaved'}`)) throw new ValidationError('Only a held package with no assigned slots, delivery attempts or rejected copies can be retried. Passed reviews and approvals are retained.');
    return { retried: true };
  }
  if (args.action === 'regenerate') {
    if (!await requestRegeneration(db, uuid(args.id), `chat:${sessionId ?? 'unsaved'}`)) throw new ValidationError('Only unfinished, unapproved copies in a package without assigned slots or delivery attempts can be rewritten. Passed and approved copies are retained.');
    return { regenerating: true, note: 'The review worker rewrites only unfinished, unapproved copies. Passed reviews and approved copy are retained; nothing is approved or sent.' };
  }
  if (args.action === 'hold' || args.action === 'reject') {
    await holdTopic(db, uuid(args.id), args.action === 'reject', `chat:${sessionId ?? 'unsaved'}`, text(args.reason, 'editorial reason', PUBLISH_LIMITS.maxGuidance));
    return { saved: true };
  }
  throw new ValidationError('Unknown publishing action.');
}
