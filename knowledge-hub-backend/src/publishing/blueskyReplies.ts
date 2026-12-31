import { AtpAgent, AppBskyFeedPost } from '@atproto/api';
import type { Pool } from 'pg';
import { getFoundryClient } from '../ai/foundryClient.js';
import { effectiveOperationalGuidance } from '../ai/operationalGuidance.js';
import { env } from '../config/env.js';
import { composeBlueskyText, replyToBluesky } from '../integrations/social/bluesky.js';
import { object } from '../jobs/contracts.js';
import { ConflictError, NotFoundError, ValidationError } from '../types/errors.js';
import { deliver, destinationAccount, PublicationDeferred } from './delivery.js';
import { requestEditorialJson } from './editorial.js';
import { createStructuredDraft, reviewContentDraft } from '../agents/workforce/contentDraft.js';
import { event, feeds, transaction, deliveryColumns } from './store.js';
import type { Delivery } from './contracts.js';
import { MS_PER_MINUTE } from '../config/constants.js';

const REPLY_SELECTION = { tokens: 1200, maxPosts: 2 };

export interface BlueskyReplyDraft {
  id: string; accountDid: string; sourceUri: string; sourceCid: string;
  rootUri: string; rootCid: string; sourceAuthorDid: string; sourceAuthorHandle: string;
  sourceText: string; sourceRecord: unknown; sourceContext: unknown; sourceCreatedAt: string;
  kind: 'reply' | 'discovery'; copy: string | null; version: number;
  autoReply: boolean; regenerateForAuto: boolean;
  status: 'preparing' | 'draft' | 'approved' | 'rejected' | 'sent';
  error: string | null; createdAt: string;
}

const columns = `id,account_did AS "accountDid",source_uri AS "sourceUri",source_cid AS "sourceCid",
  root_uri AS "rootUri",root_cid AS "rootCid",source_author_did AS "sourceAuthorDid",
  source_author_handle AS "sourceAuthorHandle",source_text AS "sourceText",source_record AS "sourceRecord",source_context AS "sourceContext",
  source_created_at::text AS "sourceCreatedAt",kind,copy,version,status,error,
  auto_reply AS "autoReply",regenerate_for_auto AS "regenerateForAuto",created_at::text AS "createdAt"`;

async function login(): Promise<AtpAgent> {
  if (!env.BLUESKY_IDENTIFIER || !env.BLUESKY_APP_PASSWORD) throw new Error('Bluesky is not connected.');
  const agent = new AtpAgent({ service: env.BLUESKY_SERVICE });
  await agent.login({ identifier: env.BLUESKY_IDENTIFIER, password: env.BLUESKY_APP_PASSWORD });
  if (!agent.session?.did) throw new Error('Bluesky did not return the account identity.');
  return agent;
}

export async function activateBlueskyReplies(db: Pool, startedAt: Date): Promise<void> {
  const agent = await login();
  await db.query(`INSERT INTO bluesky_reply_scans(account_did,activated_at,scanned_through)
    VALUES($1,$2,$2) ON CONFLICT(account_did) DO NOTHING`, [agent.session!.did, startedAt.toISOString()]);
}

