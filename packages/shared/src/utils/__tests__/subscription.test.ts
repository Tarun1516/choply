// Unit tests for src/utils/subscription.ts

import { describe, it, expect } from 'vitest';
import { discountPercent, nextBillingDate, prorationAmount, daysBetween } from '../subscription';

describe('subscription billing math', () => {
  it('discountPercent: returns 0 for invalid inputs', () => {
    expect(discountPercent(0, 100)).toBe(0);
    expect(discountPercent(100, 0)).toBe(0);
    expect(discountPercent(-1, 100)).toBe(0);
  });

  it('discountPercent: returns 0 when yearly is not cheaper than monthly*12', () => {
    expect(discountPercent(100, 1200)).toBe(0); // 100*12 == 1200 → 0% off
    expect(discountPercent(100, 1300)).toBe(0); // yearly > monthly*12 → 0% off
  });

  it('discountPercent: computes percent saved, rounded to 1 decimal', () => {
    // 100*12 = 1200; yearly 1000 → 200/1200 = 16.666…% → 16.7
    expect(discountPercent(100, 1000)).toBe(16.7);
    // 200*12 = 2400; yearly 2000 → 400/2400 = 16.66…% → 16.7
    expect(discountPercent(200, 2000)).toBe(16.7);
    // 100*12 = 1200; yearly 600 → 600/1200 = 50%
    expect(discountPercent(100, 600)).toBe(50);
  });

  it('nextBillingDate: monthly advances one month', () => {
    const d = new Date('2026-01-15T00:00:00Z');
    const next = nextBillingDate(d, 'monthly');
    expect(next.toISOString().slice(0, 10)).toBe('2026-02-15');
  });

  it('nextBillingDate: yearly advances one year', () => {
    const d = new Date('2026-01-15T00:00:00Z');
    const next = nextBillingDate(d, 'yearly');
    expect(next.toISOString().slice(0, 10)).toBe('2027-01-15');
  });

  it('prorationAmount: mid-cycle upgrade returns the unused fraction', () => {
    // 30-day period, 10 days used, 20 unused → 20/30 = 2/3
    expect(prorationAmount(30_000, 10, 30)).toBe(20_000);
  });

  it('prorationAmount: 0 period returns 0', () => {
    expect(prorationAmount(30_000, 10, 0)).toBe(0);
  });

  it('prorationAmount: clamps daysUsed to [0, daysInPeriod]', () => {
    expect(prorationAmount(30_000, -5, 30)).toBe(30_000);
    expect(prorationAmount(30_000, 100, 30)).toBe(0);
  });

  it('daysBetween: returns positive int difference', () => {
    const a = new Date('2026-01-01T00:00:00Z');
    const b = new Date('2026-01-11T00:00:00Z');
    expect(daysBetween(a, b)).toBe(10);
  });

  it('daysBetween: returns 0 when end <= start', () => {
    const a = new Date('2026-01-10T00:00:00Z');
    const b = new Date('2026-01-01T00:00:00Z');
    expect(daysBetween(a, b)).toBe(0);
  });
});
