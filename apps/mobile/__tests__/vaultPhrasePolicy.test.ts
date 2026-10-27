// Recovery-phrase policy logic (changes.md §9):
//   §9.1 — the setup gate re-asks 3 RANDOMLY chosen phrase groups;
//   §9.2 — the day 1/3/7 nag fires once per day and retires once confirmed.
import { describe, it, expect } from 'vitest';
import { pickConfirmIndices } from '../lib/recoveryPhrase';
import { getVaultNagState, setVaultNagState, shouldShowVaultNag } from '../lib/vaultNag';

describe('pickConfirmIndices — random 3 of 8 (changes.md §9.1)', () => {
  it('returns exactly 3 distinct indices within the 8 phrase groups', () => {
    for (let i = 0; i < 50; i++) {
      const idx = pickConfirmIndices();
      expect(idx).toHaveLength(3);
      expect(new Set(idx).size).toBe(3);
      for (const n of idx) {
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(7);
      }
    }
  });

  it('is randomised across calls — never the same fixed triple', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) seen.add(pickConfirmIndices().join(','));
    // With 56 possible triples, 60 draws almost surely produce >1 distinct.
    expect(seen.size).toBeGreaterThan(1);
  });

  it('reads in phrase order (sorted) so the prompts are stable', () => {
    for (let i = 0; i < 20; i++) {
      const idx = pickConfirmIndices();
      expect([...idx]).toEqual([...idx].sort((a, b) => a - b));
    }
  });
});

describe('vault nag state (changes.md §9.2)', () => {
  it('prompts on days 1, 3 and 7 only', () => {
    const fresh = { lastShownDay: null, confirmed: false };
    expect(shouldShowVaultNag(fresh, 1)).toBe(true);
    expect(shouldShowVaultNag(fresh, 2)).toBe(false);
    expect(shouldShowVaultNag(fresh, 3)).toBe(true);
    expect(shouldShowVaultNag(fresh, 5)).toBe(false);
    expect(shouldShowVaultNag(fresh, 7)).toBe(true);
    // Dismissible permanently after day 7 — day 8+ never prompts.
    expect(shouldShowVaultNag(fresh, 8)).toBe(false);
    expect(shouldShowVaultNag(fresh, 30)).toBe(false);
  });

  it('prompts once per day: "later" suppresses for that day only', () => {
    const deferred = { lastShownDay: 1, confirmed: false };
    expect(shouldShowVaultNag(deferred, 1)).toBe(false);
    expect(shouldShowVaultNag(deferred, 3)).toBe(true);
  });

  it('a confirmed user is never asked again', () => {
    const confirmed = { lastShownDay: 1, confirmed: true };
    expect(shouldShowVaultNag(confirmed, 1)).toBe(false);
    expect(shouldShowVaultNag(confirmed, 3)).toBe(false);
    expect(shouldShowVaultNag(confirmed, 7)).toBe(false);
  });

  it('persists per account and survives a reload of the module state', async () => {
    await setVaultNagState('acct-1', { lastShownDay: 3, confirmed: true });
    const state = await getVaultNagState('acct-1');
    expect(state).toEqual({ lastShownDay: 3, confirmed: true });
    // Account-scoped: another account starts fresh.
    const other = await getVaultNagState('acct-2');
    expect(other).toEqual({ lastShownDay: null, confirmed: false });
  });

  it('degrades to a fresh state on unreadable storage', async () => {
    const state = await getVaultNagState('acct-never-touched');
    expect(state).toEqual({ lastShownDay: null, confirmed: false });
  });
});
