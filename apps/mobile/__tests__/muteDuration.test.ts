// Mutes run from one minute upward.
import { describe, it, expect } from 'vitest';
import { muteUntil } from '../lib/muteDuration';

const now = Date.parse('2026-12-23T12:00:00Z');

describe('mute duration', () => {
  it('covers minutes through weeks', () => {
    expect(muteUntil(1, 'minutes', now)).toBe('2026-12-23T12:01:00.000Z');
    expect(muteUntil(8, 'hours', now)).toBe('2026-12-23T20:00:00.000Z');
    expect(muteUntil(2, 'days', now)).toBe('2026-12-25T12:00:00.000Z');
    expect(muteUntil(1, 'weeks', now)).toBe('2026-12-30T12:00:00.000Z');
  });

  it('refuses anything that is not a whole duration', () => {
    for (const amount of [0, -5, 1.5, Number.NaN]) expect(muteUntil(amount, 'minutes', now)).toBeNull();
  });
});
