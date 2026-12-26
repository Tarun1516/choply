// RRULE subset engine for recurring meals (FR-5.1, docs/05 §10).
// Supports FREQ=DAILY|WEEKLY|MONTHLY, INTERVAL, BYDAY (weekly), COUNT,
// UNTIL. Materialization produces concrete occurrence dates; per-occurrence
// overrides live as calendar_exceptions rows (skip/move/servings), never as
// edits to the series itself.
import { LIMITS } from '../constants/limits';

export interface RecurrenceParts {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  interval: number;
  byday: string[]; // MO TU WE TH FR SA SU
  count: number | null;
  until: string | null; // YYYY-MM-DD
}

const DAY_INDEX: Record<string, number> = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 0 };

/** Parse a compact RRULE string. Throws on unsupported/ malformed input. */
export function parseRrule(rule: string): RecurrenceParts {
  const parts: Record<string, string> = {};
  for (const seg of rule.split(';')) {
    const [k, v] = seg.split('=', 2);
    if (!k || !v) throw new Error(`malformed RRULE segment '${seg}'`);
    parts[k.trim().toUpperCase()] = v.trim().toUpperCase();
  }
  const freq = parts.FREQ;
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY') {
    throw new Error(`unsupported FREQ '${freq}' (use DAILY|WEEKLY|MONTHLY)`);
  }
  const interval = parts.INTERVAL ? Number(parts.INTERVAL) : 1;
  if (!Number.isInteger(interval) || interval < 1 || interval > 52) throw new Error('INTERVAL must be an integer 1..52');
  const byday = parts.BYDAY ? parts.BYDAY.split(',').filter((d) => DAY_INDEX[d] !== undefined) : [];
  if (parts.BYDAY && byday.length === 0) throw new Error(`BYDAY values must be ${Object.keys(DAY_INDEX).join('|')}`);
  const count = parts.COUNT ? Number(parts.COUNT) : null;
  if (count !== null && (!Number.isInteger(count) || count < 1)) throw new Error('COUNT must be a positive integer');
  // Both spellings are in stored rules: the app writes YYYY-MM-DD, and ending a
  // series on the server writes RFC 5545's YYYYMMDD. An unread UNTIL used to
  // be ignored, so a series that had been ended carried on for ever.
  const until = parts.UNTIL?.replace(/^(\d{4})(\d{2})(\d{2})(T.*)?$/, '$1-$2-$3') ?? null;
  if (until !== null && !/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new Error('UNTIL must be a date');
  return { freq, interval, byday, count, until };
}

function toUtcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Materialize occurrences for a recurring entry between two dates (inclusive),
 * capped at LIMITS.maxRecurrenceOccurrences. `start` is the series anchor
 * (the first booking's date). Iterates DAY-level so weekly BYDAY sets emit
 * every matching weekday inside each active week; INTERVAL gates whole
 * weeks (WEEKLY) / months (MONTHLY) relative to the anchor.
 */
export function materializeOccurrences(
  ruleStr: string,
  start: string,
  from: string,
  to: string,
): string[] {
  const rule = parseRrule(ruleStr);
  const out: string[] = [];
  const fromDate = new Date(`${from}T00:00:00Z`);
  const toDate = new Date(`${to}T23:59:59Z`);
  const untilDate = rule.until ? new Date(`${rule.until}T23:59:59Z`) : null;
  const anchor = new Date(`${start}T00:00:00Z`);

  const cursor = new Date(anchor);
  let emitted = 0;

  while (cursor <= toDate) {
    if (untilDate && cursor > untilDate) break;
    if (rule.count !== null && emitted >= rule.count) break;
    if (out.length >= LIMITS.maxRecurrenceOccurrences) break;

    const daysFromAnchor = Math.floor((cursor.getTime() - anchor.getTime()) / 86_400_000);
    const weekIndex = Math.floor(daysFromAnchor / 7);
    const monthIndex =
      (cursor.getUTCFullYear() - anchor.getUTCFullYear()) * 12 +
      (cursor.getUTCMonth() - anchor.getUTCMonth());

    const matches =
      rule.freq === 'DAILY'
        ? daysFromAnchor % rule.interval === 0
        : rule.freq === 'WEEKLY'
          ? weekIndex % rule.interval === 0 &&
            (rule.byday.length === 0 || rule.byday.some((d) => cursor.getUTCDay() === DAY_INDEX[d]))
          : monthIndex % rule.interval === 0 &&
            cursor.getUTCDate() === anchor.getUTCDate();

    if (matches && cursor >= fromDate) {
      out.push(toUtcDate(cursor));
      emitted++;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1); // day-level walk
  }
  return out;
}
