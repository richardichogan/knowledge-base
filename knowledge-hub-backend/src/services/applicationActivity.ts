import type { Pool } from 'pg';
import { canonicalContentSql } from '../db/contentVisibility.js';
import type { ActivityEntry, ActivityGroup } from '../types/activity.js';

export const ACTIVITY_GROUPS = ['Content', 'GitHub', 'GitLab', 'Microsoft 365', 'Notes', 'Athena'] as const;

/** Read existing evidence, not invented backfill or copies in the content index. */
export async function queryApplicationActivity(db: Pool, options: {
  page: number; pageSize: number; groups?: ActivityGroup[]; excludeSources?: string[];
}): Promise<{ items: ActivityEntry[]; total: number }> {
  const result = await db.query<{ items: ActivityEntry[]; total: number }>(`
    WITH note_edit_times AS (
      SELECT v.note_id, v.writing_updated_at AS at FROM note_versions v
      JOIN notes n ON n.id=v.note_id WHERE v.writing_updated_at > n.created_at
      UNION SELECT id, updated_at FROM notes WHERE updated_at > created_at
    ), note_edit_days AS (
      SELECT note_id, (at AT TIME ZONE 'UTC')::date AS day, MAX(at) AS at
      FROM note_edit_times GROUP BY note_id,(at AT TIME ZONE 'UTC')::date
    ), native AS (
      SELECT 'note-created:'||n.id AS id,'note-created' AS source,'Notes' AS group_name,
        n.created_at AS at,COALESCE(NULLIF(note_list_metadata(n.content)->>'title',''),'Untitled') AS title,'Note created' AS summary,'note' AS target_type,
        n.id::text AS target_id,COALESCE(n.project_id,'personal') AS project_id,'created' AS status,'{}'::jsonb AS details
      FROM notes n
      UNION ALL SELECT 'note-edited:'||n.id||':'||e.day,'note-edited','Notes',e.at,COALESCE(NULLIF(note_list_metadata(n.content)->>'title',''),'Untitled'),
        'Note editing activity','note',n.id::text,COALESCE(n.project_id,'personal'),'edited',
        jsonb_build_object('day',e.day,'grouping','One editing summary per note per UTC day; version history is not every save.')
      FROM note_edit_days e JOIN notes n ON n.id=e.note_id
      UNION ALL SELECT 'task-change:'||a.id,'task-change','Athena',a.created_at,t.title,
        left(a.body,6000),'task',t.id::text,COALESCE(t.project_id,'personal'),
        COALESCE(a.activity->>'action','changed'),a.activity
      FROM task_notes a JOIN tasks t ON t.id=a.task_id WHERE a.activity IS NOT NULL
      UNION ALL SELECT 'publishing:'||d.id,'publishing','Athena',
        COALESCE(d.published_at,d.attempted_at),COALESCE(t.title,d.destination||' delivery'),
        CASE WHEN d.status='sent' AND d.published_at IS NOT NULL THEN d.destination||' published'
          WHEN d.status='unconfirmed' OR d.status='sent' THEN d.destination||' delivery requires confirmation'
          WHEN d.status='failed' THEN d.destination||' delivery failed'
          ELSE d.destination||' delivery started; outcome not confirmed' END ||
          CASE WHEN d.error IS NOT NULL THEN ': '||left(d.error,3000) ELSE '' END,
        'publishing',COALESCE(d.topic_id::text,d.id::text),'personal',
        CASE WHEN d.status='sent' AND d.published_at IS NULL THEN 'unconfirmed' ELSE d.status END,
        jsonb_build_object('deliveryId',d.id,'draftId',d.draft_id,'version',d.version,'destination',d.destination,
          'account',d.account,'receipt',d.receipt,'topicId',d.topic_id)
      FROM publishing_deliveries d LEFT JOIN publishing_topics t ON t.id=d.topic_id
      UNION ALL SELECT 'publishing-approval:'||e.id,'publishing-approval','Athena',e.created_at,
        COALESCE(t.title,'Publishing approval'),replace(e.event,'-',' '),'publishing',
        COALESCE(e.topic_id::text,''),'personal',e.event,e.detail||jsonb_build_object('actor',e.actor)
      FROM publishing_events e LEFT JOIN publishing_topics t ON t.id=e.topic_id
      WHERE e.event IN ('package-approved','draft-approve','draft-reject')
      UNION ALL SELECT 'job-event:'||e.id,'job-event','Athena',e.created_at,
        COALESCE(r.definition->>'name',j.definition->>'name','Job'),'Job '||replace(e.event,'-',' ')||
          CASE WHEN e.detail->>'error' IS NOT NULL THEN ': '||left(e.detail->>'error',3000) ELSE '' END,
        'job',COALESCE(e.job_id::text,''),'personal',e.event,
        e.detail||jsonb_build_object('runId',e.run_id,'actor',e.actor,'preview',COALESCE(r.preview,false))
      FROM managed_job_events e LEFT JOIN managed_jobs j ON j.id=e.job_id LEFT JOIN managed_job_runs r ON r.id=e.run_id
      WHERE e.event IN ('succeeded','failed','partial','unconfirmed','missed','approved','rejected')
      UNION ALL SELECT 'agent-job:'||a.id,'agent-job','Athena',a.finished_at,
        COALESCE(NULLIF(a.subject_title,''),a.specialist),
        CASE WHEN a.status='done' THEN 'Background job completed' ELSE 'Background job failed' END||
          CASE WHEN a.error IS NOT NULL THEN ': '||left(a.error,3000) ELSE '' END,
        a.subject_type,a.subject_id,'personal',a.status,
        jsonb_build_object('jobId',a.id,'specialist',a.specialist,'workerPool',a.worker_pool)
      FROM agent_jobs a WHERE a.status IN ('done','failed') AND a.finished_at IS NOT NULL
    ), events AS (
      SELECT n.id,n.source,n.group_name,n.at,
        jsonb_build_object('kind','application','group',n.group_name,'event',jsonb_build_object(
          'id',n.id,'source',n.source,'title',n.title,'summary',n.summary,'occurredAt',n.at,
          'targetType',n.target_type,'targetId',n.target_id,'projectId',n.project_id,'status',n.status,'details',n.details)) AS payload
      FROM native n
      UNION ALL SELECT ci.id::text,ci.source,
        CASE WHEN ci.source LIKE 'github-%' THEN 'GitHub' WHEN ci.source LIKE 'gitlab-%' THEN 'GitLab'
          WHEN ci.source IN ('graph-calendar','graph-todo','email') THEN 'Microsoft 365'
          WHEN ci.source='image' THEN 'Notes' ELSE 'Content' END,
        ci.published_at,
        jsonb_build_object('kind','content','group',
          CASE WHEN ci.source LIKE 'github-%' THEN 'GitHub' WHEN ci.source LIKE 'gitlab-%' THEN 'GitLab'
            WHEN ci.source IN ('graph-calendar','graph-todo','email') THEN 'Microsoft 365'
            WHEN ci.source='image' THEN 'Notes' ELSE 'Content' END,
          'item',jsonb_build_object('id',ci.id,'source',ci.source,'sourceId',ci.source_id,
            'title',ci.title,'summary',ci.summary,'publishedAt',ci.published_at,'indexedAt',ci.indexed_at,'url',ci.url,
            'projectContext',ci.project_context,'metadata',ci.metadata,'tags',ci.tags,
            'taxonomyTagIds',ARRAY(SELECT tag_id FROM content_item_tags WHERE content_item_id=ci.id)))
      FROM content_items ci WHERE ci.source NOT IN ('note','task') AND ${canonicalContentSql('ci')}
        AND NOT EXISTS (SELECT 1 FROM publishing_deliveries d WHERE d.status='sent' AND d.published_at IS NOT NULL
          AND ci.url IS NOT NULL AND ci.url<>'' AND d.receipt->>'url'=ci.url)
    ), filtered AS (
      SELECT * FROM events WHERE group_name=ANY($1::text[]) AND NOT(source=ANY($2::text[]))
    ), paged AS (
      SELECT * FROM filtered ORDER BY at DESC,id DESC LIMIT $3 OFFSET $4
    )
    SELECT COALESCE(jsonb_agg(payload ORDER BY at DESC,id DESC),'[]'::jsonb) AS items,
      (SELECT COUNT(*)::integer FROM filtered) AS total FROM paged`,
  [options.groups ?? [...ACTIVITY_GROUPS], options.excludeSources ?? [], options.pageSize, (options.page - 1) * options.pageSize]);
  const data = result.rows[0];
  if (!data) throw new Error('Activity query returned no result.');
  return {
    total: data.total,
    items: data.items.map(entry => {
      if (entry.kind === 'application') return { ...entry, event: { ...entry.event, occurredAt: new Date(entry.event.occurredAt).toISOString() } };
      const { url, ...item } = entry.item;
      return { ...entry, item: { ...item, publishedAt: new Date(item.publishedAt).toISOString(), ...(typeof url === 'string' ? { url } : {}) } };
    }),
  };
}