/** Re-scan from the last successful boundary; inserts are idempotent if a scan is interrupted. */
export async function collectBlueskyReplies(db: Pool): Promise<void> {
  const lock = await db.connect();
  let acquired = false;
  try {
    acquired = (await lock.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext('bluesky-reply-scan')) AS locked")).rows[0]?.locked === true;
    if (!acquired) return;
    const agent = await login();
    const account = agent.session!.did;
    const scan = (await db.query<{ activatedAt: string; scannedThrough: string }>(
      `SELECT activated_at::text AS "activatedAt",scanned_through::text AS "scannedThrough"
       FROM bluesky_reply_scans WHERE account_did=$1`, [account])).rows[0];
    if (!scan) throw new Error('Bluesky reply collection has not been activated for this account.');
    const boundary = Math.max(Date.parse(scan.activatedAt), Date.parse(scan.scannedThrough) - MS_PER_MINUTE);
    const until = new Date();
    let cursor: string | undefined;
    const cursors = new Set<string>();
    for (;;) {
      const page = await agent.app.bsky.notification.listNotifications({ reasons: ['reply'], limit: 100, ...(cursor ? { cursor } : {}) });
      let older = false;
      for (const notification of page.data.notifications) {
        const indexedAt = Date.parse(notification.indexedAt);
        if (!Number.isFinite(indexedAt)) throw new Error('Bluesky returned a reply without a valid arrival time.');
        if (indexedAt < boundary) { older = true; continue; }
        if (notification.reason !== 'reply' || notification.author.did === account) continue;
        if (!AppBskyFeedPost.isRecord(notification.record) || typeof notification.record.text !== 'string' || !notification.record.reply) {
          throw new Error('Bluesky returned a reply without valid thread references.');
        }
        const reply = object(notification.record.reply);
        const parent = object(reply.parent);
        const root = object(reply.root);
        if (typeof parent.uri !== 'string' || typeof parent.cid !== 'string' || typeof root.uri !== 'string' || typeof root.cid !== 'string') {
          throw new Error('Bluesky returned invalid reply references.');
        }
        if (!parent.uri.startsWith(`at://${account}/app.bsky.feed.post/`)) continue;
        const context = (await agent.app.bsky.feed.getPosts({ uris: [...new Set([parent.uri, root.uri])] })).data.posts;
        if (!context.some(post => post.uri === parent.uri)) throw new Error('The original Bluesky post could not be retrieved.');
        await db.query(`INSERT INTO bluesky_reply_drafts(account_did,source_uri,source_cid,root_uri,root_cid,
          source_author_did,source_author_handle,source_text,source_record,source_context,source_created_at,kind)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'reply') ON CONFLICT(account_did,source_uri) DO NOTHING`,
        [account, notification.uri, notification.cid, root.uri, root.cid, notification.author.did,
          notification.author.handle, notification.record.text, JSON.stringify(notification.record), JSON.stringify(context.map(post => ({
            uri: post.uri, author: post.author.handle, record: post.record,
          }))), notification.indexedAt]);
      }
      if (older || !page.data.cursor) break;
      if (cursors.has(page.data.cursor)) throw new Error('Bluesky returned a repeated notification cursor.');
      cursors.add(page.data.cursor);
      cursor = page.data.cursor;
    }
    await db.query('UPDATE bluesky_reply_scans SET scanned_through=$2 WHERE account_did=$1', [account, until.toISOString()]);
  } finally {
    try { if (acquired) await lock.query("SELECT pg_advisory_unlock(hashtext('bluesky-reply-scan'))"); }
    finally { lock.release(); }
  }
}

