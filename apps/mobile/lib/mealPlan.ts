// Planning a meal over dates: the range/custom selection rules and what they
// turn into on the server. All dates are local YYYY-MM-DD days.
import { addDays, isoDay, parseDay } from './calendarView';

export interface DateRange {
  start: string;
  /** Null while the cook has chosen a start and not yet an end. */
  end: string | null;
}

/** First tap is the start date. The next tap on any day, in any month or year,
 *  is the end date; tapping the start again makes it a single day. A day before
 *  the start swaps the two. A tap after a complete range begins again. */
export function pickRange(range: DateRange, iso: string): DateRange {
  if (range.end !== null) return { start: iso, end: null };
  return iso >= range.start ? { start: range.start, end: iso } : { start: iso, end: range.start };
}

/** How many days a range covers, both ends counted. */
export function dayCount({ start, end }: DateRange): number {
  return Math.round((parseDay(end ?? start).getTime() - parseDay(start).getTime()) / 86_400_000) + 1;
}

/** Add or remove one day from a custom selection, kept in date order. */
export function toggleDate(dates: string[], iso: string): string[] {
  return dates.includes(iso) ? dates.filter((d) => d !== iso) : [...dates, iso].sort();
}

/** Every day from start to end, inclusive. */
export function daysInRange({ start, end }: DateRange): string[] {
  const out: string[] = [];
  let day = parseDay(start);
  const last = end ?? start;
  while (isoDay(day) <= last && out.length < 366) {
    out.push(isoDay(day));
    day = addDays(day, 1);
  }
  return out;
}

export interface Booking {
  date: string;
  /** Set when one booking covers a run of days. */
  until?: string;
}

/** A range is one daily series; custom dates are one booking each, so the meal
 *  lands on exactly the days chosen and each can be changed on its own. */
export function bookingsFor(custom: boolean, range: DateRange, dates: string[]): Booking[] {
  if (custom) return dates.map((date) => ({ date }));
  return range.end && range.end > range.start
    ? [{ date: range.start, until: range.end }]
    : [{ date: range.start }];
}
