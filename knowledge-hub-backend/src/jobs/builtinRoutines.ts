import type { Pool, QueryResultRow } from 'pg';
import { ConflictError, ValidationError } from '../types/errors.js';
import { getBulkIndexingSwitch } from '../services/knowledge/indexingSwitch.js';
import { object } from './contracts.js';
import { DAYS_PER_WEEK, HOURS_PER_DAY, SATURDAY } from '../sync/ukClock.js';
import { MS_PER_DAY, MS_PER_MINUTE } from '../config/constants.js';
import { learningPreparationSchedule } from '../learning/preparationSchedule.js';

const CHECK_INTERVAL_MINUTES = 5;
const MINUTES_PER_WEEK = DAYS_PER_WEEK * MS_PER_DAY / MS_PER_MINUTE;

export type RoutineSchedule =
  | { kind: 'interval'; minutes: number }
  | { kind: 'daily'; hour: number; timezone: 'Europe/London' | 'UTC' }
  | { kind: 'weekly'; day: number; hour: number; timezone: 'Europe/London' }
  | { kind: 'weekdays'; days: number[]; hour: number; timezone: 'Europe/London' }
  | { kind: 'window'; day: number | null; startHour: number; endHour: number; timezone: 'Europe/London' }
  | { kind: 'startup' };

export interface BuiltinRoutine {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  schedule: RoutineSchedule;
  revision: number;
  lastRun: { status: string; startedAt: string; finishedAt: string | null } | null;
}

export interface InternalRoutine {
  id: string;
  name: string;
  description: string;
  trigger: string;
  availability: string;
  configurationPath?: string;
}

