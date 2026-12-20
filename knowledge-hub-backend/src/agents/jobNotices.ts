import type { Pool } from 'pg';
import { transaction } from '../db/transaction.js';
import { getSpecialist } from './registry.js';

const NOTICE_BATCH = 10;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

interface NoticeJob {
  id: string;
  specialist: string;
  subject_title: string;
  subject_url: string;
  input: Record<string, unknown>;
  conversation_id: string;
  status: 'done' | 'failed';
  result: Record<string, unknown> | null;
  error: string | null;
}

function notice(job: NoticeJob): string {
  const name = getSpecialist(job.specialist)?.name ?? job.specialist;
  const researchTitle = job.specialist === 'chat-researcher' && typeof job.input['title'] === 'string'
    ? job.input['title'].trim() : '';
  const title = (researchTitle || job.subject_title).replaceAll('[', '').replaceAll(']', '');
  const data = job.result?.['data'];
  const resultUrl = data && typeof data === 'object' && 'url' in data && typeof data.url === 'string'
    ? data.url : job.subject_url;
  const link = resultUrl ? `[${title || 'Open it'}](${resultUrl})` : title;
  const summary = typeof job.result?.['summary'] === 'string' ? job.result['summary'] : '';
  return job.status === 'done'
    ? `${name} has finished${link ? ` on ${link}` : ''}. ${summary}`.trim()
    : `${name} could not finish${link ? ` on ${link}` : ''}. ${job.error ?? ''}`.trim();
}

async function deliverOne(db: Pool, pool: string, attempted: string[], selected: (id: string) => void): Promise<boolean> {
  return transaction(db, async client => {
    const { rows } = await client.query<NoticeJob>(
      `SELECT id,specialist,subject_title,subject_url,input,conversation_id,status,result,error
       FROM agent_jobs WHERE worker_pool=$1 AND assignment_id IS NULL AND chat_notice_status='pending'
         AND requested_by='chat' AND conversation_id IS NOT NULL AND status IN ('done','failed')
         AND (NOT is_step OR status='failed')
         AND NOT (id=ANY($2::uuid[]))
       ORDER BY COALESCE(chat_notice_attempted_at,finished_at),id LIMIT 1 FOR UPDATE SKIP LOCKED`, [pool, attempted]);
    const job = rows[0];
    if (!job) return false;
    selected(job.id);
    const session = UUID.test(job.conversation_id)
      ? await client.query('SELECT id FROM ai_chat_sessions WHERE id=$1 FOR UPDATE', [job.conversation_id]) : undefined;
    if (session?.rowCount) {
      await client.query(
        `INSERT INTO ai_chat_messages(session_id,role,content,persona) VALUES($1,'assistant',$2,'general')`,
        [job.conversation_id, notice(job)]);
      await client.query('UPDATE ai_chat_sessions SET updated_at=clock_timestamp() WHERE id=$1', [job.conversation_id]);
      await client.query("UPDATE agent_jobs SET chat_notice_status='delivered' WHERE id=$1", [job.id]);
    } else {
      console.warn('[agents] Job notice cannot be delivered because the conversation is invalid or no longer exists:', job.id);
      await client.query("UPDATE agent_jobs SET chat_notice_status='conversation-unavailable' WHERE id=$1", [job.id]);
    }
    return true;
  });
}

/** Message and receipt commit together, so retrying cannot duplicate a notice. */
export async function deliverAgentJobNotices(db: Pool, pool: string): Promise<void> {
  const attempted: string[] = [];
  const errors: unknown[] = [];
  for (let count = 0; count < NOTICE_BATCH; count++) {
    let selectedId: string | undefined;
    try {
      if (!await deliverOne(db, pool, attempted, id => { selectedId = id; })) break;
    } catch (error) {
      if (!selectedId) throw error;
      await db.query(`UPDATE agent_jobs SET chat_notice_attempted_at=clock_timestamp()
        WHERE id=$1 AND worker_pool=$2 AND chat_notice_status='pending'`, [selectedId, pool]);
      attempted.push(selectedId);
      errors.push(error);
    }
  }
  if (errors.length) throw errors[0];
}
