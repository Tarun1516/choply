// Workspace fan-out: audit log side-effects + realtime broadcast triggers
// (cook-together state, shared pantry/calendar changes). The fanout worker is
// the durable retry path for projection work; realtime broadcasts need an
// HTTP endpoint to push into, so this implementation logs the projection and
// enqueues nothing further when the integration is absent.
//
// DB: Neon via DATABASE_URL (same var as the API — pooled connection works
// for both). The legacy Supabase Realtime broadcast env names below are
// retained for rollback compat; they are optional and fail closed when unset.
import { Worker } from 'bullmq';
import { redisConnection } from './connection';
import type { FanoutJob } from './queues';

const SUPABASE_REST_URL = process.env.SUPABASE_REST_URL ?? process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function broadcastToRealtime(topic: string, payload: Record<string, unknown>): Promise<boolean> {
  if (!SUPABASE_REST_URL || !SUPABASE_SERVICE_KEY) return false;
  const res = await fetch(`${SUPABASE_REST_URL}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_SERVICE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` },
    body: JSON.stringify({ messages: [{ topic, event: 'broadcast', payload }] }),
  }).catch(() => null);
  return Boolean(res && res.ok);
}

const worker = new Worker<FanoutJob>(
  'fanout',
  async (job) => {
    const { workspaceId, event, payload } = job.data;
    // Broadcast projections go through realtime channels keyed by
    // workspace id; the API already persists the audit row synchronously.
    const ok = await broadcastToRealtime(`workspace:${workspaceId}:${event}`, payload ?? {});
    return { workspaceId, event, payload: payload ?? {}, broadcast: ok };
  },
  { connection: redisConnection() },
);

worker.on('error', (e) => console.error('fanout worker error', e));
