import type { DbClient } from '@choply/db';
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

/**
 * The row that entitles this user now, or null. A recurring plan wins while it
 * is good; otherwise a lifetime purchase applies. Lifetime rows use their own
 * rail so renewal, cancellation and expiry events never touch them, and lifetime
 * is sold for Pro only, so it can never outrank a recurring plan.
 */
export async function findEntitledSubscription(db: DbClient, userId: string) {
  const recurring = await db.query.subscriptions.findFirst({
    where: (row, { and, inArray, eq, ne }) =>
      and(eq(row.userId, userId), inArray(row.status, ['active', 'trialing', 'past_due']), ne(row.rail, 'lifetime')),
    orderBy: (row, { desc }) => [desc(row.createdAt)],
  });
  if (recurring && hasSubscriptionAccess(recurring)) return recurring;
  return findLifetime(db, userId);
}

/** The caller's lifetime purchase, unless it was refunded. */
export async function findLifetime(db: DbClient, userId: string) {
  const row = await db.query.subscriptions.findFirst({
    where: (r, { and, eq }) => and(eq(r.userId, userId), eq(r.rail, 'lifetime'), eq(r.status, 'active')),
  });
  return row?.rail === 'lifetime' && row.status === 'active' ? row : null;
}

/** Trials and the closing offer are for people who have never subscribed. */
export async function hasSubscribedBefore(db: DbClient, userId: string): Promise<boolean> {
  const row = await db.query.subscriptions.findFirst({ where: (r, { eq }) => eq(r.userId, userId) });
  return Boolean(row);
}