export async function listInternalRoutines(db: Pool): Promise<InternalRoutine[]> {
  const bulkIndexing = await getBulkIndexingSwitch({
    async query<R = unknown>(sql: string, values?: unknown[]) {
      const result = await db.query<R & QueryResultRow>(sql, values);
      return { rows: result.rows, rowCount: result.rowCount };
    },
  });
  return [
    { id: 'note-index-on-edit', name: 'Note indexing on edit',
      description: 'Updates the timeline and knowledge graph after note edits settle, and queues automatic tagging.',
      trigger: 'After note edits', availability: 'Required; live execution status is not recorded.' },
    { id: 'canvas-graph-sync', name: 'Canvas graph synchronisation',
      description: 'Updates graph nodes and links after canvas changes.',
      trigger: 'After canvas changes', availability: 'Required; live execution status is not recorded.' },
    { id: 'automatic-tagging', name: 'Automatic content tagging',
      description: 'Tags eligible notes, tasks and diagrams after changes settle, without reapplying rejected tags.',
      trigger: 'After content changes', availability: 'Automatic; live execution status is not recorded.' },
    { id: 'task-timeline-sync', name: 'Task timeline synchronisation',
      description: 'Reflects task creation and changes in the timeline.',
      trigger: 'After task changes', availability: 'Automatic; live execution status is not recorded.' },
    { id: 'indexing-on-write', name: 'Search indexing on write',
      description: 'Processes durable indexing work after supported content changes. The bulk indexing switch does not disable this path.',
      trigger: 'After supported content writes', availability: 'Automatic; see Knowledge Health for indexing status.' },
    { id: 'spark-clustering', name: 'Spark theme clustering',
      description: 'Groups eligible Sparks into themes after a Spark is captured.',
      trigger: 'After a Spark is captured', availability: 'Automatic; live execution status is not recorded.' },
    { id: 'note-github-publish', name: 'Linked note publication',
      description: 'Publishes pending changes to notes linked to GitHub; the normal sync also retries pending publications.',
      trigger: 'After a linked note changes', availability: 'Applies only to linked notes; live execution status is not recorded.' },
    { id: 'desktop-folder-watch', name: 'Desktop folder watching',
      description: 'Notifies Athena Desktop when files in registered folders change.',
      trigger: 'While Athena Desktop is running', availability: 'Folder registration is managed in Integrations; watcher status is not available here.',
      configurationPath: '/integrations' },
    { id: 'desktop-folder-sync', name: 'Desktop folder synchronisation',
      description: 'Synchronises registered local folders and claims scheduled desktop file jobs on launch, file changes and a periodic retry.',
      trigger: 'While Athena Desktop is running', availability: 'Manage registered folders in Integrations; live synchronisation status is not available here.',
      configurationPath: '/integrations' },
    { id: 'onedrive-initial-sync', name: 'OneDrive initial synchronisation',
      description: 'Starts an initial document sync after a successful Alliance OneDrive sign-in. A manual sync is available in the existing connection controls.',
      trigger: 'After OneDrive sign-in or a manual request', availability: 'Manage the connection and sync in Integrations; live sync status is not available here.',
      configurationPath: '/integrations' },
    { id: 'specialist-worker', name: 'Specialist job worker',
      description: 'Claims queued specialist jobs and reports their progress.',
      trigger: 'While the backend worker is running', availability: 'Worker status is not available here.' },
    { id: 'managed-job-dispatch', name: 'Scheduled job dispatch',
      description: 'Checks saved job schedules and queues work when it is due.',
      trigger: 'Every minute on the production backend', availability: 'Manage each schedule in Jobs; the dispatcher itself is required.' },
    { id: 'source-sync', name: 'Source synchronisation',
      description: 'Synchronises configured sources and refreshes related knowledge connections.',
      trigger: 'From the source sync job or a manual request', availability: 'Manage the schedule in Jobs; run manually and view sync history in Activity.',
      configurationPath: '/my-work' },
    { id: 'watchlist-monitoring', name: 'Watchlist monitoring',
      description: 'Checks watchlists whose configured monitoring cadence is due.',
      trigger: 'Every five minutes on the production backend', availability: 'Manage cadence and pause each watchlist in Discover. Live scheduler status is not recorded here.' },
    { id: 'publishing-delivery', name: 'Publishing delivery',
      description: 'Processes scheduled publishing work and records delivery outcomes.',
      trigger: 'Every minute on the production backend', availability: 'Manage publication and automation in Publishing; the dispatcher itself is required.', configurationPath: '/publishing' },
    { id: 'podcast-campaign-delivery', name: 'Podcast campaign delivery',
      description: 'Processes scheduled podcast campaign work.',
      trigger: 'Every minute on the production backend', availability: 'Manage the campaign in its existing editor; the dispatcher itself is required.' },
    { id: 'credential-refresh', name: 'Connection credential refresh',
      description: 'Reloads saved connection credentials so running backend instances pick up changes.',
      trigger: 'While the backend is running', availability: 'Required; live execution status is not recorded.', configurationPath: '/integrations' },
    { id: 'trace-retention', name: 'Expired trace cleanup',
      description: 'Removes expired Athena traces and measurements at startup and periodically.',
      trigger: 'While the production backend is running', availability: 'Required; automatic cleanup does not run on development servers.' },
    { id: 'interrupted-work-recovery', name: 'Interrupted work recovery',
      description: 'Recovers interrupted work when the backend starts.',
      trigger: 'At production backend startup', availability: 'Required; recovery does not run against the shared production database from development.' },
    { id: 'deal-note-conformance', name: 'Deal note conformance',
      description: 'Keeps existing deal notes compatible with their editor, also checking before deal updates.',
      trigger: 'At production backend startup and before deal updates', availability: 'Automatic; live execution status is not recorded.' },
    { id: 'bulk-indexing', name: 'Bulk indexing switch',
      description: 'Controls bulk and backfill indexing separately from per-write indexing. It must be on for the scheduled search index backfill to do work.',
      trigger: 'When bulk indexing is requested',
      availability: `Bulk indexing is ${bulkIndexing.enabled ? 'enabled' : 'off'}. The existing admin-secret control is required to change it.` },
  ];
}

