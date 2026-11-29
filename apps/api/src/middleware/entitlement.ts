// Middleware 5 — entitlement (spec §1.7, §5.1): plan gate + usage counter
// checks. Reads the SAME typed constants as GET /billing/entitlements
// (@choply/shared/constants/plans.ts) — single source of truth.
import type { MiddlewareHandler } from 'hono';
import { PLANS, periodStart, periodResetAt, type PlanTier } from '@choply/shared';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { err } from './errors';
import { hasSubscriptionAccess } from '../services/subscriptionAccess';

export type CounterKey =
  | 'imports'
  | 'voiceNotes'
  | 'discoveryMsgs'
  | 'partnerMinutes'
  | 'agentRuns'
  | 'pantryItems'
  | 'shareLinks'
  | 'reminders'
  // §9.8 (new_features.md): NF5 community substitution graph lookups (daily),
  // NF2 heirloom recordings (monthly).
  | 'substitutionLookups'
  | 'heirloomRecordings';

/** Where the plan for a caller comes from (billingService resolves actuals). */
export interface EntitlementContext {
  tier: PlanTier;
}

declare module 'hono' {
  interface ContextVariableMap {
    entitlement: EntitlementContext;
    db: DbClient | null;
  }
}

/** Resolve the caller's plan tier (subscriptions table → PLANS constants). */
export async function resolveTier(db: DbClient | null, userId: string): Promise<PlanTier> {
  if (!db) return 'free';
  const sub = await db.query.subscriptions.findFirst({
    where: (s, { and, inArray, eq }) =>
      and(eq(s.userId, userId), inArray(s.status, ['active', 'trialing', 'past_due'])),
    orderBy: (s, { desc }) => [desc(s.createdAt)],
  });
  if (!hasSubscriptionAccess(sub)) return 'free';
  const plan = sub?.planTier as PlanTier | undefined;
  return plan && plan in PLANS ? plan : 'free';
}

export function entitlement(): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    const user = c.get('user');
    const db = c.get('db') as DbClient | null;
    c.set('entitlement', { tier: await resolveTier(db, user.id) });
    await next();
  };
}

