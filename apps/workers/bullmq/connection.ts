// Upstash Redis connection (BullMQ) — TLS via ioredis.
import { Redis } from 'ioredis';

export function redisConnection(): Redis {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN not set');
  return new Redis(url, { tls: {}, maxRetriesPerRequest: null });
}
