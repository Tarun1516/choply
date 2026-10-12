// RFC3339 helpers, period-reset math for usage counters.
import type { PlanTier } from '../types/enums';
import { PLANS } from '../constants/plans';

/** Format a Date as RFC 3339 UTC. */
export function toRfc3339(d: Date = new Date()): string {
  return d.toISOString();
}

/** Parse an RFC 3339 string into a Date. */
export function fromRfc3339(s: string): Date {
  return new Date(s);
}

/** Start of the current day (UTC) as a Date. */
export function startOfDay(d: Date = new Date()): Date {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}

/** Start of the current month (UTC) as a Date. */
export function startOfMonth(d: Date = new Date()): Date {
  const x = new Date(d);
  x.setUTCDate(1);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}

/** Period start for a given period kind. */
export function periodStart(kind: 'daily' | 'monthly', now: Date = new Date()): Date {
  return kind === 'daily' ? startOfDay(now) : startOfMonth(now);
}

/** When the current period resets (next day/month start). */
export function periodResetAt(kind: 'daily' | 'monthly', now: Date = new Date()): string {
  const start = periodStart(kind, now);
  if (kind === 'daily') {
    const next = new Date(start);
    next.setUTCDate(next.getUTCDate() + 1);
    return toRfc3339(next);
  }
  const next = new Date(start);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return toRfc3339(next);
}

/** Memory retention cutoff for a plan (null = full history). */
export function memoryRetentionCutoff(tier: PlanTier, now: Date = new Date()): Date | null {
  const days = PLANS[tier].memoryRetentionDays;
  if (days < 0) return null; // full history
  const cutoff = new Date(now);
  cutoff.setUTCDate(cutoff.getUTCDate() - days);
  return cutoff;
}

/** Chat retention cutoff for a plan (null = unlimited). */
export function chatRetentionCutoff(tier: PlanTier, now: Date = new Date()): Date | null {
  const days = PLANS[tier].chatRetentionDays;
  if (days < 0) return null;
  const cutoff = new Date(now);
  cutoff.setUTCDate(cutoff.getUTCDate() - days);
  return cutoff;
}