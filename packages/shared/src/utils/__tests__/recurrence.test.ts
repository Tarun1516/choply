// Recurrence engine tests (FR-5.1 recurring meals, docs/05 §10).
import { describe, it, expect } from 'vitest';
import { parseRrule, materializeOccurrences } from '../recurrence';

describe('parseRrule', () => {
  it('parses a weekly BYDAY rule with defaults', () => {
    expect(parseRrule('FREQ=WEEKLY;BYDAY=MO,WE')).toEqual({
      freq: 'WEEKLY', interval: 1, byday: ['MO', 'WE'], count: null, until: null,
    });
  });

  it('parses interval/count/until', () => {
    const r = parseRrule('FREQ=DAILY;INTERVAL=2;COUNT=5');
    expect(r.interval).toBe(2);
    expect(r.count).toBe(5);
    const r2 = parseRrule('FREQ=WEEKLY;UNTIL=2026-12-31');
    expect(r2.until).toBe('2026-12-31');
  });

  it.each([
    ['FREQ=YEARLY', 'unsupported FREQ'],
    ['FREQ=WEEKLY;BYDAY=XX', 'BYDAY values'],
    ['FREQ=DAILY;INTERVAL=0', 'INTERVAL'],
    ['garbage', 'malformed RRULE segment'],
  ])('%s throws cleanly', (rule, msg) => {
    expect(() => parseRrule(rule)).toThrow(msg);
  });
});

describe('materializeOccurrences', () => {
  it('expands weekly MO/WE within a window, anchored correctly', () => {
    // 2026-08-03 is a Monday.
    const dates = materializeOccurrences('FREQ=WEEKLY;BYDAY=MO,WE', '2026-08-03', '2026-08-01', '2026-08-16');
    expect(dates).toEqual(['2026-08-03', '2026-08-05', '2026-08-10', '2026-08-12']);
  });

  it('daily with COUNT stops after n occurrences even past window edges', () => {
    const dates = materializeOccurrences('FREQ=DAILY;COUNT=3', '2026-09-01', '2026-01-01', '2026-12-31');
    expect(dates).toEqual(['2026-09-01', '2026-09-02', '2026-09-03']);
  });

  it('respects UNTIL before the window end', () => {
    const dates = materializeOccurrences('FREQ=DAILY;UNTIL=2026-09-05', '2026-09-01', '2026-01-01', '2026-12-31');
    expect(dates).toHaveLength(5);
    expect(dates[dates.length - 1]).toBe('2026-09-05');
  });

  it('monthly keeps the day-of-month across months', () => {
    const dates = materializeOccurrences('FREQ=MONTHLY', '2026-01-15', '2026-01-01', '2026-04-30');
    expect(dates).toEqual(['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15']);
  });

  it('is bounded — pathological windows cannot hang CI', () => {
    const dates = materializeOccurrences('FREQ=DAILY', '2020-01-01', '2000-01-01', '2100-01-01');
    expect(dates.length).toBeLessThanOrEqual(180); // maxRecurrenceOccurrences
  });

  it('stops at UNTIL written either way', () => {
    for (const until of ['2026-09-03', '20260903', '20260903T235959Z']) {
      expect(materializeOccurrences(`FREQ=DAILY;UNTIL=${until}`, '2026-09-01', '2026-09-01', '2026-09-30')).toEqual([
        '2026-09-01', '2026-09-02', '2026-09-03',
      ]);
    }
    expect(() => parseRrule('FREQ=DAILY;UNTIL=soon')).toThrow('UNTIL');
  });
});
