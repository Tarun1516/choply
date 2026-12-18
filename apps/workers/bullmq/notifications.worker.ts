// Expo push fan-out for inbox events (invites, join requests, import-done,
// meal reminders). Consumes the `notifications` queue and POSTs to Expo's
// push service for the user's device tokens. Fallback when the queue is
// available; the primary path also runs in push-dispatch Trigger cron for
// the case where BullMQ isn't deployed.
import { Worker } from 'bullmq';
import { inArray } from 'drizzle-orm';
import { inboxItems, devices } from '@choply/db';
import { db } from '../trigger/_db';
import { redisConnection } from './connection';
import { initWorkerSentry, captureWorkerError } from '../src/lib/sentry';
import type { NotificationJob } from './queues';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

async function sendExpoPush(messages: Array<{ to: string; title?: string; body?: string; data?: Record<string, unknown> }>): Promise<void> {
  if (messages.length === 0) return;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (process.env.EXPO_ACCESS_TOKEN) headers['Authorization'] = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  // Expo recommends chunked sends of ≤100 per request.
  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    await fetch(EXPO_PUSH_URL, { method: 'POST', headers, body: JSON.stringify(chunk) }).catch((e) =>
      console.error('expo push failed', e),
    );
  }
}

const worker = new Worker<NotificationJob>(
  'notifications',
  async (job) => {
    const { inboxIds, event } = job.data;
    if (inboxIds.length === 0) return { sent: 0 };

    const rows = await db()
      .select({ id: inboxItems.id, userId: inboxItems.userId, type: inboxItems.type, payload: inboxItems.payload })
      .from(inboxItems)
      .where(inArray(inboxItems.id, inboxIds));

    const userIds = [...new Set(rows.map((r) => r.userId))];
    const tokens = await db()
      .select({ userId: devices.userId, token: devices.expoPushToken })
      .from(devices)
      .where(inArray(devices.userId, userIds));

    const messages: Array<{ to: string; title: string; body: string; data: Record<string, unknown> }> = [];
    for (const row of rows) {
      const userTokens = tokens.filter((t) => t.userId === row.userId);
      for (const tk of userTokens) {
        if (!tk.token) continue;
        const t = (row.type ?? '').replace(/_/g, ' ');
        messages.push({
          to: tk.token,
          title: 'Choply',
          body: t,
          data: { kind: row.type, inboxId: row.id, ...((row.payload as Record<string, unknown>) ?? {}) },
        });
      }
    }
    await sendExpoPush(messages);

    // Mark rows pushed so the push-dispatch cron doesn't double-deliver.
    if (rows.length > 0) {
      await db()
        .update(inboxItems)
        .set({ pushSent: true })
        .where(inArray(inboxItems.id, rows.map((r) => r.id)))
        .catch(() => undefined);
    }
    return { event, sent: messages.length, inboxIds };
  },
  { connection: redisConnection() },
);

// Crash reporting: worker errors were console-only. With no SENTRY_DSN this
// is a no-op (src/lib/sentry.ts), so the worker behaves exactly as before.
worker.on('error', (e) => {
  console.error('notifications worker error', e);
  void initWorkerSentry().then(() => captureWorkerError(e, { task: 'bullmq:notifications' }));
});
