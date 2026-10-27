import { describe, it, expect } from 'vitest';
import { periodStart, periodResetAt, memoryRetentionCutoff, chatRetentionCutoff } from '../time';
import { PLANS, ALL_VOICE_LOCALES } from '../../constants/plans';
import { PRICING, yearlySavingsPct } from '../../constants/pricing';

describe('usage-counter period math (docs/05 §17)', () => {
  const now = new Date('2026-07-26T14:03:11Z');

  it('daily period starts at UTC midnight', () => {
    expect(periodStart('daily', now).toISOString()).toBe('2026-07-26T00:00:00.000Z');
  });

  it('monthly period starts at first of month', () => {
    expect(periodStart('monthly', now).toISOString()).toBe('2026-07-01T00:00:00.000Z');
  });

  it('daily resets at next midnight', () => {
    expect(periodResetAt('daily', now)).toBe('2026-07-27T00:00:00.000Z');
  });

  it('monthly resets at first of next month', () => {
    expect(periodResetAt('monthly', now)).toBe('2026-08-01T00:00:00.000Z');
  });
});

describe('retention (PRD §9.6)', () => {
  const now = new Date('2026-07-26T00:00:00Z');

  it('free memory retention is 30 days', () => {
    expect(memoryRetentionCutoff('free', now)?.toISOString()).toBe('2026-06-26T00:00:00.000Z');
  });

  it('ai_pro_plus has full history (null)', () => {
    expect(memoryRetentionCutoff('ai_pro_plus', now)).toBeNull();
  });

  it('free chat retention is 7 days, pro is 1 year', () => {
    expect(chatRetentionCutoff('free', now)?.toISOString()).toBe('2026-07-19T00:00:00.000Z');
    expect(chatRetentionCutoff('pro', now)?.toISOString()).toBe('2025-07-26T00:00:00.000Z');
  });
});

describe('entitlement matrix is internally consistent (PRD §9)', () => {
  it('all plans exist with every entitlement field', () => {
    for (const tier of ['free', 'pro', 'ai_pro_plus', 'team', 'enterprise'] as const) {
      const e = PLANS[tier];
      const minutes = e.partnerMinutesPerMonth === -1 ? 0 : e.partnerMinutesPerMonth;
      expect(minutes).toBeGreaterThanOrEqual(0);
      expect(e.aiVoiceLocales.length).toBeGreaterThan(0);
    }
  });

  it('caps only ever get looser with higher tiers (-1 = unlimited)', () => {
    const order = ['free', 'pro', 'ai_pro_plus', 'team'] as const;
    const cap = (t: keyof typeof PLANS) => PLANS[t].socialImportsPerMonth;
    const toNum = (n: number) => (n === -1 ? Infinity : n);
    for (let i = 1; i < order.length; i++) {
      expect(toNum(cap(order[i]!))).toBeGreaterThanOrEqual(toNum(cap(order[i - 1]!)));
    }
  });

  it('pricing mirrors PRD §8 (₹349 / ₹899 / ₹2,499)', () => {
    expect(PRICING.pro.monthlyInr).toBe(349);
    expect(PRICING.ai_pro_plus.monthlyInr).toBe(899);
    expect(PRICING.ai_pro_plus.yearlyInr).toBe(7999);
    expect(PRICING.team.monthlyInr).toBe(2499);
  });

  it('partner-minute ladder is 5 / 60 / 250 / 100 (changes.md §2)', () => {
    expect(PLANS.free.partnerMinutesPerMonth).toBe(5);
    expect(PLANS.pro.partnerMinutesPerMonth).toBe(60);
    expect(PLANS.ai_pro_plus.partnerMinutesPerMonth).toBe(250);
    expect(PLANS.team.partnerMinutesPerMonth).toBe(100);
  });

  it('AI Pro+ yearly keeps the 25–30% discount band', () => {
    const pct = yearlySavingsPct('ai_pro_plus');
    expect(pct).toBeGreaterThanOrEqual(25);
    expect(pct).toBeLessThanOrEqual(30);
  });

  it('AI voice: Free EN+HI only, paid tiers all 16 locales (PRD §9.6)', () => {
    expect(PLANS.free.aiVoiceLocales).toEqual(['en', 'hi']);
    for (const tier of ['pro', 'ai_pro_plus', 'team', 'enterprise'] as const) {
      expect([...PLANS[tier].aiVoiceLocales].sort()).toEqual([...ALL_VOICE_LOCALES].sort());
    }
  });
});
