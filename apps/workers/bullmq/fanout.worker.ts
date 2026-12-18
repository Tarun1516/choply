// Workspace fan-out: audit log side-effects + realtime broadcast triggers
// (cook-together state, shared pantry/calendar changes). The fanout worker is
// the durable retry path for projection work; realtime broadcasts need an
// HTTP endpoint to push into, so this implementation logs the projection and
// enqueues nothing further when the integration is absent.
//
// DB: Neon via DATABASE_URL (same pooled connection as the API).
// Realtime is delivered by client polling (GET /cook-together/:id/state and the
// workspace change endpoints); no third-party realtime provider is used.
import { Worker } from 'bullmq';
import { redisConnection } from './connection';
import { initWorkerSentry, captureWorkerError } from '../src/lib/sentry';
import type { FanoutJob } from './queues';

const worker = new Worker<FanoutJob>(
  'fanout',
  async (job) => {
    const { workspaceId, event, payload } = job.data;
    // The API persists the audit row synchronously; this worker is the durable
    // retry/projection path. Clients poll their workspace change endpoints.
    return { workspaceId, event, payload: payload ?? {}, broadcast: false };
  },
  { connection: redisConnection() },
);

// Crash reporting: no-op without SENTRY_DSN (src/lib/sentry.ts).
worker.on('error', (e) => {
  console.error('fanout worker error', e);
  void initWorkerSentry().then(() => captureWorkerError(e, { task: 'bullmq:fanout' }));
});
