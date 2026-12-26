// Subscription billing math (FR-7.2). Pure functions — no I/O.

export type SubscriptionTerm = 'weekly' | 'monthly' | 'yearly';
/** Everything that can be bought, including the one-time purchase. */
export type BillingTerm = SubscriptionTerm | 'lifetime';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Discount percentage saved by paying yearly vs monthly, rounded to 1 decimal.
 * Returns 0 if either input is non-positive or yearly is not cheaper.
 */
export function discountPercent(monthly: number, yearly: number): number {
  if (monthly <= 0 || yearly <= 0) return 0;
  const fullYear = monthly * 12;
  if (yearly >= fullYear) return 0;
  return Math.round(((fullYear - yearly) / fullYear) * 1000) / 10;
}

/**
 * Returns the next billing date for a subscription.
 * - weekly → +7 days
 * - monthly → +1 month from currentPeriodEnd
 * - yearly → +1 year from currentPeriodEnd
 */
export function nextBillingDate(currentPeriodEnd: Date, term: SubscriptionTerm): Date {
  const d = new Date(currentPeriodEnd.getTime());
  if (term === 'weekly') {
    d.setUTCDate(d.getUTCDate() + 7);
  } else if (term === 'monthly') {
    d.setUTCMonth(d.getUTCMonth() + 1);
  } else {
    d.setUTCFullYear(d.getUTCFullYear() + 1);
  }
  return d;
}

/**
 * Proration for an upgrade mid-cycle (Stripe-style).
 * Returns the integer minor units to charge immediately.
 * If the period is 0 or negative, returns 0.
 */
export function prorationAmount(planMonthlyMinor: number, daysUsed: number, daysInPeriod: number): number {
  if (daysInPeriod <= 0) return 0;
  const clampedUsed = Math.max(0, Math.min(daysUsed, daysInPeriod));
  const unusedFraction = (daysInPeriod - clampedUsed) / daysInPeriod;
  return Math.round(planMonthlyMinor * unusedFraction);
}

/** Helper: days in the current period between two dates (calendar). */
export function daysBetween(start: Date, end: Date): number {
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / MS_PER_DAY));
}
