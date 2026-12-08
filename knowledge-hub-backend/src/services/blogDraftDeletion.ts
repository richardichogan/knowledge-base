import type { Pool, PoolClient } from 'pg';
import { BLOG_SPECIALIST, lockBlogSubject } from './blogJobs.js';
import { contentSignature, record } from '../agents/workforce/contracts.js';
import { lockAssignment, transitionAssignment, workforceTransaction } from '../agents/workforce/store.js';
import { ConflictError, NotFoundError, ValidationError } from '../types/errors.js';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

interface DraftRow {
  id: string;
  assignment_id: string | null;
  owner_id: string | null;
  subject_type: string;
  subject_id: string;
  input: Record<string, unknown>;
  result: { data?: Record<string, unknown> } | null;
}

export interface BlogDeletionPreview {
  version: string;
  linkedRechecks: number;
}

export interface BlogDeletionReceipt {
  deletedJobIds: string[];
  assignmentIds: string[];
}

function validId(value: string, label: string): void {
  if (!UUID.test(value)) throw new ValidationError(`A valid ${label} is required.`);
}

async function root(client: PoolClient, id: string, owner: string): Promise<DraftRow> {
  const found = await client.query<DraftRow>(
    `SELECT j.id,j.assignment_id,a.owner_id,j.subject_type,j.subject_id,j.input,j.result
       FROM agent_jobs j LEFT JOIN agent_assignments a ON a.id=j.assignment_id
      WHERE j.id=$1 AND j.specialist=$2`, [id, BLOG_SPECIALIST],
  );
  const row = found.rows[0];
  if (!row || row.assignment_id && row.owner_id !== owner || row.input['blogDraftDeletedAt']) {
    throw new NotFoundError('Blog draft');
  }
  const checkpoint = row.input['blogCheckpoint'];
  const saved = checkpoint && typeof checkpoint === 'object' && !Array.isArray(checkpoint)
    ? (checkpoint as Record<string, unknown>)['draft'] : undefined;
  if (!saved && !row.result?.data?.['draft']) throw new NotFoundError('Blog draft');
  return row;
}

async function linkedDrafts(client: PoolClient, selected: DraftRow, owner: string, lock: boolean): Promise<DraftRow[]> {
  const result = await client.query<DraftRow>(
    `WITH RECURSIVE links AS (
       SELECT id,CASE WHEN input->>'workforceRecheckSourceJobId' IS NOT NULL
         THEN input->>'workforceRecheckSourceJobId'
         WHEN input->>'mode'='recheck' THEN input->>'sourceJobId' END AS parent
       FROM agent_jobs WHERE specialist=$2 AND subject_type=$3 AND subject_id=$4
     ), linked(id) AS (
       SELECT id FROM links WHERE id=$1
       UNION
       SELECT neighbour.id FROM linked node
         JOIN links current ON current.id=node.id
         JOIN links neighbour ON neighbour.parent=node.id::text OR current.parent=neighbour.id::text
     )
     SELECT j.id,j.assignment_id,a.owner_id,j.subject_type,j.subject_id,j.input,j.result
       FROM linked l JOIN agent_jobs j ON j.id=l.id
       LEFT JOIN agent_assignments a ON a.id=j.assignment_id
      ORDER BY j.id ${lock ? 'FOR UPDATE OF j' : ''}`,
    [selected.id, BLOG_SPECIALIST, selected.subject_type, selected.subject_id],
  );
  if (!result.rows.length || result.rows.some(row => row.input['blogDraftDeletedAt']
    || row.assignment_id && row.owner_id !== owner)) {
    throw new ConflictError('A linked draft is unavailable or belongs to another owner. Nothing was deleted.', 'BLOG_DELETE_CONFLICT');
  }
  return result.rows;
}

function draftSignature(row: DraftRow): string {
  const checkpoint = row.input['blogCheckpoint'];
  const saved = checkpoint && typeof checkpoint === 'object' && !Array.isArray(checkpoint)
    ? (checkpoint as Record<string, unknown>)['draft'] : undefined;
  const draft = record(saved ?? row.result?.data?.['draft'], 'Saved blog draft');
  return JSON.stringify([
    draft['postType'], draft['title'], draft['excerpt'], draft['summary'], draft['content'],
    draft['keyTakeaways'], draft['categories'], draft['tags'],
  ]);
}

