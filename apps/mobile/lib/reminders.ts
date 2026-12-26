// Meal reminders are chosen as "N minutes before the meal". This is the one
// place that turns that into instants, and into the server's wire value
// (minutes after the entry date's 00:00 UTC).
import { parseDay } from './calendarView';
import { t } from './i18n';

/** The one-tap choices; anything else is typed in as a custom time. */
export const REMINDER_PRESETS = [2, 5, 10, 15];

/** A week is the furthest ahead a custom reminder can be set. */
export const MAX_REMINDER_MINUTES = 7 * 24 * 60;

/** The moment the meal starts, in the cook's own time zone. */
export function mealStart(day: string, startMinute: number): Date {
  const at = parseDay(day.slice(0, 10));
  at.setHours(Math.floor(startMinute / 60), startMinute % 60, 0, 0);
  return at;
}

const dayUtc = (day: string) => Date.parse(`${day.slice(0, 10)}T00:00:00Z`);

export function toServerOffset(day: string, startMinute: number, minutesBefore: number): number {
  return Math.round((mealStart(day, startMinute).getTime() - minutesBefore * 60_000 - dayUtc(day)) / 60_000);
}

export function fromServerOffset(day: string, startMinute: number, offsetMinutes: number): number {
  return Math.round((mealStart(day, startMinute).getTime() - (dayUtc(day) + offsetMinutes * 60_000)) / 60_000);
}

export function reminderLabel(minutes: number): string {
  if (minutes >= 1440 && minutes % 1440 === 0) return t('calendar.daysBefore', { count: minutes / 1440 });
  if (minutes >= 60 && minutes % 60 === 0) return t('calendar.hoursBefore', { count: minutes / 60 });
  return t('calendar.minBefore', { count: minutes });
}

export function sortReminders(minutes: number[]): number[] {
  return [...new Set(minutes)].sort((a, b) => a - b);
}
