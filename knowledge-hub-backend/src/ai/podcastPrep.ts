import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { getSchedule, type ScheduleEntry } from './contentSchedule.js';
import { workToday } from '../integrations/ibm/ibmMeetings.js';
import { ukClock } from '../sync/ukClock.js';
import { getSessionHistory } from './chatSessionStore.js';
import { researchPodcast, renderPodcastBrief } from './podcastPrepResearch.js';
import { ConflictError, ValidationError } from '../types/errors.js';
import { ensureEpisodeForPrep } from '../podcasts/podcastEpisodeStore.js';

export interface PodcastPrepRun {
  recordingDate: string; status: 'running' | 'ready' | 'failed'; sessionId: string;
  outputId: string | null; generatedAt: string | null;
  warnings: string[]; error: string | null; attempts: number;
}
export interface PodcastPrepStatus {
  scheduledRecording: string | null; nextRecording: string | null;
  researchFrom: string | null; researchThrough: string | null; oneOffOverride: boolean;
  settingsRevision: number;
  scheduleWarning: string | null; run: PodcastPrepRun | null; latestBrief: PodcastPrepRun | null;
}
export interface PodcastPrepSettings {
  scheduledRecording: string; recordingDate: string; researchFrom: string; researchThrough: string;
  expectedRevision: number;
}
interface RunRow {
  recording_date: string; status: PodcastPrepRun['status']; session_id: string; output_id: string | null;
  generated_at: Date | null; warnings: string[]; error: string | null; attempts: number;
}
const PREP_TIMEOUT_MS = 480_000;
const MINUTE_MS = 60_000;
const ISO_DATE_CHARS = 10;
const DEFAULT_RESEARCH_DAYS = 7;
const MONDAY_RELEASE_TO_FRIDAY_RECORDING_DAYS = 3;
const FRIDAY_UTC_DAY = 5;
export const PODCAST_PREP_START_UTC_HOUR = 7;
export const PODCAST_PREP_END_UTC_HOUR = 18;
const MAX_PREVIOUS_MESSAGES = 8;
const MAX_PREVIOUS_HISTORY_CHARS = 30_000;
const SELECT = `SELECT to_char(recording_date,'YYYY-MM-DD') AS recording_date,
  CASE WHEN status='running' AND started_at < NOW()-interval '30 minutes' THEN 'failed' ELSE status END AS status,
  session_id::text,output_id::text,generated_at,warnings,
  CASE WHEN status='running' AND started_at < NOW()-interval '30 minutes'
    THEN 'Preparation was interrupted. Retry preparation.' ELSE error END AS error,attempts FROM podcast_prep_runs`;
const runData = (r: RunRow): PodcastPrepRun => ({
  recordingDate: r.recording_date, status: r.status, sessionId: r.session_id, outputId: r.output_id,
  generatedAt: r.generated_at?.toISOString() ?? null,
  warnings: r.warnings, error: r.error, attempts: r.attempts,
});

function addDays(value: string, days: number): string {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, ISO_DATE_CHARS);
}