function version(rows: DraftRow[]): string {
  return contentSignature(rows.map(row => ({
    id: row.id, input: row.input, result: row.result,
  })));
}

async function snapshot(client: PoolClient, id: string, owner: string, lock: boolean): Promise<DraftRow[]> {
  const initial = await root(client, id, owner);
  await lockBlogSubject(client, initial.subject_type, initial.subject_id);
  let rows = await linkedDrafts(client, await root(client, id, owner), owner, false);
  if (lock) {
    const assignments = [...new Set(rows.flatMap(row => row.assignment_id ? [row.assignment_id] : []))].sort();
    for (const assignmentId of assignments) {
      const assignment = await lockAssignment(client, assignmentId);
      if (assignment.brief.ownerId !== owner || assignment.brief.workflow !== 'manual-blog') {
        throw new NotFoundError('Blog draft');
      }
    }
    rows = await linkedDrafts(client, await root(client, id, owner), owner, true);
  }
  return rows;
}

export async function previewBlogDraftDeletion(
  db: Pool, id: string, owner: string, expectedDraftSignature?: string,
): Promise<BlogDeletionPreview> {
  validId(id, 'blog draft ID');
  if (!owner) throw new ValidationError('The signed-in owner is required.');
  return workforceTransaction(db, async client => {
    const rows = await snapshot(client, id, owner, false);
    const selected = rows.find(row => row.id === id);
    if (!selected) throw new NotFoundError('Blog draft');
    if (expectedDraftSignature !== undefined && draftSignature(selected) !== expectedDraftSignature) {
      throw new ConflictError('The saved draft changed since this editor opened. Reload it before deleting.', 'BLOG_DELETE_CONFLICT');
    }
    return { version: version(rows), linkedRechecks: rows.length - 1 };
  });
}

export async function setBlogDraftEditorPresence(
  db: Pool, id: string, owner: string, editorId: string, open: boolean,
): Promise<void> {
  validId(id, 'blog draft ID');
  validId(editorId, 'editor ID');
  if (!owner) throw new ValidationError('The signed-in owner is required.');
  await workforceTransaction(db, async client => {
    if (!open) {
      await client.query('DELETE FROM blog_draft_editor_presence WHERE job_id=$1 AND editor_id=$2 AND owner_id=$3',
        [id, editorId, owner]);
      return;
    }
    const selected = await root(client, id, owner);
    await lockBlogSubject(client, selected.subject_type, selected.subject_id);
    await root(client, id, owner);
    const saved = await client.query(
      `INSERT INTO blog_draft_editor_presence(job_id,editor_id,owner_id,lease_until)
       VALUES($1,$2,$3,clock_timestamp()+INTERVAL '90 seconds')
       ON CONFLICT(job_id,editor_id) DO UPDATE SET lease_until=EXCLUDED.lease_until
       WHERE blog_draft_editor_presence.owner_id=EXCLUDED.owner_id RETURNING job_id`,
      [id, editorId, owner],
    );
    if (!saved.rowCount) throw new ConflictError('The blog editor could not be registered.', 'BLOG_EDITOR_PRESENCE');
  });
}

