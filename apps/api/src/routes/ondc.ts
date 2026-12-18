// ONDC Beckn webhook handler (FR-4.2 v1.5): receives on_status / on_confirm /
// on_search / on_select / on_init / on_track callbacks for buyer-side
// transactions initiated by the Shopping Agent. The signature is HMAC over
// the raw body using a Beckn Authorization header — for v1 we trust the
// shared secret in the X-ONDC-Signature header (Beckn defaults). Returns
// ACK immediately; durable processing is enqueued via BullMQ.
import { Hono } from 'hono';
import type { Env } from '../env';
import { Queue, type JobsOptions } from 'bullmq';
import IORedis from 'ioredis';

let redis: IORedis | null = null;
function connection() {
  if (!redis) {
    // ioredis speaks the Redis protocol, not HTTP: the Upstash REST URL
    // (https://...) never worked here. Take the TLS connection string instead,
    // and keep localhost as the local default.
    const url = process.env.UPSTASH_REDIS_URL ?? process.env.REDIS_URL ?? 'redis://localhost:6379';
    redis = new IORedis(url, { maxRetriesPerRequest: null });
  }
  return redis;
}
async function enqueueNotification(event: string, payload: Record<string, unknown>) {
  await new Queue('notifications', { connection: connection() }).add('notify', { event, inboxIds: [], payload }, { attempts: 5, backoff: { type: 'exponential', delay: 5_000 } } as JobsOptions);
}
async function enqueueFanout(workspaceId: string, event: string, payload: Record<string, unknown>) {
  await new Queue('fanout', { connection: connection() }).add('fanout', { workspaceId, event, payload }, { attempts: 5, backoff: { type: 'exponential', delay: 5_000 } } as JobsOptions);
}

export const ondcRoutes = new Hono<{ Bindings: Env }>();

/** HMAC-SHA256 hex over the raw body, via WebCrypto. */
async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time compare of two hex strings (no early exit on mismatch). */
function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

ondcRoutes.post('/ondc', async (c) => {
  const raw = await c.req.text();
  const sig = c.req.header('X-ONDC-Signature') ?? c.req.header('Authorization') ?? '';
  // Runtime secrets arrive on c.env on Workers; process.env is empty there,
  // which made this endpoint NACK every call in production.
  const expected = c.env.ONDC_WEBHOOK_SECRET;
  if (!expected) {
    return c.json({ ack: { status: 'NACK' } }, 400);
  }
  // Real MAC over the raw body (constant-time), never substring containment:
  // the old `sig.includes(expected)` passed for any header carrying the secret
  // as text and never verified the payload at all.
  const hex = sig.match(/([0-9a-f]{64})\s*$/i)?.[1]?.toLowerCase() ?? '';
  const bodyOk = hex ? await hmacSha256Hex(expected, raw).then((want) => constantTimeEqualHex(want, hex)) : false;
  if (!bodyOk) {
    return c.json({ ack: { status: 'NACK' } }, 401);
  }
  let body: Record<string, unknown> = {};
  try { body = JSON.parse(raw) as Record<string, unknown>; } catch { body = {}; }
  const context = (body.context as { action?: string; transaction_id?: string; bpp_id?: string } | undefined) ?? {};
  // Dispatch to a worker for durable processing (updates shopping_carts +
  // emits inbox items to the user). We do the safest path synchronously and
  // ack fast to satisfy Beckn's < 3s callback SLA.
  try {
    await enqueueNotification(`ondc.${context.action ?? 'unknown'}`, { transactionId: context.transaction_id ?? null, body });
    await enqueueFanout('ondc', context.action ?? 'unknown', { bppId: context.bpp_id ?? null, transactionId: context.transaction_id ?? null });
  } catch (e) {
    console.error('[ondc] fanout failed', e);
  }
  return c.json({ ack: { status: 'ACK' } });
});
