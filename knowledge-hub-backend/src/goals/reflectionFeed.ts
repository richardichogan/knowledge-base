/**
 * goals/reflectionFeed.ts — the user's saved evening reflections as input to the weekly loop: the Friday scorecard
 * draws out what recurred or is still open, and the Monday brief weighs it when choosing moves.
 */
import type { Pool } from 'pg';
import { recentDailyReflections } from '../services/dailyReflection.js';
import { workToday } from '../integrations/ibm/ibmMeetings.js';

const WINDOW_DAYS = 8;

/** Saved reflections dated from `since` up to `until`, oldest first. An unreadable reflection never blocks the brief or scorecard. */
export async function weekReflections(db: Pool, since: string, until = workToday()): Promise<Array<{ date: string; text: string }>> {
  try {
    return (await recentDailyReflections(db, until, WINDOW_DAYS)).filter(r => r.date >= since).map(({ date, text }) => ({ date, text })).reverse();
  } catch (error) {
    console.error('[Goals] reflections could not be read:', error instanceof Error ? error.message : error);
    return [];
  }
}
