// Drizzle client + RLS session binding.
// The API authenticates the caller via Clerk JWT and binds that identity to
// Postgres per request (`SET app.user_id`), so RLS (packages/db/rls) always
// evaluates with real identity via app_current_user_id().
// The service role is NEVER used here — only in apps/workers (API spec §5.2).
import { sql } from 'drizzle-orm';
import { createDbClient, type DbClient } from '@choply/db';
import type { Env } from './env';

export function getDb(env: Env): DbClient | null {
  if (!env.DATABASE_URL) return null;
  return createDbClient(env.DATABASE_URL);
}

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

/** Run user-scoped work on the same connection as its transaction-local identity. */
export async function withDbForUser<T>(env: Env, userId: string, work: (db: DbClient) => Promise<T>): Promise<T | null> {
  const db = getDb(env);
  if (!db) return null;
  return db.transaction(async (tx) => {
    await bindRlsUser(tx as unknown as DbClient, userId);
    return work(tx as unknown as DbClient);
  });
}
