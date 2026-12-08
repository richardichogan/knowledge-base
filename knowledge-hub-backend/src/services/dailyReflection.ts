import type { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { workToday } from '../integrations/ibm/ibmMeetings.js';
import { parseNoteContent, blocksToTextWithImages } from '../utils/noteContent.js';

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
  /** Today's saved reflection note, however it was created (Finish button or asking Athena). */
  reflectionNoteId: string | null;
}

export async function getDailyReflectionStatus(db: Pool, now = new Date()): Promise<DailyReflectionStatus> {
  const date = workToday(now);
  const report = (await db.query<{ processed_at: Date }>(
    'SELECT processed_at FROM daily_insights_reports WHERE report_date=$1', [date],
  )).rows[0];
  const previousDate = new Date(`${date}T12:00:00Z`);
  previousDate.setUTCDate(previousDate.getUTCDate() - 1);
  const previousDateKey = previousDate.toISOString().slice(0, 10);
  const previousReflectionId = dailyReflectionNoteId(previousDateKey);
  const previousNote = (await db.query<{ content: string }>('SELECT content FROM notes WHERE id=$1 AND status=$2',
    [previousReflectionId, 'active'])).rows[0];
  const previousWriting = previousNote ? parseNoteContent(previousNote.content) : null;
  const previousText = previousWriting ? blocksToTextWithImages(previousWriting.blocks, new Map()) : '';
  const previousReflection = previousText ? {
    date: previousDateKey, noteId: previousReflectionId,
    summary: previousText.slice(0, 8_000), truncated: previousText.length > 8_000,
  } : null;
  const todayReflectionId = dailyReflectionNoteId(date);
  const reflectionNoteId = (await db.query('SELECT 1 FROM notes WHERE id=$1 AND status=$2',
    [todayReflectionId, 'active'])).rows.length > 0 ? todayReflectionId : null;
  if (!report) return { date, dailyInsightsImported: false, meetingInProgress: null, diaryMeetings: null, importedAt: null, plan: null, previousReflection, reflectionNoteId };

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
    meetingInProgress: scheduleIsReliable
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
  };
}