export async function prepareBlueskyReplies(db: Pool): Promise<void> {
  const lock = await db.connect();
  let acquired = false;
  try {
    acquired = (await lock.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext('bluesky-reply-preparation')) AS locked")).rows[0]?.locked === true;
    if (!acquired) return;
    const pending = (await db.query<BlueskyReplyDraft>(`SELECT ${columns} FROM bluesky_reply_drafts
      WHERE status='preparing' ORDER BY updated_at,id LIMIT 50`)).rows;
    if (!pending.length) return;
    const [guidance, settings, replyDirection, task, openings] = await Promise.all([effectiveOperationalGuidance(db, 'short-social-drafting'), feeds(db),
      effectiveOperationalGuidance(db, 'bluesky-reply-direction'), effectiveOperationalGuidance(db, 'bluesky-reply-drafting-task'),
      effectiveOperationalGuidance(db, 'bluesky-reply-disallowed-openers')]);
    if (!replyDirection.trim() || !task.trim() || !openings.trim()) throw new Error('Bluesky reply guidance is unavailable.');
    const feed = settings.find(item => item.id === 'bluesky');
    if (!feed) throw new Error('Bluesky publishing settings are unavailable.');
    for (const draft of pending) {
      try {
        const brief = { formats: ['bluesky'] as const, requirements: [replyDirection, task, guidance, feed.policy.guidance].filter(Boolean).join('\n'),
          evidence: { source: draft.sourceRecord, author: draft.sourceAuthorHandle, context: draft.sourceContext }, tokens: 1200,
          schema: { name: 'bluesky_reply_draft', schema: { type: 'object', additionalProperties: false,
            required: ['copy'], properties: { copy: { type: 'string' } } } }, retryOutputLimit: true };
        const result = await createStructuredDraft(brief, { client: getFoundryClient('bluesky-replies'), model: 'bulk' });
        if (typeof result.copy !== 'string') throw new ValidationError('The generated reply did not contain text.');
        const copy = await reviewContentDraft(brief, composeBlueskyText(result.copy, null));
        if (hasDisallowedOpening(copy, openings)) throw new ValidationError('The generated reply starts with a disallowed opening.');
        await db.query(`UPDATE bluesky_reply_drafts SET copy=$2,status=CASE WHEN auto_reply THEN 'approved' ELSE 'draft' END,
          regenerate_for_auto=FALSE,error=NULL,updated_at=NOW() WHERE id=$1 AND version=$3 AND status='preparing'`,
        [draft.id, copy, draft.version]);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Reply preparation failed.';
        await db.query("UPDATE bluesky_reply_drafts SET error=$2,updated_at=NOW() WHERE id=$1 AND status='preparing'", [draft.id, message]);
        console.error('[Bluesky replies] Draft preparation failed:', message);
      }
    }
  } finally {
    try { if (acquired) await lock.query("SELECT pg_advisory_unlock(hashtext('bluesky-reply-preparation'))"); }
    finally { lock.release(); }
  }
}

export async function selectBlueskyDiscoveryReplies(db: Pool, runId: string, accountDid: string, interests: string[]): Promise<void> {
  const already = await db.query("SELECT 1 FROM bluesky_reply_drafts WHERE discovery_run_id=$1 LIMIT 1", [runId]);
  if (already.rowCount) return;
  const posts = (await db.query<{ uri: string; cid: string; authorDid: string; authorHandle: string; text: string; record: unknown; createdAt: string }>(
    `SELECT p.uri,p.cid,p.author_did AS "authorDid",p.author_handle AS "authorHandle",p.text,p.record,p.created_at::text AS "createdAt"
     FROM bluesky_discovery_posts p WHERE p.run_id=$1 AND NOT EXISTS (
       SELECT 1 FROM bluesky_reply_drafts d WHERE d.account_did=$2 AND d.source_uri=p.uri)
     ORDER BY (p.likes+p.replies+p.reposts) DESC,p.created_at DESC LIMIT 100`, [runId, accountDid])).rows;
  if (!posts.length) return;
  const [selectionTask, selectionCriteria] = await Promise.all([
    effectiveOperationalGuidance(db, 'bluesky-reply-selection-task'),
    effectiveOperationalGuidance(db, 'bluesky-reply-discovery-criteria'),
  ]);
  if (!selectionTask.trim() || !selectionCriteria.trim()) throw new Error('Bluesky discovery reply guidance is unavailable.');
  const result = await requestEditorialJson(getFoundryClient('bluesky-discovery'),
    [selectionTask, selectionCriteria].join('\n'),
    { interests, posts }, REPLY_SELECTION.tokens, { name: 'bluesky_reply_selection', schema: {
      type: 'object', additionalProperties: false, required: ['uris'],
      properties: { uris: { type: 'array', items: { type: 'string' } } },
    } });
  if (!Array.isArray(result.uris) || result.uris.length < 1 || result.uris.length > REPLY_SELECTION.maxPosts
    || !result.uris.every(uri => typeof uri === 'string' && posts.some(post => post.uri === uri))
    || new Set(result.uris).size !== result.uris.length) {
    throw new Error('Bluesky discovery returned an invalid reply selection.');
  }
  await transaction(db, async client => {
    for (const uri of result.uris as string[]) {
      const post = posts.find(candidate => candidate.uri === uri)!;
      await client.query(`INSERT INTO bluesky_reply_drafts(account_did,source_uri,source_cid,root_uri,root_cid,
        source_author_did,source_author_handle,source_text,source_record,source_created_at,kind,discovery_run_id)
        VALUES($1,$2,$3,$2,$3,$4,$5,$6,$7,$8,'discovery',$9) ON CONFLICT(account_did,source_uri) DO NOTHING`,
      [accountDid, post.uri, post.cid, post.authorDid, post.authorHandle, post.text, JSON.stringify(post.record), post.createdAt, runId]);
    }
  });
}

