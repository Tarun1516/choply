// Push delivery sweep — the missing link between inbox_items and phones.
// Runs every minute: un-pushed inbox rows → device tokens → Expo Push API
// (https://exp.host/--/api/v2/push/send) → mark push_sent. Idempotent by
// design: a row is only marked after its message is accepted by Expo.
import { schedules } from '@trigger.dev/sdk/v3';
import { and, eq, inArray } from 'drizzle-orm';
import { devices, inboxItems } from '@uneats/db';
import { db } from './_db';

interface ExpoMessage {
  to: string;
  title?: string;
  body?: string;
  data?: Record<string, unknown>;
  channelId?: string;
}

/** Deep-link route per inbox type — the client opens this on push tap
 *  (lib/notifications.ts routeFromNotification). Keys mirror the canonical
 *  INBOX_KINDS vocabulary (apps/mobile/lib/inboxKinds.ts). Default: inbox. */
function routeFor(type: string): string {
  switch (type) {
    case 'meal_reminder': return '/calendar';
    case 'pantry_expiring': return '/pantry';
    case 'import_done': return '/library';
    case 'import_failed': return '/library';
    case 'cart_ready': return '/shopping';
    case 'weekly_digest': return '/library';
    case 'automation_ready': return '/agents';
    case 'price_drop': return '/shopping';
    case 'agent_confirmation': return '/agents/history';
    case 'payment_failed':
    case 'subscription_expiring':
    case 'refund_issued': return '/settings/billing';
    case 'moderation_action': return '/community';
    // Community mentions and replies open the conversation they point at.
    case 'community_mention':
    case 'community_reply': return '/community';
    default: return '/inbox';
  }
}

/** Human copy per inbox type (docs/08 §520 routing table). */
function copyFor(type: string): { title: string; body: string; channelId?: string } {
  switch (type) {
    case 'meal_reminder':
      return { title: 'Cook reminder', body: 'A meal on your calendar is coming up.', channelId: 'reminders' };
    case 'pantry_expiring':
      return { title: 'Pantry alert', body: 'Something in your pantry expires soon.', channelId: 'reminders' };
    case 'weekly_digest':
      return { title: 'What to cook this week', body: 'A few dishes picked from your library and pantry.', channelId: 'reminders' };
    case 'automation_ready':
      return { title: 'Ready for you', body: 'Uneats prepared something. Open it to approve.', channelId: 'reminders' };
    case 'price_drop':
      return { title: 'Price drop', body: 'An item in your shopping list got cheaper.', channelId: 'reminders' };
    case 'ws_invite':
      return { title: 'Workspace invite', body: 'You have been invited to join a workspace.' };
    case 'ws_invite_created':
      return { title: 'Invite sent', body: 'Your workspace invite is on its way.' };
    case 'ws_invite_accepted':
      return { title: 'Invite accepted', body: 'A workspace invite was accepted.' };
    case 'ws_invite_declined':
      return { title: 'Invite declined', body: 'A workspace invite was declined.' };
    case 'ws_join_request':
      return { title: 'Join request', body: 'Someone asked to join your workspace.' };
    case 'ws_join_resolved':
      return { title: 'Join request update', body: 'A workspace join request was resolved.' };
    case 'ws_member_added':
    case 'ws_member_removed':
      return { title: 'Workspace members', body: 'Your workspace membership changed.' };
    case 'ws_role_changed':
      return { title: 'Role updated', body: 'Your workspace role changed.' };
    case 'ws_ownership_transferred':
      return { title: 'Ownership transferred', body: 'Workspace ownership changed.' };
    case 'ws_key_rotated':
      return { title: 'Security update', body: 'Your workspace encryption key was rotated.' };
    case 'import_done':
      return { title: 'Recipe saved', body: 'Your import is ready in your library.' };
    case 'import_failed':
      return { title: 'Import failed', body: 'We could not read that recipe — tap to retry.' };
    case 'payment_failed':
      return { title: 'Payment failed', body: 'Update your payment method to keep your plan active.' };
    case 'subscription_expiring':
      return { title: 'Plan expiring', body: 'Your plan is about to expire — renew to keep access.' };
    case 'refund_issued':
      return { title: 'Refund issued', body: 'A refund has been issued to your account.' };
    // Community: content-free on purpose. The message is end-to-end
    // encrypted, so the push can only say that something happened.
    case 'community_mention':
      return { title: 'New mention', body: 'Someone mentioned you in a conversation.' };
    case 'community_reply':
      return { title: 'New reply', body: 'Someone replied to your message.' };
    default:
      return { title: 'Uneats', body: 'You have a new update.' };
  }
}

export const pushDispatch = schedules.task({
  id: 'push-dispatch',
  machine: 'small-1x',
  cron: '*/1 * * * *',
  run: async (_payload) => {
    const d = db();
    const pending = await d
      .select({ id: inboxItems.id, userId: inboxItems.userId, type: inboxItems.type, payload: inboxItems.payload })
      .from(inboxItems)
      .where(eq(inboxItems.pushSent, false))
      .limit(200);
    if (pending.length === 0) return { sent: 0 };

    const userIds = [...new Set(pending.map((p) => p.userId))];
    const deviceRows = await d
      .select({ userId: devices.userId, token: devices.expoPushToken })
      .from(devices)
      .where(inArray(devices.userId, userIds));
    const tokensByUser = new Map<string, string[]>();
    for (const r of deviceRows) {
      if (!r.token) continue;
      tokensByUser.set(r.userId, [...(tokensByUser.get(r.userId) ?? []), r.token]);
    }

    // Build messages (Expo accepts ≤100 per request). Tickets return in input
    // order, so we track inbox ids by chunk index — not by invented message ids.
    const messages: ExpoMessage[] = [];
    const inboxByIndex = new Map<number, string>();
    for (const item of pending) {
      const tokens = tokensByUser.get(item.userId) ?? [];
      if (tokens.length === 0) {
        // No devices registered — mark pushed so it doesn't scan forever;
        // the inbox row remains the durable, in-app record.
        await d.update(inboxItems).set({ pushSent: true }).where(eq(inboxItems.id, item.id));
        continue;
      }
      const c = copyFor(item.type);
      for (const token of tokens) {
        inboxByIndex.set(messages.length, item.id);
        messages.push({ to: token, title: c.title, body: c.body, data: { inboxId: item.id, type: item.type, route: routeFor(item.type) }, channelId: c.channelId });
      }
    }

    let delivered = 0;
    for (let i = 0; i < messages.length; i += 100) {
      const chunk = messages.slice(i, i + 100);
      try {
        const res = await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}) },
          body: JSON.stringify(chunk),
        });
        if (!res.ok) continue;
        const out = (await res.json()) as { data?: Array<{ status: string }> };
        const tickets = out.data ?? [];
        const doneIds = new Set<string>();
        for (let j = 0; j < tickets.length; j++) {
          if (tickets[j]?.status === 'ok') {
            delivered++;
            const inboxId = inboxByIndex.get(i + j);
            if (inboxId) doneIds.add(inboxId);
          }
        }
        if (doneIds.size > 0) {
          await d
            .update(inboxItems)
            .set({ pushSent: true })
            .where(and(inArray(inboxItems.id, [...doneIds]), eq(inboxItems.pushSent, false)));
        }
      } catch {
        // Network error — leave rows unpushed; next minute retries.
      }
    }
    return { scanned: pending.length, sent: delivered };
  },
});
