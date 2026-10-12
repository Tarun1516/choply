// Queue registry: notifications (Expo push fan-out) + fanout (workspace
// broadcasts). Consumers: bullmq/*.worker.ts.
import { Queue, type JobsOptions } from 'bullmq';
import { redisConnection } from './connection';

export interface NotificationJob {
  event: string;
  inboxIds: string[];
  payload?: Record<string, unknown>;
}

export interface FanoutJob {
  workspaceId: string;
  event: string;
  payload?: Record<string, unknown>;
}

const DEFAULT_OPTS: JobsOptions = { attempts: 5, backoff: { type: 'exponential', delay: 5_000 } };

function getQueue<T>(name: string): Queue<T> {
  return new Queue<T>(name, { connection: redisConnection() });
}

export async function enqueueNotification(job: NotificationJob): Promise<void> {
  await getQueue<NotificationJob>('notifications').add('notify', job, DEFAULT_OPTS);
}

export async function enqueueFanout(job: FanoutJob): Promise<void> {
  await getQueue<FanoutJob>('fanout').add('fanout', job, DEFAULT_OPTS);
}