function hasDisallowedOpening(copy: string, openings: string): boolean {
  const text = copy.trimStart().replace(/^["'“‘([{]+\s*/u, '').toLocaleLowerCase('en-GB');
  return openings.split('\n').map(value => value.trim().toLocaleLowerCase('en-GB')).filter(Boolean)
    .some(value => text.startsWith(value) && (!text[value.length] || !/[\p{L}\p{N}]/u.test(text[value.length]!)));
}

export async function hasAutomaticBlueskyReplyWork(db: Pool): Promise<boolean> {
  const result = await db.query(`SELECT 1 FROM bluesky_reply_drafts d
    LEFT JOIN publishing_deliveries p ON p.identity='bluesky-reply:' || d.id::text AND p.destination='bluesky'
    WHERE d.kind='reply' AND NOT EXISTS (SELECT 1 FROM bluesky_reply_editors e WHERE e.draft_id=d.id)
      AND ((p.id IS NULL AND (d.status='preparing' OR d.status IN ('draft','approved')))
        OR (d.auto_reply AND d.status='approved' AND
          (p.status='sent' OR (p.status='failed' AND p.next_attempt_at<=NOW()))))
    LIMIT 1`);
  return Boolean(result.rowCount);
}

export async function assertAutomaticBlueskyRepliesSucceeded(db: Pool, startedAt: Date): Promise<void> {
  const result = await db.query<{ error: string }>(`SELECT COALESCE(p.error,d.error,'Reply delivery needs attention.') AS error
    FROM bluesky_reply_drafts d LEFT JOIN publishing_deliveries p
      ON p.identity='bluesky-reply:' || d.id::text AND p.destination='bluesky'
    WHERE d.auto_reply AND ((d.error IS NOT NULL AND d.updated_at >= $1)
      OR (p.status IN ('failed','unconfirmed') AND p.attempted_at >= $1))
    ORDER BY d.updated_at DESC LIMIT 1`, [startedAt.toISOString()]);
  if (result.rows[0]) throw new Error(result.rows[0].error);
}

export async function queueAutomaticBlueskyReplies(db: Pool): Promise<void> {
  const candidates = (await db.query<{ id: string }>(`SELECT d.id FROM bluesky_reply_drafts d
    WHERE d.kind='reply' AND (d.status='preparing' AND NOT d.auto_reply
      OR d.status IN ('draft','approved') AND (d.regenerate_for_auto OR NOT d.auto_reply))
      AND NOT EXISTS (SELECT 1 FROM bluesky_reply_editors e WHERE e.draft_id=d.id)
      AND NOT EXISTS (SELECT 1 FROM publishing_deliveries p
        WHERE p.identity='bluesky-reply:' || d.id::text AND p.destination='bluesky')
    ORDER BY d.updated_at,d.id LIMIT 50`)).rows;
  for (const { id } of candidates) {
    await transaction(db, async client => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('athena-builtin-routine'),hashtext($1))", ['bluesky-auto-replies']);
      const setting = await client.query<{ enabled: boolean }>("SELECT enabled FROM builtin_routine_settings WHERE id='bluesky-auto-replies'");
      if (setting.rows[0]?.enabled === false) return;
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bluesky-reply:${id}`]);
      const current = (await client.query<{ status: string; copy: string | null; version: number }>(
        `SELECT status,copy,version FROM bluesky_reply_drafts WHERE id=$1 AND kind='reply'
         AND (status='preparing' AND NOT auto_reply OR status IN ('draft','approved') AND (regenerate_for_auto OR NOT auto_reply))
         FOR UPDATE`, [id])).rows[0];
      if (!current) return;
      if ((await client.query('SELECT 1 FROM bluesky_reply_editors WHERE draft_id=$1', [id])).rowCount) return;
      if ((await client.query("SELECT 1 FROM publishing_deliveries WHERE identity=$1 AND destination='bluesky'",
        [`bluesky-reply:${id}`])).rowCount) return;
      await client.query(`UPDATE bluesky_reply_drafts SET status='preparing',auto_reply=TRUE,regenerate_for_auto=FALSE,
        version=version+1,error=NULL,updated_at=NOW() WHERE id=$1 AND version=$2`, [id, current.version]);
      await event(client, null, 'publisher', 'bluesky-reply-auto-regeneration', {
        id, previousStatus: current.status, previousVersion: current.version, previousCopy: current.copy,
      });
    });
  }
}

export async function readBlueskyReply(db: Pool, id: string): Promise<BlueskyReplyDraft> {
  const draft = (await db.query<BlueskyReplyDraft>(`SELECT ${columns} FROM bluesky_reply_drafts WHERE id=$1`, [id])).rows[0];
  if (!draft) throw new NotFoundError('Bluesky reply draft');
  return draft;
}

export async function readBlueskyReplyDelivery(db: Pool, id: string): Promise<Delivery | null> {
  return (await db.query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries
      WHERE identity=$1 AND destination='bluesky'`, [`bluesky-reply:${id}`])).rows[0] ?? null;
}

export async function listBlueskyReplies(db: Pool): Promise<Array<BlueskyReplyDraft & { deliveryStatus: string | null; deliveryError: string | null }>> {
  return (await db.query<BlueskyReplyDraft & { deliveryStatus: string | null; deliveryError: string | null }>(
    `SELECT d.*,p.status AS "deliveryStatus",p.error AS "deliveryError"
     FROM (SELECT ${columns} FROM bluesky_reply_drafts WHERE status IN ('preparing','draft','approved')) d
     LEFT JOIN publishing_deliveries p
       ON p.identity='bluesky-reply:' || d.id::text AND p.destination='bluesky'
     ORDER BY d."createdAt" DESC`)).rows;
}

export async function setBlueskyReplyEditor(db: Pool, id: string, version: unknown, editorId: string,
  registrationId: string, actor: string, open: boolean): Promise<void> {
  if (!Number.isSafeInteger(version) || Number(version) < 1 || !actor) throw new ValidationError('A current reply and editor identity are required.');
  await transaction(db, async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bluesky-reply:${id}`]);
    if (open) {
      const current = await client.query("SELECT id FROM bluesky_reply_drafts WHERE id=$1 AND version=$2 AND status='draft' FOR UPDATE", [id, version]);
      if (!current.rowCount) throw new ConflictError('The reply changed. Reload before editing.', 'PUBLISHING_CONFLICT');
      const inserted = await client.query(`INSERT INTO bluesky_reply_editors(draft_id,editor_id,registration_id,owner_id)
        VALUES($1,$2,$3,$4) ON CONFLICT(draft_id,editor_id) DO UPDATE SET registration_id=EXCLUDED.registration_id,opened_at=NOW()
        WHERE bluesky_reply_editors.owner_id=EXCLUDED.owner_id RETURNING draft_id`, [id, editorId, registrationId, actor]);
      if (!inserted.rowCount) throw new ConflictError('The editor could not be registered.', 'PUBLISHING_EDITOR');
    } else {
      await client.query(`DELETE FROM bluesky_reply_editors WHERE draft_id=$1 AND editor_id=$2
        AND registration_id=$3 AND owner_id=$4`, [id, editorId, registrationId, actor]);
    }
  });
}

export async function listBlueskyReplyEditors(db: Pool, id: string, actor: string): Promise<Array<{ editorId: string; registrationId: string }>> {
  return (await db.query<{ editorId: string; registrationId: string }>(`SELECT editor_id AS "editorId",registration_id AS "registrationId"
    FROM bluesky_reply_editors WHERE draft_id=$1 AND owner_id=$2 ORDER BY opened_at`, [id, actor])).rows;
}

export async function releaseBlueskyReplyEditors(db: Pool, id: string, actor: string,
  editors: Array<{ editorId: string; registrationId: string }>): Promise<void> {
  if (!editors.length) throw new ValidationError('Provide the current editor registrations.');
  await transaction(db, async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bluesky-reply:${id}`]);
    for (const editor of editors) await client.query(`DELETE FROM bluesky_reply_editors
      WHERE draft_id=$1 AND owner_id=$2 AND editor_id=$3 AND registration_id=$4`,
    [id, actor, editor.editorId, editor.registrationId]);
  });
}

