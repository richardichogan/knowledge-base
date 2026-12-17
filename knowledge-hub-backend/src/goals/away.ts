/**
 * goals/away.ts — away mode. While the user is away Athena stops prompting them: no reflection prompt or catch-up for
 * those days, no spoken or desktop alerts, no new promises, chases or keep-in-touch nudges, and the Monday brief and
 * Friday scorecard are skipped. Publishing and other scheduled jobs keep running. It ends on the return date.
 */
import type { Pool } from 'pg';
import { ValidationError } from '../types/errors.js';
import { workToday } from '../integrations/ibm/ibmMeetings.js';
import { readState, writeState } from './goals.js';
import { ISO_DATE_LENGTH } from '../sync/ukClock.js';

const AWAY_KEY = 'athena-away';
const MAX_AWAY_DAYS = 366;
const DAY_MS = 86_400_000;

/** `until` is the return date: away covers `from` up to the day before `until`. The last period is kept after it ends. */
interface AwayPeriod { from: string; until: string; setAt: string; by: 'richard' | 'athena' }
export interface AwayStatus { active: boolean; from: string | null; until: string | null }

function validDate(value: unknown, name: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
    || Number.isNaN(Date.parse(`${value}T12:00:00Z`)) || new Date(`${value}T12:00:00Z`).toISOString().slice(0, ISO_DATE_LENGTH) !== value) {
    throw new ValidationError(`${name} must be a valid YYYY-MM-DD date.`);
  }
  return value;
}

export async function awayStatus(db: Pool, now = new Date()): Promise<AwayStatus> {
  const period = await readState<AwayPeriod>(db, AWAY_KEY);
  if (!period) return { active: false, from: null, until: null };
  const today = workToday(now);
  return { active: period.from <= today && today < period.until, from: period.from, until: period.until };
}

/** For gating prompts and proposals: an unreadable setting means not away, so behaviour is unchanged. */
export async function awayNow(db: Pool, now = new Date()): Promise<AwayStatus> {
  try { return await awayStatus(db, now); }
  catch (error) {
    console.warn('[Away] status unavailable:', error instanceof Error ? error.message : error);
    return { active: false, from: null, until: null };
  }
}

/** Whether `date` fell inside the current or most recent away period. */
export function awayCovers(status: AwayStatus, date: string): boolean {
  return status.from !== null && status.until !== null && status.from <= date && date < status.until;
}

/** Sets away from `from` (default today) until the return date `until`. */
export async function setAway(db: Pool, input: { from?: unknown; until?: unknown }, actor: 'richard' | 'athena', now = new Date()): Promise<AwayStatus> {
  const today = workToday(now);
  const until = validDate(input.until, 'The return date');
  const from = input.from === undefined || input.from === null || input.from === '' ? today : validDate(input.from, 'The start date');
  if (from < today) throw new ValidationError('Away cannot start in the past.');
  if (until <= from) throw new ValidationError('The return date must be after the start date.');
  if ((Date.parse(`${until}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS > MAX_AWAY_DAYS) {
    throw new ValidationError('Away can cover at most one year.');
  }
  const period: AwayPeriod = { from, until, setAt: now.toISOString(), by: actor };
  await writeState(db, AWAY_KEY, period);
  return awayStatus(db, now);
}

/** Ends away now. A period that has started is kept up to today, so those days are still not offered for catch-up. */
export async function endAway(db: Pool, now = new Date()): Promise<AwayStatus> {
  const period = await readState<AwayPeriod>(db, AWAY_KEY);
  const today = workToday(now);
  if (period && period.until > today) {
    await writeState(db, AWAY_KEY, period.from < today ? { ...period, until: today } : null);
  }
  return awayStatus(db, now);
}
