// Middleware 6 — idempotency (spec §1.5): Idempotency-Key required on
// job-enqueueing POSTs, stored in KV 24h scoped to (user, route). Replay with
// same key + same body → original response + `Idempotency-Replayed: true`;
// same key + different body → 409 IDEMPOTENCY_CONFLICT.
import type { MiddlewareHandler } from 'hono';
import { LIMITS } from '@choply/shared';
import type { Env } from '../env';
import { err } from './errors';

interface IdempotencyRecord {
  body: string;
  status: number;
  response: unknown;
}

const KV_TTL_SECONDS = LIMITS.idempotencyKeyTtlHours * 3600;

export function idempotency(): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    const key = c.req.header('Idempotency-Key');
    if (!key) throw err.validation('Idempotency-Key header is required on this route', { header: ['Idempotency-Key'] });
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) {
      throw err.validation('Idempotency-Key must be a uuid', { header: ['Idempotency-Key'] });
    }

    const user = c.get('user');
    const route = new URL(c.req.url).pathname;
    const kvKey = `idem:${user.id}:${route}:${key}`;
    // Fingerprint the raw body WITHOUT consuming it for the handler. Hono
    // caches request bodies per accessor (text vs formData vs arrayBuffer), so
    // `await c.req.text()` here would corrupt later `formData()` (multipart
    // receipt) and `arrayBuffer()` (audio voice notes) reads — the cached
    // text re-parsed as binary. Cloning keeps the original body intact.
    const body = await fingerprintBody(c);

    const existing = await c.env.IDEMPOTENCY_KV.get(kvKey, 'json');
    if (existing) {
      const record = existing as unknown as IdempotencyRecord;
      if (record.body !== body) throw err.conflict('Idempotency-Key reused with a different body');
      c.header('Idempotency-Replayed', 'true');
      return c.json(record.response, record.status as 200);
    }

    await next();

    // Store the response for replay. c.res is consumed — capture before next
    // by wrapping: we read the produced body via c.res clone.
    const res = c.res.clone();
    const responseBody = (await res.json().catch(() => null)) as unknown;
    await c.env.IDEMPOTENCY_KV.put(kvKey, JSON.stringify({ body, status: res.status, response: responseBody } satisfies IdempotencyRecord), {
      expirationTtl: KV_TTL_SECONDS,
    });
  };
}

/**
 * Byte-exact idempotency fingerprint that leaves `c.req` readable.
 * JSON/text bodies keep their full text (back-compat with existing KV rows);
 * binary bodies (multipart receipts, audio clips) hash to `sha256:<hex>:<len>`.
 */
async function fingerprintBody(c: Parameters<MiddlewareHandler>[0]): Promise<string> {
  try {
    const clone = c.req.raw.clone();
    const buf = await clone.arrayBuffer();
    const ct = (c.req.header('Content-Type') ?? '').toLowerCase();
    const isBinary = ct.includes('multipart/') || ct.startsWith('audio/') || ct.startsWith('image/') || ct.startsWith('video/');
    if (!isBinary) {
      return new TextDecoder().decode(buf);
    }
    const digest = await crypto.subtle.digest('SHA-256', buf);
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return `sha256:${hex}:${buf.byteLength}`;
  } catch {
    return '';
  }
}