type Definition = Pick<BuiltinRoutine, 'id' | 'name' | 'description' | 'schedule'>;
const DEFINITIONS: readonly Definition[] = [
  { id: 'archive-tasks', name: 'Archive completed tasks', description: 'Archives completed tasks after their retention period.', schedule: { kind: 'daily', hour: 0, timezone: 'Europe/London' } },
  { id: 'memory-review', name: 'Memory review', description: 'Suggests instructions from repeated preferences; suggestions require approval.', schedule: { kind: 'weekly', day: 1, hour: 8, timezone: 'Europe/London' } },
  { id: 'agent-lesson-review', name: 'Agent lesson review', description: 'Suggests agent lessons from recorded feedback; suggestions require approval.', schedule: { kind: 'weekly', day: 1, hour: 8, timezone: 'Europe/London' } },
  { id: 'connections', name: 'Infer connections', description: 'Checks for new and changed knowledge connections.', schedule: { kind: 'interval', minutes: 15 } },
  { id: 'foundry-backfill', name: 'Search index backfill', description: 'Indexes changed or missing knowledge content.', schedule: { kind: 'interval', minutes: 60 } },
  { id: 'tagging-sweep', name: 'Tagging sweep', description: 'Tags unprocessed items and retries failed tagging.', schedule: { kind: 'interval', minutes: 60 } },
  { id: 'trace-eval-sweep', name: 'Trace evaluation', description: 'Evaluates completed Athena traces.', schedule: { kind: 'interval', minutes: 60 } },
  { id: 'knowledge-nightly-review', name: 'Knowledge health review', description: 'Aggregates knowledge-turn health measurements.', schedule: { kind: 'daily', hour: 2, timezone: 'UTC' } },
  { id: 'bluesky-engagement', name: 'Bluesky engagement snapshot', description: 'Collects public engagement measurements.', schedule: { kind: 'daily', hour: 0, timezone: 'UTC' } },
  { id: 'bluesky-discovery', name: 'Bluesky account discovery', description: 'Assesses recent posts and follows relevant accounts.', schedule: { kind: 'daily', hour: 0, timezone: 'UTC' } },
  { id: 'bluesky-auto-replies', name: 'Bluesky automatic replies', description: 'Regenerates and sends replies to your posts independently of the Bluesky publishing pause. Discovery comments still need approval.', schedule: { kind: 'interval', minutes: 5 } },
  { id: 'bluesky-reply-tic-review', name: 'Bluesky reply language review', description: 'Reviews recent sent replies for recurring verbal tics and updates reply guidance.', schedule: { kind: 'weekly', day: 1, hour: 8, timezone: 'Europe/London' } },
  { id: 'morning-briefing', name: 'Morning briefing', description: 'Prepares the daily briefing after the morning sync.', schedule: { kind: 'window', day: null, startHour: 9, endHour: 18, timezone: 'Europe/London' } },
  { id: 'podcast-preparation', name: 'Podcast preparation', description: 'Prepares for the next Friday recording on the preceding Thursday.', schedule: { kind: 'window', day: 4, startHour: 7, endHour: 18, timezone: 'Europe/London' } },
  { id: 'learning-preparation', name: 'Learning preparation', description: 'Prepares the next day’s learning session.', schedule: { kind: 'weekdays', ...learningPreparationSchedule(), timezone: 'Europe/London' } },
  { id: 'build-poll', name: 'Build status monitoring', description: 'Checks cloud-agent pull requests for running builds.', schedule: { kind: 'interval', minutes: 2 } },
  { id: 'note-reindex', name: 'Note index repair', description: 'Repairs legacy note indexing after a production server starts.', schedule: { kind: 'startup' } },
];

interface StoredRoutine { id: string; enabled: boolean; schedule: unknown; revision: number }
interface Claim { job: string; status: string; startedAt: Date; finishedAt: Date | null }

