// How a plan price is displayed — pure, and free of React Native imports so
// the node test project can load it (endpoints.ts pulls in the API client and
// the RN stack; a display rule should not need any of that to be testable).
import { PRICING, type PlanTier } from '@choply/shared';

export interface PriceFormat {
  /** Word for a custom-priced tier ("Custom"). */
  custom: string;
  perMonth: string;
  perYear: string;
}

/** A plan's price for one term. Never prints `undefined`: an unparseable or
 *  missing server price falls back to the shipped PRICING constant, and a
 *  custom-priced tier says so in words. */
export function planPriceLabel(
  plan: { id: string; monthlyInr: number; yearlyInr: number },
  term: 'monthly' | 'yearly',
  format: PriceFormat,
): string {
  const raw = term === 'monthly' ? plan.monthlyInr : plan.yearlyInr;
  if (raw === -1) return format.custom;
  const fallback = PRICING[plan.id as PlanTier]?.[term === 'monthly' ? 'monthlyInr' : 'yearlyInr'];
  const n = Number.isFinite(raw) ? raw : fallback;
  if (n === undefined || !Number.isFinite(n) || n < 0) return format.custom;
  return `₹${n.toLocaleString('en-IN')}${term === 'monthly' ? format.perMonth : format.perYear}`;
}
