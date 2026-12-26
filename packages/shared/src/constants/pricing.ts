// PRD §8 prices + add-on catalog — mirrors docs/01-PRD.md §8 exactly.
import type { PlanTier, AddonType } from '../types/enums';
import type { BillingTerm } from '../utils/subscription';

export interface PlanPricing {
  tier: PlanTier;
  monthlyInr: number;
  yearlyInr: number;
  /** Absent where the tier is not sold weekly. */
  weeklyInr?: number;
  /** One-time price. Absent where the tier is not sold for life. */
  lifetimeInr?: number;
  audience: string;
}

export const PRICING: Record<PlanTier, PlanPricing> = {
  free: { tier: 'free', monthlyInr: 0, yearlyInr: 0, audience: 'Try, save, habit' },
  pro: { tier: 'pro', monthlyInr: 349, yearlyInr: 2999, weeklyInr: 129, lifetimeInr: 7999, audience: 'Home cooks who save a lot + light AI' },
  // Repriced 2026-10-23: ₹699/₹5,999 → ₹899/₹7,999 alongside the partner-minute
  // cut (1,000 → 250). At the blended ~₹1.58/min phase_auto rate, 250 minutes
  // costs ~₹395 against ~₹764 net of the 15% store fee — a safe margin, where
  // 1,000 minutes was ~2.7× underwater. Yearly keeps the ~26% discount band.
  ai_pro_plus: { tier: 'ai_pro_plus', monthlyInr: 899, yearlyInr: 7999, weeklyInr: 329, audience: 'Daily cooks: live partner + all agents' },
  team: { tier: 'team', monthlyInr: 2499, yearlyInr: 22999, audience: 'Families++ / cloud kitchens / small hotels / restaurants' },
  enterprise: { tier: 'enterprise', monthlyInr: -1, yearlyInr: -1, audience: 'Hotel groups, multi-outlet — not self-serve' },
};

export interface AddonPricing {
  id: AddonType;
  priceInr: number;
  description: string;
}

export const ADDONS: AddonPricing[] = [
  { id: 'partner_min_60', priceInr: 99, description: 'Cooking Partner +60 min' },
  { id: 'partner_min_300', priceInr: 399, description: 'Cooking Partner +300 min' },
  { id: 'extra_seat', priceInr: 149, description: 'Extra Team seat / mo' },
  { id: 'extra_workspace', priceInr: 2499, description: 'Extra workspace / mo' },
  { id: 'priority_voice', priceInr: 79, description: 'Priority voice pack / premium TTS / mo' },
];

/** Yearly discount % vs 12× monthly (for "save X%" badges). */
export function yearlySavingsPct(tier: PlanTier): number {
  const p = PRICING[tier];
  if (p.monthlyInr <= 0 || p.yearlyInr <= 0) return 0;
  return Math.round((1 - p.yearlyInr / (p.monthlyInr * 12)) * 100);
}

/** Free trial on the yearly plan, for people who have never subscribed. */
export const TRIAL = { days: 7, tiers: ['pro', 'ai_pro_plus'] as const, term: 'yearly' as const };

/** Shown once, when a first-time visitor closes the upgrade screen. Lifetime is
 *  Pro only and the offer is too: AI tiers carry a running cost per month. */
export const CLOSING_OFFER = { tier: 'pro' as const, term: 'yearly' as const, percentOff: 30 };

/** The first-year price under the closing offer, rounded down to the rupee. */
export function closingOfferInr(): number {
  return Math.floor((PRICING[CLOSING_OFFER.tier].yearlyInr * (100 - CLOSING_OFFER.percentOff)) / 100);
}

/** What a tier costs for a term, or undefined when it is not sold that way. */
export function priceInrFor(tier: PlanTier, term: BillingTerm): number | undefined {
  const p = PRICING[tier];
  const inr = { weekly: p.weeklyInr, monthly: p.monthlyInr, yearly: p.yearlyInr, lifetime: p.lifetimeInr }[term];
  return inr !== undefined && inr > 0 ? inr : undefined;
}
