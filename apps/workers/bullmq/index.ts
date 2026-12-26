// BullMQ worker entrypoint: the durable notification fan-out and the
// workspace fan-out projections (docs/04 §3, apps/workers/bullmq/*.worker.ts).
//
// Until now nothing started these: the worker modules build a `Worker` at
// import time (and throw without a Redis URL), and the package had no script
// that ran them, so the queued path only existed when someone typed a file
// path by hand. This entry starts each worker independently and only when a
// Redis connection is configured, so a deployment without Redis still runs
// (the push-dispatch Trigger cron is the primary delivery path) instead of
// crashing on import.
//
// Run:  REDIS_URL=redis://… pnpm --filter @choply/workers start:bullmq
import { redisConfigured } from './connection';
import { initWorkerSentry } from '../src/lib/sentry';

// Started up front so a crash outside a job is reported too.
await initWorkerSentry();

if (!redisConfigured()) {
  console.warn('[bullmq] no UPSTASH_REDIS_URL/REDIS_URL configured — workers not started');
} else {
  // Dynamic imports: the worker modules open the connection at import time.
  await import('./notifications.worker');
  await import('./fanout.worker');
  console.log('[bullmq] notifications + fanout workers started');
}
