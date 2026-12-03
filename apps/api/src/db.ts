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
  return createDbClient(url);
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
