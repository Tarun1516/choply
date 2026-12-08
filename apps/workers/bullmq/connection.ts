// Redis connection for BullMQ (notifications, fanout, ONDC webhooks).
//
// Upstash ships two different things under similar names:
//   UPSTASH_REDIS_URL      rediss://default:<pass>@<region>.upstash.io:6379  <- what ioredis speaks
//   UPSTASH_REDIS_REST_URL https://<region>.upstash.io                       <- HTTP REST API only
//
// Passing the REST URL to ioredis fails on the first command ('Invalid URL'
// / protocol mismatch), and the failure only shows up when a job is enqueued,
// so it reads as a random notification bug. This module refuses the REST URL
// by name instead, and prefers a plain REDIS_URL so a self-hosted Redis keeps
// working without renaming anything.
import { Redis } from 'ioredis';

/** Connection string ioredis can open. Null when the deployment has none. */
function redisUrl(): string | null {
  const url = process.env.UPSTASH_REDIS_URL ?? process.env.REDIS_URL;
  if (!url) return null;
  if (url.startsWith('http://') || url.startsWith('https://')) {
    throw new Error(
      'UPSTASH_REDIS_URL is an HTTP REST endpoint. BullMQ needs the TLS connection string '
      + 'from the Upstash console (rediss://default:<password>@<region>.upstash.io:6379), '
      + 'or a REDIS_URL. The REST URL (UPSTASH_REDIS_REST_URL) only speaks HTTP.',
    );
  }
  return url;
}

export function redisConnection(): Redis {
  const url = redisUrl();
  if (!url) {
    throw new Error(
      'No Redis connection configured: set UPSTASH_REDIS_URL (rediss:// host:6379) or REDIS_URL.',
    );
  }
  // ioredis enables TLS from the rediss:// scheme itself; passing tls: {} as
  // well produced a double-wrap on some runtimes. Keep the option bag minimal.
  return new Redis(url, { maxRetriesPerRequest: null, enableOfflineQueue: true });
}

/** True when the queues can run; lets callers degrade instead of throwing. */
export function redisConfigured(): boolean {
  try {
    return redisUrl() !== null;
  } catch {
    return false;
  }
}
