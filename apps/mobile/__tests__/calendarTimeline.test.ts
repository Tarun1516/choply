// Day-view timeline (FR-5.1): a day is an hour grid, and each planned meal
// lands on its slot's conventional hour.
import { describe, expect, it } from 'vitest';
import { SLOT_HOUR, dayTimeline, hourLabels } from '../lib/calendarView';

describe('day timeline', () => {
  it('labels every hour from 00:00 to 23:00', () => {
    const labels = hourLabels();
    expect(labels).toHaveLength(24);
    expect(labels[0]).toBe('00:00');
    expect(labels[23]).toBe('23:00');
  });

  it('places meals on their slot hour, sorted', () => {
    const items = dayTimeline([
      { id: 'd', slot: 'dinner' },
      { id: 'b', slot: 'breakfast' },
      { id: 's', slot: 'snack' },
      { id: 'l', slot: 'lunch' },
    ]);
    expect(items.map((i) => i.entry.id)).toEqual(['b', 'l', 's', 'd']);
    expect(items.map((i) => i.hour)).toEqual([
      SLOT_HOUR.breakfast, SLOT_HOUR.lunch, SLOT_HOUR.snack, SLOT_HOUR.dinner,
    ]);
  });

  it('accepts mixed-case slots and keeps an unknown slot inside the grid', () => {
    const [item] = dayTimeline([{ id: 'x', slot: 'BRUNCH' }]);
    expect(item!.hour).toBeGreaterThanOrEqual(0);
    expect(item!.hour).toBeLessThan(24);
  });
});
