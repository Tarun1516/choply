import { describe, it, expect } from 'vitest';
import { hasSubscriptionAccess, subscriptionGraceEnd } from '../services/subscriptionAccess';

const now = new Date('2026-06-15T12:00:00Z');

describe('hasSubscriptionAccess', () => {
  it.each([
    ['active', new Date('2026-07-01T00:00:00Z'), 'pro access'],
    ['trialing', new Date('2026-07-01T00:00:00Z'), 'trial access'],
    ['active', null, 'perpetual access'],
  ])('%s with period end %s has access (%s)', (status, currentPeriodEnd, _label) => {
    expect(hasSubscriptionAccess({ status, currentPeriodEnd }, now)).toBe(true);
  });

  it.each([
    ['active', new Date('2026-06-01T00:00:00Z')],
    ['trialing', new Date('2026-06-01T00:00:00Z')],
    ['cancelled', new Date('2026-07-01T00:00:00Z')],
    ['expired', new Date('2026-07-01T00:00:00Z')],
  ])('%s with period end %s has no access', (status, currentPeriodEnd) => {
    expect(hasSubscriptionAccess({ status, currentPeriodEnd }, now)).toBe(false);
  });

  it('past_due needs a future grace window', () => {
    expect(hasSubscriptionAccess({ status: 'past_due', gracePeriodEndsAt: new Date('2026-06-16T12:00:00Z') }, now)).toBe(true);
    expect(hasSubscriptionAccess({ status: 'past_due', gracePeriodEndsAt: new Date('2026-06-14T12:00:00Z') }, now)).toBe(false);
    expect(hasSubscriptionAccess({ status: 'past_due', gracePeriodEndsAt: null }, now)).toBe(false);
  });

  it('null subscription has no access', () => {
    expect(hasSubscriptionAccess(null, now)).toBe(false);
  });
});

describe('subscriptionGraceEnd', () => {
  it('adds 3 days from now when the paid period already elapsed', () => {
    expect(subscriptionGraceEnd('past_due', new Date('2026-06-01T00:00:00Z'), now)).toEqual(new Date('2026-06-18T12:00:00Z'));
  });

  it('adds 3 days from the paid period end', () => {
    expect(subscriptionGraceEnd('past_due', new Date('2026-06-20T00:00:00Z'), now)).toEqual(new Date('2026-06-23T00:00:00Z'));
  });

  it('does not create a grace window for non-past_due states', () => {
    expect(subscriptionGraceEnd('active', new Date('2026-06-20T00:00:00Z'), now)).toBeNull();
  });
});
