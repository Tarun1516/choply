export interface SubscriptionAccessRow {
  status: string;
  currentPeriodEnd?: Date | null;
  gracePeriodEndsAt?: Date | null;
  cancelAtPeriodEnd?: boolean;
}

/** How long a period that has ended may keep entitlement while the payment
 *  rail's renewal webhook is still in flight. Deliberately short: it covers a
 *  late webhook, not an unpaid month. */
export const RECONCILIATION_GRACE_MS = 48 * 60 * 60 * 1000;

export function hasSubscriptionAccess(
  sub: SubscriptionAccessRow | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!sub) return false;
  const at = now.getTime();
  if (sub.status === 'past_due') {
    return sub.gracePeriodEndsAt != null && sub.gracePeriodEndsAt.getTime() > at;
  }
  if (sub.status !== 'active' && sub.status !== 'trialing') return false;
  // An already-charged period that has not been rolled forward yet must not
  // empty the library of a paying customer: keep access for a short window
  // while the renewal is reconciled. A cancellation the user asked for is
  // different — that must lapse at the period end it was scheduled for.
  if (sub.currentPeriodEnd == null) return true;
  const end = sub.currentPeriodEnd.getTime();
  if (end > at) return true;
  return sub.cancelAtPeriodEnd !== true && end > at - RECONCILIATION_GRACE_MS;
}

export function subscriptionGraceEnd(
  status: string,
  currentPeriodEnd: Date | null | undefined,
  now: Date = new Date(),
): Date | null {
  if (status !== 'past_due') return null;
  const base = Math.max(now.getTime(), currentPeriodEnd?.getTime() ?? 0);
  return new Date(base + 3 * 24 * 60 * 60 * 1000);
}
