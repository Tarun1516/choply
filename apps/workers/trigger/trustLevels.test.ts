// Trust-level rules: thresholds promote, abuse flags hold a member back,
// and a level is never lowered automatically.
import { describe, expect, it } from 'vitest';
import { levelForActivity, nextLevel, TRUST_THRESHOLDS, type TrustActivity } from './trustLevels';

const base: TrustActivity = {
  daysActive: 0, postsRead: 0, postsWritten: 0, topicsReplied: 0, likesReceived: 0, likesGiven: 0, flagsAgainst: 0,
};

describe('levelForActivity', () => {
  it('a brand-new member is TL0', () => {
    expect(levelForActivity(base)).toBe(0);
  });

  it('reading a little lifts the posting cap (TL1)', () => {
    expect(levelForActivity({ ...base, daysActive: 1, postsRead: 30 })).toBe(1);
    expect(levelForActivity({ ...base, daysActive: 1, postsRead: 29 })).toBe(0);
  });

  it('sustained participation reaches TL2 and TL3', () => {
    const tl2 = { ...TRUST_THRESHOLDS.tl2 } as TrustActivity;
    expect(levelForActivity({ ...base, ...tl2, flagsAgainst: 0 })).toBe(2);
    const tl3 = { ...TRUST_THRESHOLDS.tl3 } as TrustActivity;
    expect(levelForActivity({ ...base, ...tl3, flagsAgainst: 0 })).toBe(3);
  });

  it('never grants TL4 automatically', () => {
    const huge = { ...base, daysActive: 9999, postsRead: 99999, postsWritten: 9999, topicsReplied: 999, likesReceived: 9999, likesGiven: 9999 };
    expect(levelForActivity(huge)).toBe(3);
    expect(nextLevel(2, huge)).toBe(3);
  });

  it('confirmed abuse flags hold a member at TL1 or below', () => {
    const tl3 = { ...TRUST_THRESHOLDS.tl3 } as TrustActivity;
    expect(levelForActivity({ ...base, ...tl3, flagsAgainst: 6 })).toBeLessThanOrEqual(1);
  });
});

describe('nextLevel', () => {
  it('promotes but never demotes', () => {
    expect(nextLevel(0, { ...base, daysActive: 1, postsRead: 30 })).toBe(1);
    expect(nextLevel(3, base)).toBe(3);
  });

  it('leaves staff-granted TL4 alone', () => {
    expect(nextLevel(4, base)).toBe(4);
  });
});
