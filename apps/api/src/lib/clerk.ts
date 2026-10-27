// Clerk Backend SDK helper — lazy client factory for server-side auth operations.
// Reads CLERK_SECRET_KEY from process.env (tests) or c.env (Workers runtime).
// Fails closed when unset — callers must check or handle missing client.

// Use stub implementation when @clerk/backend is unavailable
import { createClerkClient } from './clerk-stub';
import type { Env } from '../env';

let _client: ReturnType<typeof createClerkClient> | null = null;

/**
 * Get a Clerk client instance, using the runtime Env if available,
 * else falling back to process.env (local dev / tests).
 * Returns null when CLERK_SECRET_KEY is not configured (fail-closed).
 */
export function getClerkClient(env?: Env | null): ReturnType<typeof createClerkClient> | null {
  const secretKey = env?.CLERK_SECRET_KEY ?? process.env.CLERK_SECRET_KEY;
  if (!secretKey) return null;
  if (_client) return _client;
  _client = createClerkClient({ secretKey });
  return _client;
}

/**
 * Check if the caller holds a recently-active Clerk session (re-auth gate).
 * Reads the Clerk sub (JWT `sub` claim) from the already-verified auth context.
 * Returns true when a session exists with `last_active_at` within the window.
 */
export async function verifyRecentClerkSession(
  clerkSub: string,
  env?: Env | null,
  windowMs = 5 * 60_000, // 5 minutes default re-auth window
): Promise<boolean> {
  const client = getClerkClient(env);
  if (!client) return false; // fail closed when SDK not configured

  try {
    const sessions = await client.sessions.getSessionList({ userId: clerkSub });
    const now = Date.now();
    const recent = sessions.data.some((s: any) => {
      const activeAt = new Date(s.last_active_at ?? s.created_at).getTime();
      return now - activeAt <= windowMs;
    });
    return recent;
  } catch {
    return false; // network/SDK error → fail closed
  }
}

/**
 * Delete a Clerk user by their Clerk sub (user_...).
 * Used by the account purge worker.
 */
export async function deleteClerkUser(
  clerkSub: string,
  env?: Env | null,
): Promise<boolean> {
  const client = getClerkClient(env);
  if (!client) return false; // fail closed when SDK not configured

  try {
    await client.users.deleteUser(clerkSub);
    return true;
  } catch {
    return false;
  }
}