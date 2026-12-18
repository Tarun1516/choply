// Verify Clerk before provisioning identity; keep all downstream DB work on
// one transaction with a transaction-local RLS identity.
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { sql } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import type { DbClient } from '@choply/db';
import type { Env } from '../env';
import { ApiError, err } from './errors';
import { bindRlsUser } from '../db';

export interface AuthUser {
  id: string;
  email: string | null;
  role: string;
  /** Clerk `email_verified` claim; the email admin allowlist requires it. */
  emailVerified?: boolean;
  clerkSub?: string;
}
declare module 'hono' {
  interface ContextVariableMap { user: AuthUser; requestId: string; }
}

/** Only call after successful JWT verification. The SQL function's EXECUTE
 * grant belongs exclusively to the trusted backend login (migration 0009). */
export async function resolveInternalUserId(db: DbClient, clerkSub: string, email: string | null): Promise<string> {
  try {
    const rows = await db.execute(sql`select public.provision_verified_clerk_profile(${clerkSub}, ${email}) as id`);
    const id = (rows[0] as { id?: unknown } | undefined)?.id;
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new Error('No internal identity returned');
    }
    return id;
  } catch {
    // Never substitute a raw (possibly UUID-shaped) external subject for an
    // internal identity, and never continue after provisioning failure.
    throw err.provider('Identity provisioning unavailable');
  }
}

export const auth: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const header = c.req.header('Authorization');
  if (!header?.startsWith('Bearer ')) throw err.authRequired();
  const issuer = c.env.CLERK_ISSUER?.trim();
  if (!issuer) throw err.clerkNotConfigured();
  let payload: JWTPayload;
  try {
    // Clerk session JWTs are RS256, verified against the issuer's published
    // JWKS. This is the ONLY acceptance path — no HS256/dev gate exists.
    const options = { issuer, ...(c.env.CLERK_AUDIENCE ? { audience: c.env.CLERK_AUDIENCE } : {}) };
    const url = c.env.CLERK_JWKS_URL?.trim() || `${issuer.replace(/\/$/, '')}/.well-known/jwks.json`;
    ({ payload } = await jwtVerify(header.slice(7), createRemoteJWKSet(new URL(url)), { ...options, algorithms: ['RS256'] }));
    if (typeof payload.sub !== 'string' || !payload.sub) throw err.authInvalid();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw err.authInvalid('Token expired or invalid');
  }
  const sub = payload.sub!;
  const claimedEmail = payload.email ?? payload.primary_email;
  const email = typeof claimedEmail === 'string' ? claimedEmail : null;
  const emailVerified =
    payload.email_verified === true || payload.primary_email_address_verified === true;
  const role = typeof payload.role === 'string' ? payload.role : 'authenticated';
  const db = c.get('db') as DbClient | null | undefined;
  if (!db) {
    // No-DB contract harness; routes requiring storage independently deny.
    c.set('user', { id: sub, email, emailVerified, role, clerkSub: sub });
    return next();
  }
  const internalId = await resolveInternalUserId(db, sub, email);
  c.set('user', { id: internalId, email, emailVerified, role, clerkSub: sub });
  // Presence: record last-seen at most once per 5 minutes per cook (a KV
  // throttle, not a write per request). Presence is metadata by nature; it is
  // never tied to message content. Best-effort: a presence write must NEVER
  // fail or delay the request it rides on (c.executionCtx throws when absent,
  // as in the contract harness).
  try {
    const presenceKey = `presence:${internalId}`;
    const seenRecently = await c.env.RATE_LIMIT_KV?.get(presenceKey);
    if (!seenRecently) {
      await c.env.RATE_LIMIT_KV?.put(presenceKey, new Date().toISOString(), { expirationTtl: 300 });
      const touch = db.execute(sql`update devices set last_seen_at = now() where user_id = ${internalId}::uuid`);
      const ctx = c.executionCtx as ExecutionContext | undefined;
      if (ctx?.waitUntil) ctx.waitUntil(touch.catch(() => undefined));
      else await touch.catch(() => undefined);
    }
  } catch {
    /* presence is a nicety, not part of auth */
  }
  await db.transaction(async (tx) => {
    await bindRlsUser(tx as unknown as DbClient, internalId);
    c.set('db', tx as unknown as DbClient);
    try {
      await next();
      // Hono may turn a handler exception into an error response before next
      // returns. Throw it again so partial writes roll back, not commit.
      if (c.error) throw c.error;
    } finally {
      c.set('db', db);
    }
  });
};