export async function deleteBlogDraft(
  db: Pool, id: string, owner: string, expectedVersion: string, editorId?: string,
): Promise<BlogDeletionReceipt> {
  validId(id, 'blog draft ID');
  if (editorId !== undefined) validId(editorId, 'editor ID');
  if (!owner || !expectedVersion) throw new ValidationError('The current deletion preview and signed-in owner are required.');
  return workforceTransaction(db, async client => {
    const rows = await snapshot(client, id, owner, true);
    if (version(rows) !== expectedVersion) {
      throw new ConflictError('The draft or its linked rechecks changed. Review the current deletion preview.', 'BLOG_DELETE_CONFLICT');
    }
    const draftIds = rows.map(row => row.id);
    if (editorId !== undefined) {
      const current = await client.query(
        `SELECT job_id FROM blog_draft_editor_presence WHERE job_id=$1 AND editor_id=$2 AND owner_id=$3
          AND lease_until>clock_timestamp() FOR UPDATE`, [id, editorId, owner],
      );
      if (!current.rowCount) throw new ConflictError('This editor is no longer registered. Reconnect before deleting.', 'BLOG_EDITOR_PRESENCE');
    }
    const editors = await client.query(
      `SELECT job_id FROM blog_draft_editor_presence WHERE job_id=ANY($1::uuid[])
        AND lease_until>clock_timestamp()
        AND ($2::uuid IS NULL OR editor_id<>$2::uuid OR owner_id<>$3) LIMIT 1`,
      [draftIds, editorId ?? null, owner],
    );
    if (editors.rowCount) {
      throw new ConflictError('Another editor is open on this draft or a linked recheck. Close it before deleting.', 'BLOG_EDITOR_OPEN');
    }
    const assignmentIds = [...new Set(rows.flatMap(row => row.assignment_id ? [row.assignment_id] : []))].sort();
    for (const assignmentId of assignmentIds) {
      const assignment = await lockAssignment(client, assignmentId);
      if (assignment.status === 'queued' || assignment.status === 'running' || assignment.status === 'waiting') {
        await transitionAssignment(client, assignment.id, assignment.revision, assignment.status, 'cancelled', {
          readiness: 'blocked', reason: 'The draft was deleted and its background work stopped.',
        });
      } else {
        await client.query("UPDATE agent_assignments SET reason='The draft was deleted.',revision=revision+1 WHERE id=$1", [assignmentId]);
      }
      await client.query(
        "UPDATE agent_assignments SET brief=jsonb_set(brief,'{instruction}',to_jsonb('Draft deleted.'::text)) WHERE id=$1",
        [assignmentId],
      );
    }
    const allJobs = await client.query<{ id: string }>(
      'SELECT id FROM agent_jobs WHERE id=ANY($1::uuid[]) OR assignment_id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',
      [draftIds, assignmentIds],
    );
    const deletedJobIds = allJobs.rows.map(row => row.id);
    await client.query("SELECT set_config('athena.blog_delete','on',true)");
    await client.query(
      `UPDATE agent_jobs SET
        input=jsonb_build_object('blogDraftDeletedAt',clock_timestamp()),
        result=jsonb_build_object('data',jsonb_build_object('deleted',true),'summary','Draft deleted.'),
        status=CASE WHEN status IN ('queued','running') THEN 'failed' ELSE status END,
        error=CASE WHEN status IN ('queued','running') THEN 'The draft was deleted.' ELSE NULL END,
        progress='[]'::jsonb,lease_owner=NULL,lease_until=NULL,acknowledged_at=clock_timestamp(),
        finished_at=COALESCE(finished_at,clock_timestamp()),updated_at=clock_timestamp()
       WHERE id=ANY($1::uuid[])`, [deletedJobIds],
    );
    await client.query('DELETE FROM blog_draft_editor_presence WHERE job_id=ANY($1::uuid[])', [deletedJobIds]);
    await client.query(
      `UPDATE agent_assignment_events SET acknowledged_at=COALESCE(acknowledged_at,clock_timestamp()),
        delivered_at=COALESCE(delivered_at,clock_timestamp())
       WHERE assignment_id=ANY($1::uuid[])`, [assignmentIds],
    );
    const workflows = 'SELECT id FROM ai_workflow_runs WHERE job_id=ANY($1::uuid[])';
    await client.query(`DELETE FROM ai_interactions WHERE workflow_run_id IN (${workflows})`, [deletedJobIds]);
    await client.query(`UPDATE ai_usage_log SET error=NULL WHERE workflow_run_id IN (${workflows})`, [deletedJobIds]);
    await client.query(`DELETE FROM ai_decisions WHERE workflow_run_id IN (${workflows})`, [deletedJobIds]);
    await client.query(`DELETE FROM ai_authored_content WHERE workflow_run_id IN (${workflows})`, [deletedJobIds]);
    return { deletedJobIds, assignmentIds };
  });
}
