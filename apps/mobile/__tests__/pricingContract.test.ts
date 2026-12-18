// Pricing must never render "₹undefined".
//
// The paywall showed ₹undefined/mo for every plan while the pricing page (same
// endpoint, different field access) was correct. Two invariants keep that from
// coming back silently:
//   1. the API's plan objects carry the exact field names the client reads;
//   2. the display helper prints a real price for every tier/term, including
//      when the server sends a missing or non-numeric price.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRICING, type PlanTier } from '@choply/shared';
import { planPriceLabel } from '../lib/planPrice';

const FORMAT = { custom: 'Custom', perMonth: '/mo', perYear: '/yr' };
const TIERS: PlanTier[] = ['free', 'pro', 'ai_pro_plus', 'team', 'enterprise'];

describe('pricing contract', () => {
  it('the API sends the field names the client reads', () => {
    const src = readFileSync(resolve(__dirname, '../../api/src/routes/billing.ts'), 'utf8');
    const start = src.indexOf("'/plans'");
    expect(start).toBeGreaterThan(-1);
    const handler = src.slice(start, start + 700);
    expect(handler).toContain('monthlyInr');
    expect(handler).toContain('yearlyInr');
    expect(handler).toContain('features');
  });

  it('every plan and term prints a real price, matching PRICING', () => {
    for (const tier of TIERS) {
      for (const term of ['monthly', 'yearly'] as const) {
        const label = planPriceLabel(
          { id: tier, monthlyInr: PRICING[tier].monthlyInr, yearlyInr: PRICING[tier].yearlyInr },
          term,
          FORMAT,
        );
        expect(label).not.toMatch(/undefined|NaN/);
        if (PRICING[tier].monthlyInr >= 0) {
          const n = term === 'monthly' ? PRICING[tier].monthlyInr : PRICING[tier].yearlyInr;
          expect(label).toBe(`₹${n.toLocaleString('en-IN')}${term === 'monthly' ? '/mo' : '/yr'}`);
        } else {
          expect(label).toBe('Custom');
        }
      }
    }
  });

  it('a missing or non-numeric server price falls back to PRICING, never undefined', () => {
    const broken = { id: 'pro', monthlyInr: undefined as unknown as number, yearlyInr: Number.NaN };
    expect(planPriceLabel(broken, 'monthly', FORMAT)).toBe(`₹${PRICING.pro.monthlyInr.toLocaleString('en-IN')}/mo`);
    expect(planPriceLabel(broken, 'yearly', FORMAT)).toBe(`₹${PRICING.pro.yearlyInr.toLocaleString('en-IN')}/yr`);
  });
});
