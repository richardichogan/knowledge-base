/**
 * services/meetingOutcomes.ts — a debrief recorded after a meeting: a Think Meeting note linked to the calendar entry
 * it describes. Later meetings with the same title show these as "Previous outcomes" in meeting preparation.
 */
import type { Pool } from 'pg';
import { NotFoundError, ValidationError } from '../types/errors.js';
import { parseNoteContent, blocksToTextWithImages } from '../utils/noteContent.js';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const MAX_PREVIOUS = 3;
const EXCERPT_CHARS = 3000;
const MAX_EVENT_IDS = 60;

export interface MeetingEvent { id: string; title: string; start: string; projectContext: string | null }
export interface MeetingOutcome { noteId: string; meetingTitle: string; meetingStart: string; text: string; truncated: boolean }

/** Meetings in a series share a title; case, punctuation and spacing differences are ignored. */
export function meetingTitleKey(title: string): string {
  return title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export async function meetingEvent(db: Pool, eventId: unknown): Promise<MeetingEvent> {
  if (typeof eventId !== 'string' || !UUID.test(eventId)) throw new ValidationError('A valid calendar item ID is required.');
  const row = (await db.query<{ id: string; title: string; published_at: Date | string; project_context: string | null }>(
    `SELECT id::text, title, published_at, project_context FROM content_items WHERE id=$1 AND source='graph-calendar'`, [eventId])).rows[0];
  if (!row) throw new NotFoundError('Calendar event');
  return { id: row.id, title: row.title, start: new Date(row.published_at).toISOString(), projectContext: row.project_context };
}

/** The active outcome note already recorded for this calendar entry, if any. */
export async function outcomeNoteFor(db: Pool, eventId: string): Promise<string | null> {
  const row = (await db.query<{ note_id: string }>(
    `SELECT o.note_id::text FROM meeting_outcomes o JOIN notes n ON n.id=o.note_id WHERE o.event_id=$1 AND n.status='active'`, [eventId])).rows[0];
  return row?.note_id ?? null;
}

/** Links (or relinks, when the earlier note was deleted) the outcome note for a calendar entry. */
export async function linkMeetingOutcome(db: Pool, event: MeetingEvent, noteId: string): Promise<void> {
  await db.query(
    `INSERT INTO meeting_outcomes(event_id, note_id, title_key, meeting_title, meeting_start) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (event_id) DO UPDATE SET note_id=EXCLUDED.note_id, title_key=EXCLUDED.title_key,
       meeting_title=EXCLUDED.meeting_title, meeting_start=EXCLUDED.meeting_start, created_at=NOW()`,
    [event.id, noteId, meetingTitleKey(event.title), event.title, event.start]);
}

/** Which of these calendar entries have a recorded outcome: event id → note id. */
export async function outcomeNotes(db: Pool, eventIds: unknown): Promise<Record<string, string>> {
  if (!Array.isArray(eventIds) || eventIds.length > MAX_EVENT_IDS || eventIds.some(id => typeof id !== 'string' || !UUID.test(id))) {
    throw new ValidationError(`Provide up to ${String(MAX_EVENT_IDS)} valid calendar item IDs.`);
  }
  if (!eventIds.length) return {};
  const { rows } = await db.query<{ event_id: string; note_id: string }>(
    `SELECT o.event_id::text, o.note_id::text FROM meeting_outcomes o JOIN notes n ON n.id=o.note_id
      WHERE o.event_id::text = ANY($1::text[]) AND n.status='active'`, [eventIds]);
  return Object.fromEntries(rows.map(row => [row.event_id, row.note_id]));
}

/** Recorded outcomes of earlier meetings with the same title, newest first. */
export async function previousOutcomes(db: Pool, event: MeetingEvent): Promise<MeetingOutcome[]> {
  const key = meetingTitleKey(event.title);
  if (!key) return [];
  const { rows } = await db.query<{ note_id: string; meeting_title: string; meeting_start: Date | string; content: string }>(
    `SELECT o.note_id::text, o.meeting_title, o.meeting_start, n.content FROM meeting_outcomes o JOIN notes n ON n.id=o.note_id
      WHERE o.title_key=$1 AND o.event_id <> $2 AND o.meeting_start < $3 AND n.status='active'
      ORDER BY o.meeting_start DESC LIMIT ${String(MAX_PREVIOUS)}`, [key, event.id, event.start]);
  return rows.map(row => {
    const text = blocksToTextWithImages(parseNoteContent(row.content).blocks, new Map());
    return { noteId: row.note_id, meetingTitle: row.meeting_title, meetingStart: new Date(row.meeting_start).toISOString(),
      text: text.slice(0, EXCERPT_CHARS), truncated: text.length > EXCERPT_CHARS };
  });
}
