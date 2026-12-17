export const DAYS_PER_WEEK = 7;
const SUNDAY_TO_MONDAY_OFFSET = 6;
export const ISO_DATE_LENGTH = 10;
export const HOURS_PER_DAY = 24;
export const SATURDAY = DAYS_PER_WEEK - 1;
const london = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' });

export function mondayUtc(date: Date): Date {
  const midnight = new Date(date);
  midnight.setUTCHours(0, 0, 0, 0);
  midnight.setUTCDate(midnight.getUTCDate() - ((midnight.getUTCDay() + SUNDAY_TO_MONDAY_OFFSET) % DAYS_PER_WEEK));
  return midnight;
}

export function ukClock(now = new Date()): { day: string; hour: number; weekday: string; week: string } {
  const parts = london.formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes): string => parts.find(part => part.type === type)?.value ?? '';
  const day = `${value('year')}-${value('month')}-${value('day')}`;
  const monday = mondayUtc(new Date(`${day}T00:00:00Z`));
  return { day, hour: Number(value('hour')), weekday: value('weekday'), week: monday.toISOString().slice(0, ISO_DATE_LENGTH) };
}
