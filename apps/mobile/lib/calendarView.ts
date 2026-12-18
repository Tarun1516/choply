// `useCalendarView` — FR-5.1 view modes (month / week / day) + the date maths
// the meal calendar tab needs. Kept in lib/ so the screen stays render-only and
// the grid/drag logic is unit-testable without a renderer.
//
// Dates are handled as LOCAL calendar days keyed by `YYYY-MM-DD` strings, never
// as UTC instants: a meal booked on the 5th must stay on the 5th for a cook in
// IST, and `toISOString()` would shift it a day for anyone east of Greenwich
// after 18:30. `isoDay()` is the single conversion point.

export type CalendarViewMode = 'month' | 'week' | 'day';

/** Local YYYY-MM-DD for a Date (no UTC shift). */
export function isoDay(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Parse a YYYY-MM-DD as a LOCAL date at midnight (not UTC). */
export function parseDay(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/** Add n days to a local date, DST-safe (setDate handles month/year rollover). */
export function addDays(d: Date, n: number): Date {
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  next.setDate(next.getDate() + n);
  return next;
}

export function isSameMonth(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
}

export interface DayCell {
  iso: string;
  date: number;
  /** True for days outside the focused month (rendered muted in month view). */
  outside: boolean;
  isToday: boolean;
}

/**
 * Build the 42-cell (6×7) grid a month view renders, Monday-first to match the
 * week strip. Always starts on the Monday on/before the 1st and ends on the
 * Sunday on/after the last day, so every month occupies a stable 6 rows and the
 * layout never jumps height as the user pages between months.
 */
export function monthGrid(anchor: Date, today: Date = new Date()): DayCell[] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7; // Monday = 0
  const start = addDays(first, -offset);
  const todayIso = isoDay(today);
  return Array.from({ length: 42 }, (_, i) => {
    const d = addDays(start, i);
    return {
      iso: isoDay(d),
      date: d.getDate(),
      outside: !isSameMonth(d, anchor),
      isToday: isoDay(d) === todayIso,
    };
  });
}

/** Seven cells for the week containing `anchor` (Monday-first). */
export function weekDays(anchor: Date, today: Date = new Date()): DayCell[] {
  const offset = (anchor.getDay() + 6) % 7;
  const start = addDays(anchor, -offset);
  const todayIso = isoDay(today);
  return Array.from({ length: 7 }, (_, i) => {
    const d = addDays(start, i);
    return { iso: isoDay(d), date: d.getDate(), outside: false, isToday: isoDay(d) === todayIso };
  });
}

/** The [from, to] window a view needs to fetch, inclusive. */
export function viewRange(anchor: Date, mode: CalendarViewMode): { from: string; to: string } {
  if (mode === 'day') {
    const iso = isoDay(anchor);
    return { from: iso, to: iso };
  }
  if (mode === 'week') {
    const cells = weekDays(anchor);
    return { from: cells[0]!.iso, to: cells[6]!.iso };
  }
  const cells = monthGrid(anchor);
  return { from: cells[0]!.iso, to: cells[41]!.iso };
}

/** Human title for the header: "November 2026", "24–30 Nov", "Tue 25 Nov". */
export function viewTitle(anchor: Date, mode: CalendarViewMode): string {
  if (mode === 'day') {
    return anchor.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  }
  if (mode === 'week') {
    const cells = weekDays(anchor);
    const a = parseDay(cells[0]!.iso);
    const b = parseDay(cells[6]!.iso);
    const aStr = a.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const bStr = b.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    return `${aStr} – ${bStr}`;
  }
  return anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

/** Step the anchor forward/back one unit of the current view. */
export function stepAnchor(anchor: Date, mode: CalendarViewMode, dir: -1 | 1): Date {
  if (mode === 'day') return addDays(anchor, dir);
  if (mode === 'week') return addDays(anchor, dir * 7);
  return new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
}

/** Entries grouped by ISO day — one pass, used by every view. */
export function groupByDay<T extends { date: string }>(entries: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const e of entries) {
    const key = e.date.slice(0, 10);
    const list = out.get(key);
    if (list) list.push(e);
    else out.set(key, [e]);
  }
  return out;
}

// ── Day timeline (FR-5.1 day view) ─────────────────────────────────────────
// A day is an hour grid, not a filtered week strip: the cook asks "what does
// today look like", and the answer is where each meal sits between 00:00 and
// 24:00. Slots have conventional meal hours (the same ones the API uses for
// reminder defaults), so a booked meal lands on the timeline at a believable
// time until per-entry times exist.

export const HOURS_IN_DAY = 24;

/** Conventional hour for each meal slot (24h). Mirrors the API's
 *  SLOT_MEAL_HOUR in routes/calendar.ts so reminders and the timeline agree. */
export const SLOT_HOUR: Record<string, number> = { breakfast: 8, lunch: 12, dinner: 19, snack: 17 };

export interface TimelineItem<T> {
  entry: T;
  /** 0-based hour row (0 = 00:00–01:00). */
  hour: number;
  slot: string;
}

/** The 24 hour labels a day view renders, "00:00" … "23:00". */
export function hourLabels(): string[] {
  return Array.from({ length: HOURS_IN_DAY }, (_, h) => `${String(h).padStart(2, '0')}:00`);
}

/** Bucket one day's entries into the hour grid, sorted by hour then slot.
 *  An entry with a chosen time frame sits at its real start hour; one without
 *  falls back to the slot's conventional mealtime. */
export function dayTimeline<T extends { slot: string; startMinute?: number | null }>(entries: T[]): Array<TimelineItem<T>> {
  return entries
    .map((entry) => {
      const slot = entry.slot.toLowerCase();
      const hour = entry.startMinute != null ? Math.floor(entry.startMinute / 60) : (SLOT_HOUR[slot] ?? 12);
      return { entry, hour: Math.min(Math.max(hour, 0), HOURS_IN_DAY - 1), slot };
    })
    .sort((a, b) => a.hour - b.hour || a.slot.localeCompare(b.slot));
}