function definition(id: string): Definition {
  const found = DEFINITIONS.find(item => item.id === id);
  if (!found) throw new ValidationError('Unknown built-in routine.');
  return found;
}

function parseSchedule(value: unknown, expected: RoutineSchedule, id: string, enforceCheckInterval = false): RoutineSchedule {
  const input = object(value);
  if (input.kind !== expected.kind) throw new ValidationError('The routine schedule type cannot be changed.');
  if (expected.kind === 'startup') return { kind: 'startup' };
  if (expected.kind === 'interval') {
    const minimum = id === 'build-poll' ? 1 : CHECK_INTERVAL_MINUTES;
    if (!Number.isSafeInteger(input.minutes) || Number(input.minutes) < minimum || Number(input.minutes) > MINUTES_PER_WEEK) {
      throw new ValidationError(`Choose an interval from ${minimum} to 10080 minutes.`);
    }
    if (enforceCheckInterval && id !== 'build-poll' && Number(input.minutes) % CHECK_INTERVAL_MINUTES !== 0) {
      throw new ValidationError('Choose an interval in multiples of five minutes, matching the scheduler check.');
    }
    return { kind: 'interval', minutes: Number(input.minutes) };
  }
  if (input.timezone !== expected.timezone) throw new ValidationError('The routine timezone cannot be changed.');
  if (expected.kind === 'window') {
    if (input.day !== expected.day) throw new ValidationError('The routine day cannot be changed.');
    if (!Number.isSafeInteger(input.startHour) || !Number.isSafeInteger(input.endHour)
      || Number(input.startHour) < 0 || Number(input.endHour) > HOURS_PER_DAY || Number(input.startHour) >= Number(input.endHour)) {
      throw new ValidationError('Choose a start and end hour between 0 and 24, with the end after the start.');
    }
    return { kind: 'window', day: expected.day, startHour: Number(input.startHour), endHour: Number(input.endHour), timezone: expected.timezone };
  }
  if (!Number.isSafeInteger(input.hour) || Number(input.hour) < 0 || Number(input.hour) >= HOURS_PER_DAY) {
    throw new ValidationError('Choose an hour from 0 to 23.');
  }
  if (expected.kind === 'daily') return { kind: 'daily', hour: Number(input.hour), timezone: expected.timezone };
  if (expected.kind === 'weekdays') {
    if (!Array.isArray(input.days) || !input.days.length || input.days.some(day => !Number.isInteger(day) || day < 0 || day > SATURDAY)) {
      throw new ValidationError('Choose at least one valid weekday.');
    }
    return { kind: 'weekdays', days: [...new Set<number>(input.days)].sort(), hour: Number(input.hour), timezone: expected.timezone };
  }
  if (!Number.isSafeInteger(input.day) || Number(input.day) < 0 || Number(input.day) > SATURDAY) {
    throw new ValidationError('Choose a weekday from Sunday to Saturday.');
  }
  return { kind: 'weekly', day: Number(input.day), hour: Number(input.hour), timezone: expected.timezone };
}

export async function listBuiltinRoutines(db: Pool, includeHistory = true): Promise<BuiltinRoutine[]> {
  const [settings, claims] = await Promise.all([
    db.query<StoredRoutine>('SELECT id,enabled,schedule,revision FROM builtin_routine_settings'),
    includeHistory ? db.query<Claim>(`SELECT DISTINCT ON (job) job,status,started_at AS "startedAt",finished_at AS "finishedAt"
      FROM scheduled_job_claims WHERE job=ANY($1::text[]) AND (environment='prod' OR environment IS NULL)
      ORDER BY job,started_at DESC`, [DEFINITIONS.map(item => item.id)]) : Promise.resolve({ rows: [] as Claim[] }),
  ]);
  return DEFINITIONS.map(item => {
    const saved = settings.rows.find(row => row.id === item.id);
    const claim = claims.rows.find(row => row.job === item.id);
    return { ...item, enabled: saved?.enabled ?? true,
      schedule: saved ? parseSchedule(saved.schedule, item.schedule, item.id) : item.schedule,
      revision: saved?.revision ?? 0,
      lastRun: claim ? { status: claim.status, startedAt: claim.startedAt.toISOString(), finishedAt: claim.finishedAt?.toISOString() ?? null } : null };
  });
}

