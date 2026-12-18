// Drizzle client + RLS session binding.
// The API authenticates the caller via Clerk JWT and binds that identity to
// Postgres per request (`SET app.user_id`), so RLS (packages/db/rls) always
// evaluates with real identity via app_current_user_id().
// The service role is NEVER used here — only in apps/workers (API spec §5.2).
import { sql } from 'drizzle-orm';
import { createDbClient, type DbClient } from '@choply/db';
import type { Env } from './env';

export function getDb(env: Env): DbClient | null {
  const url = env.DATABASE_URL?.trim();
  if (!url) return null;
  // Guard the confusing failure mode: a parser that kept a trailing `# comment`
  // hands us a string starting with '#', and `postgres()` then throws
  // `TypeError: Invalid URL` from deep inside the driver on EVERY request
  // (including /health), where it reads as a generic 500. Fail with the fix.
  try {
    const parsed = new URL(url);
    if (!/^postgres(ql)?:$/.test(parsed.protocol)) throw new Error(`unexpected scheme "${parsed.protocol}"`);
  } catch {
    throw new Error(
      'DATABASE_URL is not a valid postgres:// URL. If it starts with "#", the value ' +
        'is an inline comment from .env being read as data — leave DATABASE_URL= empty ' +
        'to use the embedded local Postgres, or paste the real connection string.',
    );
  }
  // One client (and so one pool) per connection string, shared by every
  // request. A fresh `postgres()` per request leaks a pool of up to 10
  // connections each; the local embedded server has 100 slots, so a long
  // session or E2E run exhausted them and unrelated requests started failing
  // with "remaining connection slots are reserved". The workers runtime
  // already expects a long-lived client, so caching is also the production
  // shape. Keyed by URL so a test that swaps DATABASE_URL still gets its own.
  const cached = dbClients.get(url);
  if (cached) return cached;
  const client = createDbClient(url);
  dbClients.set(url, client);
  return client;
}

/** Cached clients by connection URL (see getDb). */
const dbClients = new Map<string, DbClient>();

/**
 * Bind the RLS identity for this request (`app.user_id` session var).
 * Fail-closed: when unset/invalid the helper app_current_user_id() returns
 * NULL and every owner/member policy denies. Uses set_config() with a bound
 * parameter so arbitrary Clerk subs can never inject SQL.
 */
export async function bindRlsUser(db: DbClient, userId: string): Promise<void> {
  // The caller MUST supply the request transaction, never a pooled root client.
  await db.execute(sql`select set_config('app.user_id', ${userId}, true)`);
}

/**
 * A DB client that may read `profiles.email`.
 *
 * The ordinary connection (app_user) has no SELECT privilege on that column:
 * RLS cannot hide one column, so a leaked credential or an injection under a
 * member's session must not be able to read every member's email. Only SCIM,
 * the admin console and billing webhooks need it.
 *
 * That capability lives on a SEPARATE connection with its own credentials
 * (DATABASE_URL_PRIVILEGED, role app_user_privileged), never on a role that
 * app_user could assume: a role switch would be reachable from any injected
 * SQL. The privileged role is a child of app_user (same table privileges plus
 * the profiles.email column), so the same row policies still apply.
 *
 * Returns null when DATABASE_URL_PRIVILEGED is not configured (unit tests with
 * DB doubles, or a deployment that has not run the role setup yet); callers
 * then keep the ordinary connection and only lose email access.
 */
export function getPrivilegedDb(env: Env): DbClient | null {
  const url = env.DATABASE_URL_PRIVILEGED?.trim();
  if (!url) return null;
  // Same caching as getDb: a per-request pool would exhaust the server.
  const cached = dbClients.get(url);
  if (cached) return cached;
  const client = createDbClient(url);
  dbClients.set(url, client);
  return client;
}

/** Hire the privileged connection for one statement: assumes app_user_privileged
 *  for THIS statement only (SET LOCAL ROLE needs a transaction). Used by the
 *  billing webhooks/invoice, which run on the request's ordinary connection. */
export async function usePrivilegedDb(db: DbClient): Promise<void> {
  await db.execute(sql`set local role app_user_privileged`);
}

/** Run user-scoped work on the same connection as its transaction-local identity. */
export async function withDbForUser<T>(env: Env, userId: string, work: (db: DbClient) => Promise<T>): Promise<T | null> {
  const db = getDb(env);
  if (!db) return null;
  return db.transaction(async (tx) => {
    await bindRlsUser(tx as unknown as DbClient, userId);
    return work(tx as unknown as DbClient);
  });
}
