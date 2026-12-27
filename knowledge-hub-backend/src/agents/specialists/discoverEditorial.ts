import { randomUUID } from 'node:crypto';
import { registerSpecialist } from '../registry.js';
import { ConflictError, ValidationError } from '../../types/errors.js';
import { assessTopic, editorialServices, readSources, reviewDraft } from '../../publishing/editorial.js';
import { draftColumns, event, holdTopic, topicColumns, writtenPublishingSourcesSql } from '../../publishing/store.js';
import { EDITORIAL_SPECIALIST, recoverInterruptedAssessments } from '../../publishing/editorialQueue.js';
import { refreshPublishingDrafts } from '../../publishing/refresh.js';
import type { Draft, Topic } from '../../publishing/contracts.js';
import { rethrowAssignmentControl } from '../workforce/modelBudget.js';

registerSpecialist({
  id: EDITORIAL_SPECIALIST,
  name: 'Discover editorial',
  description: 'Background preparation and review of publishing topics.',
  subjectType: 'publishing-topic',
  resolveSubject: async () => { throw new ValidationError('Use the publishing controls to request editorial work.'); },
  run: async ({ db, subjectId, input, signal, progress }) => {
    if (input['kind'] === 'refresh') {
      const actor = typeof input['actor'] === 'string' ? input['actor'] : 'publishing';
      progress('Preparing the publishing shortlist.');
      const result = await refreshPublishingDrafts(db, editorialServices, actor);
      signal.throwIfAborted();
      if (result.failedTopics) throw new Error(`${result.failedTopics.toString()} topic(s) failed during the refresh; saved work is retained. See Publishing Audit.`);
      return {
        data: { ...result },
        summary: `Assessed ${result.assessedTopics.toString()} topics and reviewed ${result.reviewedDrafts.toString()} drafts.`,
      };
    }
    if (input['kind'] !== 'topic') throw new ValidationError('Unknown editorial work request.');
    const lock = await db.connect();
    let acquired = false;
    try {
      acquired = (await lock.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock(hashtext('athena-discover-publishing')) AS locked")).rows[0]?.locked === true;
      if (!acquired) return {
        data: { topicId: subjectId }, summary: 'Waiting for other publishing work to finish.', continueAfterMs: 5_000,
      };
      signal.throwIfAborted();
      await recoverInterruptedAssessments(db, subjectId);
      const editors = await db.query('SELECT 1 FROM publishing_editor_presence WHERE topic_id=$1 LIMIT 1', [subjectId]);
      if (editors.rowCount) return {
        data: { topicId: subjectId }, summary: 'Waiting for the publishing editor to close.', continueAfterMs: 10_000,
      };
      const lease = randomUUID();
      const topic = (await db.query<Topic>(`UPDATE publishing_topics SET state='assessing',lease=$2,
        lease_until=NOW()+INTERVAL '15 minutes' WHERE id=$1 AND state='pending'
        AND NOT EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=$1)
        AND ${writtenPublishingSourcesSql('publishing_topics.id')} RETURNING ${topicColumns}`, [subjectId, lease])).rows[0];
      if (topic) {
        progress('Preparing the requested topic.');
        await event(db, subjectId, 'editorial-worker', 'preparation-started', {});
        try { await assessTopic(db, topic, editorialServices); }
        catch (error) {
          rethrowAssignmentControl(error);
          if (error instanceof ConflictError && error.code === 'PUBLISHING_EDITOR') throw error;
          await holdTopic(db, subjectId, false, 'editorial-worker', error instanceof Error ? error.message : 'Editorial preparation failed.');
          throw error;
        } finally {
          await db.query(`UPDATE publishing_topics SET lease=NULL,lease_until=NULL,
            state=CASE WHEN state='assessing' THEN CASE WHEN EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=$1)
              THEN 'ready' ELSE 'pending' END ELSE state END WHERE id=$1 AND lease=$2`, [subjectId, lease]);
        }
      }
      signal.throwIfAborted();
      const drafts = (await db.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts
        WHERE topic_id=$1 AND review='pending' AND NOT held AND approval='pending'
        AND ${writtenPublishingSourcesSql('publishing_drafts.topic_id')}
        AND topic_id IN (SELECT id FROM publishing_topics WHERE state='ready')
        ORDER BY CASE destination WHEN 'blog' THEN 0 WHEN 'linkedin' THEN 1 ELSE 2 END`, [subjectId])).rows;
      let reviewed = 0;
      for (const draft of drafts) {
        signal.throwIfAborted();
        const current = (await db.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts
          WHERE id=$1 AND review='pending' AND NOT held AND approval='pending'`, [draft.id])).rows[0];
        if (!current) continue;
        const protectedRows = await db.query(`SELECT s.draft_id FROM publishing_schedule s
          JOIN publishing_drafts d ON d.id=s.draft_id AND d.version=s.version
          WHERE d.topic_id=$1 AND s.scheduled_at IS NOT NULL AND ($2::boolean=FALSE OR d.id=$3)
          UNION ALL SELECT draft_id FROM publishing_deliveries WHERE topic_id=$1 AND ($2::boolean=FALSE OR draft_id=$3)`,
        [subjectId, current.destination === 'bluesky', current.id]);
        if (protectedRows.rowCount) continue;
        if (current.variant === 'blog' && current.destination === 'linkedin') {
          const blog = await db.query("SELECT id FROM publishing_drafts WHERE topic_id=$1 AND destination='blog' AND review='pass'", [subjectId]);
          if (!blog.rowCount) continue;
        }
        progress(`Reviewing ${current.destination} copy.`);
        try {
          await reviewDraft(db, current, await readSources(db, subjectId, editorialServices), editorialServices, true, true);
        } catch (error) {
          rethrowAssignmentControl(error);
          if (error instanceof ConflictError && error.code === 'PUBLISHING_EDITOR') return {
            data: { topicId: subjectId }, summary: 'Waiting for the publishing editor to close.', continueAfterMs: 10_000,
          };
          await holdTopic(db, subjectId, false, 'review-worker', error instanceof Error ? error.message : 'Review failed.');
          throw error;
        }
        reviewed++;
      }
      const state = (await db.query<{ state: string; error: string | null }>(
        'SELECT state,error FROM publishing_topics WHERE id=$1', [subjectId])).rows[0];
      if (state?.state === 'held') return {
        data: { topicId: subjectId, assessed: Boolean(topic), reviewed, state: state.state },
        summary: `Editorial work is held: ${state.error ?? 'see the publishing audit.'}`,
      };
      return {
        data: { topicId: subjectId, assessed: Boolean(topic), reviewed },
        summary: topic || reviewed ? 'Requested editorial work finished; see the topic for its current review status.'
          : 'No eligible editorial work remained; the topic may have changed or been protected.',
      };
    } finally {
      try { if (acquired) await lock.query("SELECT pg_advisory_unlock(hashtext('athena-discover-publishing'))"); }
      finally { lock.release(); }
    }
  },
});
