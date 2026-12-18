// Live Redis round-trip for the BullMQ path. Skips unless a real Redis is
// reachable (REDIS_URL / UPSTASH_REDIS_URL, or TEST_REDIS_URL), because the
// queue workers are a deployment service, not something CI always has.
//
//   TEST_REDIS_URL=redis://localhost:6380 pnpm --filter @choply/workers test
//
// Proves: enqueue through the queue registry → the real fanout worker consumes
// the job → the completed event carries the worker's return value.
import { describe, it, expect } from 'vitest';

const redisUrl = process.env.TEST_REDIS_URL ?? process.env.UPSTASH_REDIS_URL ?? process.env.REDIS_URL ?? '';
const canRun = /^rediss?:\/\//.test(redisUrl);

describe.skipIf(!canRun)('BullMQ fanout round-trip (live Redis)', () => {
  it('enqueues and the real worker completes the job', async () => {
    process.env.REDIS_URL = redisUrl;
    const { QueueEvents } = await import('bullmq');
    const { redisConnection } = await import('../../../bullmq/connection');
    const { enqueueFanout } = await import('../../../bullmq/queues');
    await import('../../../bullmq/fanout.worker');

    const events = new QueueEvents('fanout', { connection: redisConnection() });
    await events.waitUntilReady();
    const completed = new Promise<{ returnvalue: { workspaceId: string } }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('job not processed in 10s')), 10_000);
      events.on('completed', (args: unknown) => {
        clearTimeout(timer);
        resolve(args as { returnvalue: { workspaceId: string } });
      });
    });

    const marker = `ws-audit-${Date.now()}`;
    await enqueueFanout({ workspaceId: marker, event: 'audit.probe', payload: { marker } });
    const done = await completed;
    expect(done.returnvalue.workspaceId).toBe(marker);

    await events.close();
  }, 20_000);
});
