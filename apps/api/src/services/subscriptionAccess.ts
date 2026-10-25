export interface SubscriptionAccessRow {
  status: string;
  currentPeriodEnd?: Date | null;
  gracePeriodEndsAt?: Date | null;
}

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
  return sub.currentPeriodEnd == null || sub.currentPeriodEnd.getTime() > at;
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