export async function editBlueskyReply(db: Pool, id: string, version: unknown, copy: unknown, actor: string): Promise<void> {
  if (!Number.isSafeInteger(version) || Number(version) < 1) throw new ValidationError('Provide the current reply version.');
  if (typeof copy !== 'string') throw new ValidationError('Write the reply before saving.');
  const text = composeBlueskyText(copy, null);
  await transaction(db, async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bluesky-reply:${id}`]);
    const editors = await client.query('SELECT 1 FROM bluesky_reply_editors WHERE draft_id=$1', [id]);
    if (editors.rowCount && actor.startsWith('chat:')) throw new ConflictError('An editor is open. Finish editing before Athena changes this reply.', 'PUBLISHING_EDITOR');
    const changed = await client.query(`UPDATE bluesky_reply_drafts SET copy=$3,version=version+1,updated_at=NOW()
      WHERE id=$1 AND version=$2 AND status='draft' RETURNING id`, [id, version, text]);
    if (!changed.rowCount) throw new ConflictError('The reply changed; reload before saving.', 'PUBLISHING_CONFLICT');
    await event(client, null, actor, 'bluesky-reply-edited', { id, version });
  });
}

export async function decideBlueskyReply(db: Pool, id: string, version: unknown, action: 'approve' | 'reject', actor: string): Promise<'sent' | 'paused' | 'rejected'> {
  if (!Number.isSafeInteger(version) || Number(version) < 1) throw new ValidationError('Provide the current reply version.');
  await transaction(db, async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bluesky-reply:${id}`]);
    if ((await client.query('SELECT 1 FROM bluesky_reply_editors WHERE draft_id=$1', [id])).rowCount) {
      throw new ConflictError('Finish editing the reply before deciding.', 'PUBLISHING_EDITOR');
    }
    const changed = await client.query(`UPDATE bluesky_reply_drafts SET status=$3,regenerate_for_auto=FALSE,updated_at=NOW()
      WHERE id=$1 AND version=$2 AND status='draft' AND copy IS NOT NULL RETURNING id`,
    [id, version, action === 'approve' ? 'approved' : 'rejected']);
    if (!changed.rowCount) throw new ConflictError('The reply changed; reload before deciding.', 'PUBLISHING_CONFLICT');
    await event(client, null, actor, `bluesky-reply-${action}d`, { id, version });
  });
  if (action === 'reject') return 'rejected';
  try { await sendBlueskyReply(db, id); }
  catch (error) {
    if (error instanceof PublicationDeferred && error.message === 'Posting automation is off for this feed.') return 'paused';
    throw error;
  }
  return 'sent';
}