function validDate(value: string, label: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`))
    || new Date(`${value}T00:00:00Z`).toISOString().slice(0, ISO_DATE_CHARS) !== value) {
    throw new ValidationError(`${label} must be a real date in YYYY-MM-DD form`);
  }
  return value;
}

export function podcastRecordingDate(entry: ScheduleEntry | undefined, now = new Date()): string | null {
  if (!entry) return null;
  const date = new Date(`${entry.next}T12:00:00Z`);
  const note = entry.note ?? '';
  // Some schedules explicitly store the Monday release, not the preceding Friday recording.
  if (entry.dateSource !== 'calendar' && date.getUTCDay() === 1
    && /recorded (?:on )?fridays/i.test(note) && /released the following monday/i.test(note)) {
    date.setUTCDate(date.getUTCDate() - MONDAY_RELEASE_TO_FRIDAY_RECORDING_DAYS);
    while (date.toISOString().slice(0, ISO_DATE_CHARS) < workToday(now)) date.setUTCDate(date.getUTCDate() + entry.intervalDays);
  }
  const skipped = new Set([...(entry.cancelledDates ?? []), ...(entry.recordedDates ?? [])]);
  while (skipped.has(date.toISOString().slice(0, ISO_DATE_CHARS))) {
    date.setUTCDate(date.getUTCDate() + entry.intervalDays);
  }
  return date.toISOString().slice(0, ISO_DATE_CHARS);
}

export function podcastPrepDue(recording: string | null, now = new Date(),
  window = { startHour: PODCAST_PREP_START_UTC_HOUR, endHour: PODCAST_PREP_END_UTC_HOUR }): boolean {
  if (!recording || new Date(`${recording}T12:00:00Z`).getUTCDay() !== FRIDAY_UTC_DAY) return false;
  const clock = ukClock(now);
  const tomorrow = new Date(`${workToday(now)}T12:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return clock.weekday === 'Thu' && clock.hour >= window.startHour
    && clock.hour < window.endHour && tomorrow.toISOString().slice(0, ISO_DATE_CHARS) === recording;
}

export async function getPodcastPrepStatus(db: Pool, now = new Date()): Promise<PodcastPrepStatus> {
  const schedule = await getSchedule(db, now, false);
  const scheduled = podcastRecordingDate(schedule.podcast, now);
  const overrides = scheduled ? await db.query<{
    recording_date: string; research_from: string; research_through: string; revision: number;
  }>(`SELECT to_char(recording_date,'YYYY-MM-DD') AS recording_date,
      to_char(research_from,'YYYY-MM-DD') AS research_from,
      to_char(research_through,'YYYY-MM-DD') AS research_through, revision
    FROM podcast_prep_overrides
    WHERE singleton_id=1 AND scheduled_date=$1::date AND recording_date >= $2::date`, [scheduled, workToday(now)]) : { rows: [] };
  const override = overrides.rows[0];
  const next = override?.recording_date ?? scheduled;
  const researchFrom = next ? override?.research_from ?? addDays(next, -DEFAULT_RESEARCH_DAYS) : null;
  const researchThrough = next ? override?.research_through ?? next : null;
  const [current, latest] = await Promise.all([
    db.query<RunRow>(`${SELECT} WHERE recording_date=$1`, [next]),
    db.query<RunRow>(`${SELECT} WHERE generated_at IS NOT NULL ORDER BY generated_at DESC LIMIT 1`),
  ]);
  return { scheduledRecording: scheduled, nextRecording: next, researchFrom, researchThrough,
    oneOffOverride: Boolean(override), settingsRevision: override?.revision ?? 0,
    scheduleWarning: scheduled === null ? 'No podcast recording date is set. Set a date in the podcast schedule first.'
      : !override && new Date(`${scheduled}T12:00:00Z`).getUTCDay() !== FRIDAY_UTC_DAY
        ? 'The saved recording date is not a Friday. Set a one-off recording date here or correct the podcast schedule.' : null,
    run: current.rows[0] ? runData(current.rows[0]) : null,
    latestBrief: latest.rows[0] ? runData(latest.rows[0]) : null };
}

