// A session ends only after 45 days without opening the app.
import { describe, it, expect } from 'vitest';
import { forgetActivity, hasBeenAwayTooLong, isStale, markActive, LAST_ACTIVE_KEY } from '../lib/inactivity';
import { storageSet } from '../lib/storage';

const DAY = 86_400_000;

describe('inactivity sign-out', () => {
  const now = Date.parse('2026-12-23T12:00:00Z');

  it('keeps a session used within 45 days', () => {
    expect(isStale(String(now - DAY), now)).toBe(false);
    expect(isStale(String(now - 45 * DAY), now)).toBe(false);
    expect(isStale(null, now)).toBe(false);
    expect(isStale('not a number', now)).toBe(false);
  });

  it('ends one left closed for longer', () => {
    expect(isStale(String(now - 45 * DAY - 1), now)).toBe(true);
  });

  it('is reset by using the app, and forgotten on sign-out', async () => {
    await storageSet(LAST_ACTIVE_KEY, String(Date.now() - 60 * DAY));
    expect(await hasBeenAwayTooLong()).toBe(true);
    await markActive();
    expect(await hasBeenAwayTooLong()).toBe(false);
    await forgetActivity();
    expect(await hasBeenAwayTooLong()).toBe(false);
  });
});