export async function prepareBuiltinRoutineChange(db: Pool, id: string, value: unknown): Promise<BuiltinRoutine> {
  const input = object(value);
  const current = (await listBuiltinRoutines(db, false)).find(item => item.id === id);
  if (!current) throw new ValidationError('Unknown built-in routine.');
  if (input.revision !== current.revision) throw new ConflictError('Routine settings changed. Reload before proposing a change.', 'ROUTINE_CONFLICT');
  if (typeof input.enabled !== 'boolean') throw new ValidationError('Choose whether the routine is enabled.');
  return { ...current, enabled: input.enabled, schedule: parseSchedule(input.schedule, current.schedule, id, true) };
}

export async function authorizeBuiltinRoutineStart(db: Pool, id: string, revision: number): Promise<boolean> {
  definition(id);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('athena-builtin-routine'),hashtext($1))", [id]);
    const current = await client.query<{ enabled: boolean; revision: number }>(
      'SELECT enabled,revision FROM builtin_routine_settings WHERE id=$1', [id]);
    const allowed = (current.rows[0]?.revision ?? 0) === revision && current.rows[0]?.enabled !== false;
    await client.query('COMMIT');
    return allowed;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function saveBuiltinRoutine(db: Pool, id: string, value: unknown, actor: string): Promise<BuiltinRoutine> {
  const item = definition(id);
  const input = object(value);
  if (typeof input.enabled !== 'boolean') throw new ValidationError('Choose whether the routine is enabled.');
  if (!Number.isSafeInteger(input.revision) || Number(input.revision) < 0) throw new ValidationError('The current routine revision is required.');
  const schedule = parseSchedule(input.schedule, item.schedule, id, true);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('athena-builtin-routine'),hashtext($1))", [id]);
    const result = await client.query<StoredRoutine>(`INSERT INTO builtin_routine_settings(id,enabled,schedule,revision)
      SELECT $1,$2,$3::jsonb,1 WHERE $4=0
      ON CONFLICT(id) DO NOTHING RETURNING id,enabled,schedule,revision`,
    [id, input.enabled, JSON.stringify(schedule), input.revision]);
    if (!result.rows.length && input.revision !== 0) {
      const updated = await client.query<StoredRoutine>(`UPDATE builtin_routine_settings SET enabled=$2,schedule=$3::jsonb,
        revision=revision+1,updated_at=NOW() WHERE id=$1 AND revision=$4 RETURNING id,enabled,schedule,revision`,
      [id, input.enabled, JSON.stringify(schedule), input.revision]);
      result.rows.push(...updated.rows);
    }
    const saved = result.rows[0];
    if (!saved) throw new ConflictError('Routine settings changed. Reload before saving.', 'ROUTINE_CONFLICT');
    await client.query('INSERT INTO builtin_routine_events(routine_id,actor,settings) VALUES($1,$2,$3::jsonb)',
      [id, actor, JSON.stringify(saved)]);
    const history = await client.query<Claim>(`SELECT job,status,started_at AS "startedAt",finished_at AS "finishedAt"
      FROM scheduled_job_claims WHERE job=$1 AND (environment='prod' OR environment IS NULL)
      ORDER BY started_at DESC LIMIT 1`, [id]);
    await client.query('COMMIT');
    const claim = history.rows[0];
    return { ...item, enabled: saved.enabled, schedule, revision: saved.revision,
      lastRun: claim ? { status: claim.status, startedAt: claim.startedAt.toISOString(), finishedAt: claim.finishedAt?.toISOString() ?? null } : null };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
