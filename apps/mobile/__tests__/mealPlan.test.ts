// Choosing the days of a planned meal, and what gets saved.
import { describe, it, expect } from 'vitest';
import { bookingsFor, dayCount, daysInRange, pickRange, toggleDate } from '../lib/mealPlan';

describe('meal dates', () => {
  it('takes a start date and then an end date', () => {
    const start = pickRange({ start: '2026-12-23', end: '2026-12-23' }, '2026-12-28');
    expect(start).toEqual({ start: '2026-12-28', end: null });
    expect(pickRange(start, '2026-12-31')).toEqual({ start: '2026-12-28', end: '2026-12-31' });
    // Any other day ends the range, in order, whatever the month or year.
    expect(pickRange(start, '2026-12-25')).toEqual({ start: '2026-12-25', end: '2026-12-28' });
    expect(pickRange(start, '2028-02-01')).toEqual({ start: '2026-12-28', end: '2028-02-01' });
  });

  it('takes the same day twice as start and end', () => {
    const first = pickRange({ start: '2026-12-23', end: '2026-12-23' }, '2026-12-23');
    expect(first).toEqual({ start: '2026-12-23', end: null });
    const second = pickRange(first, '2026-12-23');
    expect(second).toEqual({ start: '2026-12-23', end: '2026-12-23' });
    expect(dayCount(second)).toBe(1);
    expect(dayCount({ start: '2026-12-23', end: '2028-12-23' })).toBe(732);
  });

  it('counts every day of a range across a year end', () => {
    expect(daysInRange({ start: '2026-12-30', end: '2027-01-02' })).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(daysInRange({ start: '2026-12-30', end: null })).toEqual(['2026-12-30']);
  });

  it('keeps custom dates in order and removes a second tap', () => {
    const dates = toggleDate(toggleDate(['2026-12-25'], '2026-12-31'), '2026-12-24');
    expect(dates).toEqual(['2026-12-24', '2026-12-25', '2026-12-31']);
    expect(toggleDate(dates, '2026-12-25')).toEqual(['2026-12-24', '2026-12-31']);
  });

  it('saves a range as one series and custom dates one by one', () => {
    const range = { start: '2026-12-23', end: '2026-12-26' };
    expect(bookingsFor(false, range, [])).toEqual([{ date: '2026-12-23', until: '2026-12-26' }]);
    expect(bookingsFor(true, range, ['2026-12-24', '2026-12-31'])).toEqual([{ date: '2026-12-24' }, { date: '2026-12-31' }]);
  });
});