export async function sendBlueskyReply(db: Pool, id: string): Promise<void> {
  const draft = await readBlueskyReply(db, id);
  if (draft.status !== 'approved' || !draft.copy) throw new ValidationError('This reply is not approved for sending.');
  const account = destinationAccount('bluesky');
  const receipt = await deliver(db, 'bluesky', account, {
    identity: `bluesky-reply:${id}`, version: draft.version, ...(draft.autoReply ? {} : { feed: 'bluesky' as const }), independentSchedule: true,
    authorize: async client => {
      if (draft.autoReply) {
        await client.query("SELECT pg_advisory_xact_lock(hashtext('athena-builtin-routine'),hashtext($1))", ['bluesky-auto-replies']);
        const setting = await client.query<{ enabled: boolean }>("SELECT enabled FROM builtin_routine_settings WHERE id='bluesky-auto-replies'");
        if (setting.rows[0]?.enabled === false) throw new PublicationDeferred('Automatic Bluesky replies are paused.');
        const openings = await effectiveOperationalGuidance(client, 'bluesky-reply-disallowed-openers');
        if (!openings.trim() || hasDisallowedOpening(draft.copy!, openings)) throw new PublicationDeferred('The reply has a disallowed opening or its opening guidance is unavailable.');
      }
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bluesky-reply:${id}`]);
      const current = await client.query(`SELECT id FROM bluesky_reply_drafts
        WHERE id=$1 AND version=$2 AND status='approved' AND account_did=$3 AND auto_reply=$4
          AND NOT regenerate_for_auto FOR UPDATE`, [id, draft.version, draft.accountDid, draft.autoReply]);
      if (!current.rowCount) throw new ConflictError('Reply approval changed before sending.', 'PUBLISHING_CONFLICT');
      if ((await client.query('SELECT 1 FROM bluesky_reply_editors WHERE draft_id=$1', [id])).rowCount) {
        throw new ConflictError('The reply is being edited.', 'PUBLISHING_EDITOR');
      }
    },
  }, () => replyToBluesky(draft.copy!, {
    root: { uri: draft.rootUri, cid: draft.rootCid }, parent: { uri: draft.sourceUri, cid: draft.sourceCid },
  }, draft.accountDid));
  await db.query("UPDATE bluesky_reply_drafts SET status='sent',error=NULL,updated_at=NOW() WHERE id=$1 AND status='approved'", [id]);
  await event(db, null, 'publisher', 'bluesky-reply-sent', { id, copy: draft.copy, kind: draft.kind, automatic: draft.autoReply, receipt });
}

export async function sendApprovedBlueskyReplies(db: Pool, sendAutomatic = false): Promise<void> {
  const rows = (await db.query<{ id: string }>(`SELECT d.id FROM bluesky_reply_drafts d
    JOIN publishing_feeds f ON f.id='bluesky'
    LEFT JOIN publishing_deliveries p ON p.identity='bluesky-reply:' || d.id::text AND p.destination='bluesky'
    WHERE d.status='approved' AND NOT d.regenerate_for_auto AND ((d.auto_reply AND $1) OR (NOT d.auto_reply AND f.enabled))
      AND (p.id IS NULL OR p.status='sent' OR (p.status='failed' AND p.next_attempt_at<=NOW()))
      ORDER BY d.updated_at LIMIT 20`, [sendAutomatic])).rows;
  for (const row of rows) {
    try { await sendBlueskyReply(db, row.id); }
    catch (error) {
      if (error instanceof PublicationDeferred && error.message === 'The reply has a disallowed opening or its opening guidance is unavailable.') {
        await db.query("UPDATE bluesky_reply_drafts SET error=$2,updated_at=NOW() WHERE id=$1 AND status='approved'", [row.id, error.message]);
      }
      if (!(error instanceof PublicationDeferred && error.message === 'Posting automation is off for this feed.')) {
        console.error('[Bluesky replies] Delivery failed:', error);
      }
    }
  }
}