export async function savePodcastPrepSettings(db: Pool, settings: PodcastPrepSettings, now = new Date()): Promise<PodcastPrepStatus> {
  const scheduledRecording = validDate(settings.scheduledRecording, 'Scheduled recording date');
  const recordingDate = validDate(settings.recordingDate, 'Recording date');
  const researchFrom = validDate(settings.researchFrom, 'Research start date');
  const researchThrough = validDate(settings.researchThrough, 'Research end date');
  if (!Number.isSafeInteger(settings.expectedRevision) || settings.expectedRevision < 0) {
    throw new ValidationError('Podcast settings revision must be a non-negative integer.');
  }
  const schedule = await getSchedule(db, now, false);
  const currentScheduleDate = podcastRecordingDate(schedule.podcast, now);
  if (!currentScheduleDate) throw new ValidationError('No podcast recording date is set in the schedule.');
  if (currentScheduleDate !== scheduledRecording) {
    throw new ConflictError('The podcast schedule changed. Reload the current date before saving.', 'PODCAST_PREP_SCHEDULE_CHANGED');
  }
  if (recordingDate < workToday(now)) throw new ValidationError('Recording date must be today or later.');
  if (researchFrom > researchThrough) throw new ValidationError('Research start date must be on or before its end date.');
  if (researchThrough > recordingDate) throw new ValidationError('Research end date must be on or before the recording date.');
  const saved = await db.query(`INSERT INTO podcast_prep_overrides(singleton_id,scheduled_date,recording_date,research_from,research_through,revision,updated_at)
    VALUES(1,$1::date,$2::date,$3::date,$4::date,1,NOW())
    ON CONFLICT(singleton_id) DO UPDATE SET scheduled_date=EXCLUDED.scheduled_date,
      recording_date=EXCLUDED.recording_date,research_from=EXCLUDED.research_from,
      research_through=EXCLUDED.research_through,revision=podcast_prep_overrides.revision+1,updated_at=NOW()
    WHERE podcast_prep_overrides.revision=$5
    RETURNING revision`,
  [scheduledRecording, recordingDate, researchFrom, researchThrough, settings.expectedRevision]);
  if (!saved.rows.length) {
    throw new ConflictError('Podcast dates changed since they were loaded. Reload the current values before saving.', 'PODCAST_PREP_SETTINGS_CHANGED');
  }
  return getPodcastPrepStatus(db, now);
}

/** A database lease coordinates manual and scheduled runs, including other replicas. */
export async function claimPodcastPrep(db: Pool, recording: string, manual: boolean): Promise<{ token: string; sessionId: string; outputId: string | null } | null> {
  await db.query(`UPDATE podcast_prep_runs SET status='failed',error='Preparation was interrupted or exceeded its 30-minute lease.',
    retry_at=NOW() WHERE recording_date=$1 AND status='running' AND started_at < NOW()-interval '30 minutes'`, [recording]);
  const token = randomUUID();
  const { rows } = await db.query<{ session_id: string; output_id: string | null }>(
    `INSERT INTO podcast_prep_runs(recording_date,status,claim_token,attempts,started_at,session_id)
     VALUES($1,'running',$2,1,NOW(),$3)
     ON CONFLICT(recording_date) DO UPDATE SET status='running',claim_token=$2,attempts=podcast_prep_runs.attempts+1,
       started_at=NOW(),error=NULL
     WHERE (podcast_prep_runs.status <> 'running' OR podcast_prep_runs.started_at < NOW()-interval '30 minutes')
       AND ($4 OR (podcast_prep_runs.generated_at IS NULL AND podcast_prep_runs.attempts < 3
         AND (podcast_prep_runs.retry_at IS NULL OR podcast_prep_runs.retry_at <= NOW())))
     RETURNING session_id::text,output_id::text`, [recording, token, randomUUID(), manual]);
  return rows[0] ? { token, sessionId: rows[0].session_id, outputId: rows[0].output_id } : null;
}

