// How a plan price is displayed — pure, and free of React Native imports so
// the node test project can load it (endpoints.ts pulls in the API client and
// the RN stack; a display rule should not need any of that to be testable).
import { PRICING, priceInrFor, type BillingTerm, type PlanTier } from '@uneats/shared';

export interface PriceFormat {
  /** Word for a custom-priced tier ("Custom"). */
  custom: string;
  perMonth: string;
  perYear: string;
  perWeek?: string;
  /** Suffix for a one-time price (" once"). */
  once?: string;
}

/** A plan's price for one term. Never prints `undefined`: an unparseable or
 *  missing server price falls back to the shipped PRICING constant, and a
 *  custom-priced tier says so in words. */
export function planPriceLabel(
  plan: { id: string; monthlyInr: number; yearlyInr: number; weeklyInr?: number | null; lifetimeInr?: number | null },
  term: BillingTerm,
  format: PriceFormat,
): string {
  const raw = { weekly: plan.weeklyInr, monthly: plan.monthlyInr, yearly: plan.yearlyInr, lifetime: plan.lifetimeInr }[term];
  if (raw === -1) return format.custom;
  const tier = plan.id as PlanTier;
  // Free is 0 monthly and yearly; priceInrFor answers only for real prices.
  const fallback = term === 'monthly' ? PRICING[tier]?.monthlyInr
    : term === 'yearly' ? PRICING[tier]?.yearlyInr
    : PRICING[tier] ? priceInrFor(tier, term) : undefined;
  const n = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
  if (n === undefined || !Number.isFinite(n) || n < 0) return format.custom;
  const suffix = { weekly: format.perWeek, monthly: format.perMonth, yearly: format.perYear, lifetime: format.once }[term];
  return `₹${n.toLocaleString('en-IN')}${suffix ?? ''}`;
}
