import { createDbClient } from '@choply/db';

/**
 * Shared DB handle for the Cooking Partner agents worker — service role,
 * `DATABASE_URL` only (workers are RLS-exempt per docs/05 §12 svc rows).
 *
 * Kept as a factory rather than a module singleton on purpose: the supervisor
 * runs one instance per active session inside a long-lived poll loop, so a
 * cached client would pin a single pooled connection across every session.
 * `createDbClient` caps its pool at 10 (packages/db/src/client.ts).
 *
 * This module was previously missing, which left three import sites
 * (agentWorker.ts, sessionSupervisor.ts, toolRouter.ts) unresolvable and the
 * whole `agents/` tree excluded from typecheck by tsconfig include list.
 */
export function db() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL not set');
  return createDbClient(url);
}

/** Convenience alias so type-only positions read as a client, not a factory. */
export type AgentDb = ReturnType<typeof db>;