export async function generatePodcastPrep(db: Pool, manual = false, now = new Date(), background = false,
  prepare = researchPodcast, prepareTimeoutMs = PREP_TIMEOUT_MS,
  window?: { startHour: number; endHour: number }): Promise<PodcastPrepStatus> {
  const status = await getPodcastPrepStatus(db, now);
  const recording = status.nextRecording;
  if (!recording || status.scheduleWarning) {
    if (manual) throw new ValidationError(status.scheduleWarning ?? 'No recording date set');
    return status;
  }
  if (!manual && !podcastPrepDue(recording, now, window)) return status;
  const claim = await claimPodcastPrep(db, recording, manual);
  if (!claim) {
    if (manual) throw new ConflictError('Podcast preparation is already running. The saved status will update when it finishes.', 'PODCAST_PREP_BUSY');
    return getPodcastPrepStatus(db, now);
  }
  const perform = async (): Promise<void> => {
    const controller = new AbortController();
    try {
      const history = await getSessionHistory(db, claim.sessionId);
      const previous = history.slice(-MAX_PREVIOUS_MESSAGES).map((m) => `${m.role}: ${m.content}`).join('\n').slice(-MAX_PREVIOUS_HISTORY_CHARS);
      const researchPeriod = { from: status.researchFrom!, through: status.researchThrough! };
      let timer: ReturnType<typeof setTimeout> | undefined;
      const result = await (async (): Promise<Awaited<ReturnType<typeof prepare>>> => {
        try {
          return await Promise.race([
            prepare(db, recording, previous, now, controller.signal, researchPeriod),
            new Promise<never>((_resolve, reject) => {
              timer = setTimeout(() => {
                const error = new Error(`Podcast preparation exceeded its ${prepareTimeoutMs / MINUTE_MS}-minute deadline; no new brief was saved.`);
                controller.abort(error);
                reject(error);
              }, prepareTimeoutMs);
            }),
          ]);
        } finally { clearTimeout(timer); }
      })();
      if (!result.evidence.length || !result.proposal.topics.length) {
        throw new Error('Podcast research returned no evidenced topics; no new brief was saved.');
      }
      const current = await getPodcastPrepStatus(db, now);
      if (current.nextRecording !== recording || current.researchFrom !== researchPeriod.from
        || current.researchThrough !== researchPeriod.through) {
        throw new Error('Recording or research dates changed during preparation; retry with the saved dates.');
      }
      const markdown = renderPodcastBrief(recording, result, now);
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const lease = await client.query(`SELECT recording_date FROM podcast_prep_runs
          WHERE recording_date=$1 AND claim_token=$2 AND status='running'
            AND started_at >= NOW()-interval '30 minutes' FOR UPDATE`, [recording, claim.token]);
        if (!lease.rows.length) throw new Error('Podcast preparation lease expired; a newer attempt owns this recording.');
        await client.query(`INSERT INTO ai_chat_sessions(id,title,persona,pinned) VALUES($1,$2,'podcast_prep',true)
          ON CONFLICT(id) DO UPDATE SET updated_at=NOW()`, [claim.sessionId, `Podcast prep — ${recording}`]);
        const warnings = [...new Set([...result.warnings, ...result.proposal.warnings])];
        // The brief opens the conversation; the user saves an Output only once they have shaped it.
        await client.query(`INSERT INTO ai_chat_messages(session_id,role,content,persona,sources)
          VALUES($1,'assistant',$2,'podcast_prep',$3)`, [claim.sessionId, markdown, ['podcast_preparation']]);
        await client.query(`UPDATE podcast_prep_runs SET status='ready',output_id=NULL,generated_at=date_trunc('milliseconds',NOW()),
          evidence=$3,warnings=$4,error=NULL,acknowledged_at=NULL WHERE recording_date=$1 AND claim_token=$2`,
          [recording, claim.token, JSON.stringify(result.evidence), JSON.stringify(warnings)]);
        await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
      // The brief is saved; failing to open its episode must not fail the prep.
      await ensureEpisodeForPrep(db, recording, claim.sessionId, result.proposal.topics[0]?.title ?? null)
        .catch((error: unknown) => { console.error('[PodcastPrep] Could not create the podcast episode:', error); });
    } catch (error) {
      controller.abort(error);
      const message = error instanceof Error ? error.message : 'Podcast preparation failed';
      console.error('[PodcastPrep] Generation failed:', error);
      await db.query(`UPDATE podcast_prep_runs SET status='failed',error=$3,retry_at=NOW()+interval '15 minutes'
        WHERE recording_date=$1 AND claim_token=$2`, [recording, claim.token, message]);
      throw error;
    }
  };
  if (background) {
    void perform().catch((error: unknown) => { console.error('[PodcastPrep] Requested preparation failed:', error); });
  } else await perform();
  return getPodcastPrepStatus(db, now);
}
