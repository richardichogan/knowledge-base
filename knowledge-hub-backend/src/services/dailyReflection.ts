import type { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { workToday } from '../integrations/ibm/ibmMeetings.js';
import { parseNoteContent, blocksToTextWithImages } from '../utils/noteContent.js';
import { ValidationError } from '../types/errors.js';
import { awayCovers, awayNow } from '../goals/away.js';

export function dailyReflectionNoteId(date: string): string {
  const timestamp = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T12:00:00Z`) : Number.NaN;
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) {
    throw new Error('A valid reflection date is required.');
  }
  const bytes = createHash('sha256').update(`athena-daily-reflection:${date}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface DailyReflectionStatus {
  date: string;
  dailyInsightsImported: boolean;
  meetingInProgress: boolean | null;
  diaryMeetings: Array<{ title: string; start: string; end: string }> | null;
  importedAt: string | null;
  plan: {
    tasks: Array<{ title: string; status: string; dueDate: string | null }>;
    meetings: Array<{ title: string; start: string; end: string }>;
    learning: string | null;
  } | null;
  previousReflection: { date: string; noteId: string; summary: string; truncated: boolean } | null;
  /** The saved reflection note for `date`, however it was created (Finish button or asking Athena). */
  reflectionNoteId: string | null;
  /** The previous working day, when its Daily Insights were imported but no reflection was saved. Today's status only. */
  missedReflectionDate: string | null;
  /** Set while away mode is on: Athena does not prompt for a reflection or alert him. `until` is the return date. */
  away: { until: string } | null;
}

/** How far back the last saved reflection is looked for, so a weekend or skipped days do not break continuity. */
const PREVIOUS_REFLECTION_DAYS = 14;

function shiftDate(date: string, days: number): string {
  const shifted = new Date(`${date}T12:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

function previousWeekday(date: string): string {
  let day = shiftDate(date, -1);
  while ([0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay())) day = shiftDate(day, -1);
  return day;
}

/** Saved reflections dated within the `days` days up to and including `until`, newest first. */
export async function recentDailyReflections(db: Pool, until: string, days: number): Promise<Array<{ date: string; noteId: string; text: string }>> {
  const dates = new Map(Array.from({ length: days }, (_, index) => shiftDate(until, -index)).map(date => [dailyReflectionNoteId(date), date]));
  const { rows } = await db.query<{ id: string; content: string }>(
    'SELECT id::text AS id,content FROM notes WHERE id::text=ANY($1::text[]) AND status=$2', [[...dates.keys()], 'active']);
  return rows.map(row => ({ date: dates.get(row.id)!, noteId: row.id, text: blocksToTextWithImages(parseNoteContent(row.content).blocks, new Map()) }))
    .filter(reflection => reflection.text !== '')
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** Status for today, or for an earlier day being caught up (`requestedDate`). */
export async function getDailyReflectionStatus(db: Pool, now = new Date(), requestedDate?: string): Promise<DailyReflectionStatus> {
  const today = workToday(now);
  if (requestedDate !== undefined) {
    try { dailyReflectionNoteId(requestedDate); } catch { throw new ValidationError('A valid reflection date is required.'); }
    if (requestedDate > today) throw new ValidationError('A reflection cannot be for a future date.');
  }
  const date = requestedDate ?? today;
  const report = (await db.query<{ processed_at: Date }>(
    'SELECT processed_at FROM daily_insights_reports WHERE report_date=$1', [date],
  )).rows[0];
  const previous = (await recentDailyReflections(db, shiftDate(date, -1), PREVIOUS_REFLECTION_DAYS))[0];
  const previousReflection = previous ? {
    date: previous.date, noteId: previous.noteId,
    summary: previous.text.slice(0, 8_000), truncated: previous.text.length > 8_000,
  } : null;
  const reflectionId = dailyReflectionNoteId(date);
  const reflectionNoteId = (await db.query('SELECT 1 FROM notes WHERE id=$1 AND status=$2',
    [reflectionId, 'active'])).rows.length > 0 ? reflectionId : null;
  let missedReflectionDate: string | null = null;
  const awayState = await awayNow(db, now);
  const away = awayState.active && awayState.until !== null ? { until: awayState.until } : null;
  if (date === today) {
    const lastWorkingDay = previousWeekday(today);
    const { rows } = await db.query(`SELECT 1 FROM daily_insights_reports r WHERE r.report_date=$1
      AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.id::text=$2 AND n.status='active')`, [lastWorkingDay, dailyReflectionNoteId(lastWorkingDay)]);
    // A day he was away is not offered for catch-up.
    if (rows.length > 0 && !awayCovers(awayState, lastWorkingDay)) missedReflectionDate = lastWorkingDay;
  }
  if (!report) return { date, dailyInsightsImported: false, meetingInProgress: null, diaryMeetings: null, importedAt: null, plan: null, previousReflection, reflectionNoteId, missedReflectionDate, away };

  const [meetings, diary, tasks, learning] = await Promise.all([
    db.query<{ title: string; start: string | null; end: string | null }>(`SELECT title,metadata->>'start' AS start,metadata->>'end' AS end
      FROM content_items WHERE source='graph-calendar' AND metadata->>'capture'='daily-insights'
        AND metadata->>'reportDate'=$1 AND metadata->>'isAllDay' IS DISTINCT FROM 'true'
        AND metadata->>'isCancelled' IS DISTINCT FROM 'true'
      ORDER BY published_at`, [date]),
    db.query<{ title: string; start: string | null; end: string | null }>(`SELECT title,
      COALESCE(metadata->>'start',published_at::text) AS start,
      COALESCE(metadata->>'end',NULLIF(split_part(split_part(summary,' – ',2),'  ',1),'')) AS end
      FROM content_items WHERE source='graph-calendar'
        AND published_at >= (($1::date - 1)::timestamp AT TIME ZONE 'Europe/London')
        AND published_at < (($1::date + 1)::timestamp AT TIME ZONE 'Europe/London')
        AND metadata->>'isAllDay' IS DISTINCT FROM 'true'
        AND metadata->>'isCancelled' IS DISTINCT FROM 'true'
      ORDER BY published_at`, [date]),
    db.query<{ title: string; status: string; due_date: string | null }>(`SELECT t.title,t.status,
        to_char(t.due_date,'YYYY-MM-DD') AS due_date
      FROM daily_insights_tasks d JOIN tasks t ON t.id::text=d.task_id
      WHERE d.last_report_date=$1 AND t.archived=false ORDER BY t.title`, [date]),
    db.query<{ body: string }>(`SELECT body FROM content_items WHERE source='user-upload'
      AND metadata->>'capture'='daily-insights' AND metadata->>'reportDate'=$1 ORDER BY published_at DESC LIMIT 1`, [date]),
  ]);
  const parsedMeetings = meetings.rows.map(meeting => ({
    ...meeting,
    startTime: typeof meeting.start === 'string' ? Date.parse(meeting.start) : Number.NaN,
    endTime: typeof meeting.end === 'string' ? Date.parse(meeting.end) : Number.NaN,
  }));
  const parsedDiary = diary.rows.map(meeting => ({
    ...meeting,
    startTime: typeof meeting.start === 'string' ? Date.parse(meeting.start) : Number.NaN,
    endTime: typeof meeting.end === 'string' ? Date.parse(meeting.end) : Number.NaN,
  }));
  const scheduleIsReliable = [...parsedMeetings, ...parsedDiary].every(meeting =>
    Number.isFinite(meeting.startTime) && Number.isFinite(meeting.endTime) && meeting.startTime < meeting.endTime);
  const todaysMeetings = parsedMeetings.filter(
    (meeting): meeting is typeof meeting & { start: string; end: string } =>
      typeof meeting.start === 'string' && typeof meeting.end === 'string'
      && Number.isFinite(meeting.startTime) && Number.isFinite(meeting.endTime) && meeting.startTime < meeting.endTime,
  );
  return {
    date, dailyInsightsImported: true,
    meetingInProgress: date !== today ? false : scheduleIsReliable
      ? parsedDiary.some(meeting => meeting.startTime <= now.getTime() && now.getTime() < meeting.endTime)
      : null,
    diaryMeetings: scheduleIsReliable ? parsedDiary.map(meeting => ({
      title: meeting.title, start: meeting.start!, end: meeting.end!,
    })) : null,
    importedAt: report.processed_at.toISOString(),
    plan: {
      tasks: tasks.rows.map(task => ({ title: task.title, status: task.status, dueDate: task.due_date })),
      meetings: todaysMeetings.map(({ title, start, end }) => ({ title, start, end })),
      learning: learning.rows[0]?.body ?? null,
    },
    previousReflection,
    reflectionNoteId,
    missedReflectionDate,
    away,
  };
}
