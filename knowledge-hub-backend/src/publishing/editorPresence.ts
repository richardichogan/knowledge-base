import type { Pool, PoolClient } from 'pg';
import { ConflictError, ValidationError } from '../types/errors.js';
import { transaction } from './store.js';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function lockPublishingEditors(client: PoolClient, topicId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`publishing-editors:${topicId}`]);
}

export async function setPublishingEditorPresence(db: Pool, draftId: string, version: unknown, editorId: string,
  registrationId: string, ownerId: string, open: boolean): Promise<void> {
  if (![draftId, editorId, registrationId].every(value => UUID.test(value)) || !ownerId || !Number.isInteger(version)) {
    throw new ValidationError('A current draft and editor identity are required.');
  }
  await transaction(db, async client => {
    const target = await client.query<{ topicId: string }>('SELECT topic_id AS "topicId" FROM publishing_drafts WHERE id=$1', [draftId]);
    const topicId = target.rows[0]?.topicId;
    if (!topicId) throw new ValidationError('The publishing draft is unavailable.');
    await lockPublishingEditors(client, topicId);
    if (open) {
      const current = await client.query(`SELECT id FROM publishing_drafts WHERE id=$1 AND version=$2 AND approval<>'rejected' FOR UPDATE`, [draftId, version]);
      if (!current.rowCount) throw new ConflictError('The draft changed. Reload before editing.', 'PUBLISHING_CONFLICT');
      const delivery = await client.query(`SELECT id FROM publishing_deliveries WHERE draft_id=$1
        AND status IN ('sent','sending','unconfirmed')`, [draftId]);
      if (delivery.rowCount) throw new ConflictError('This post has been sent or its delivery is in progress. It cannot be edited.', 'PUBLISHING_CONFLICT');
      const saved = await client.query(`INSERT INTO publishing_editor_presence(topic_id,draft_id,editor_id,registration_id,owner_id)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(draft_id,editor_id) DO UPDATE
        SET registration_id=EXCLUDED.registration_id,opened_at=NOW()
        WHERE publishing_editor_presence.owner_id=EXCLUDED.owner_id RETURNING draft_id`,
      [topicId, draftId, editorId, registrationId, ownerId]);
      if (!saved.rowCount) throw new ConflictError('The editor could not be registered.', 'PUBLISHING_EDITOR');
    } else {
      await client.query(`DELETE FROM publishing_editor_presence WHERE draft_id=$1 AND editor_id=$2
        AND registration_id=$3 AND owner_id=$4`, [draftId, editorId, registrationId, ownerId]);
    }
  });
}

export async function publishingEditorSnapshot(db: Pool, draftId: string, ownerId: string): Promise<Array<{ editorId: string; registrationId: string }>> {
  return (await db.query<{ editorId: string; registrationId: string }>(`SELECT editor_id AS "editorId",registration_id AS "registrationId"
    FROM publishing_editor_presence WHERE draft_id=$1 AND owner_id=$2 ORDER BY opened_at`, [draftId, ownerId])).rows;
}

export async function releasePublishingEditors(db: Pool, draftId: string, ownerId: string,
  snapshot: Array<{ editorId: string; registrationId: string }>): Promise<void> {
  if (!snapshot.length || snapshot.some(item => !UUID.test(item.editorId) || !UUID.test(item.registrationId))) {
    throw new ValidationError('Provide the current editor registrations.');
  }
  await transaction(db, async client => {
    const target = await client.query<{ topicId: string }>('SELECT topic_id AS "topicId" FROM publishing_drafts WHERE id=$1', [draftId]);
    if (!target.rows[0]) throw new ValidationError('The publishing draft is unavailable.');
    await lockPublishingEditors(client, target.rows[0].topicId);
    for (const item of snapshot) await client.query(`DELETE FROM publishing_editor_presence
      WHERE draft_id=$1 AND owner_id=$2 AND editor_id=$3 AND registration_id=$4`,
    [draftId, ownerId, item.editorId, item.registrationId]);
  });
}
