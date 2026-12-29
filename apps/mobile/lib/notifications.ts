// expo-notifications wiring (FR-5.2/5.3, FR-7.3): device push registration to
// POST /devices, permission flow, and foreground presentation. Server-side
// delivery rides inbox_items → pushDispatch (Expo Push API); this module makes
// the DEVICE reachable and keeps local badges sane.
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { api } from './client';
import { t } from './i18n';
import { safeNotificationRoute } from './safeRoute';

let configured = false;

/** Show alerts while foregrounded (reminders should be visible in-kitchen). */
export function configureForegroundPresentation(): void {
  if (configured) return;
  configured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: false,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('reminders', {
    name: t('notifications.channelReminders'),
    importance: Notifications.AndroidImportance.HIGH,
    lightColor: '#141414',
  }).catch(() => undefined);
}

/**
 * Request permissions + register the Expo push token with the backend.
 * Idempotent server-side per token; safe to call on every login.
 */
export async function registerForPush(): Promise<string | null> {
  try {
    const settings = await Notifications.getPermissionsAsync();
    let granted = settings.granted || settings.status === 'granted';
    if (!granted) {
      const req = await Notifications.requestPermissionsAsync();
      granted = req.granted || req.status === 'granted';
    }
    if (!granted) return null;

    await ensureAndroidChannel();

    // pushDispatch sends through the Expo Push API, which needs an Expo token
    // (ExponentPushToken[...]), never a raw FCM/APNs token. getExpoPushTokenAsync
    // also needs an EAS project id; without one there is nothing valid to
    // register, so degrade to no push instead of storing an unusable token.
    const projectId =
      (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ??
      (Constants as unknown as { easConfig?: { projectId?: string } }).easConfig?.projectId;
    if (!projectId) return null;
    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    if (!token?.data) return null;

    // The route is mounted under /inbox (index.ts) — POST /v1/inbox/devices.
    await api.post('/inbox/devices', {
      expoPushToken: token.data,
      platform: Platform.OS === 'android' ? 'android' : Platform.OS === 'ios' ? 'ios' : 'web',
      deviceName: Platform.OS === 'web' ? 'web' : undefined,
    });
    return token.data;
  } catch {
    // Expo Go / simulator without push credentials — degrade quietly.
    return null;
  }
}

export function addNotificationResponseListener(handler: (response: { notification: { request: { content: { data?: unknown } } } }) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener(handler);
  return () => sub.remove();
}

/** Map a notification's data payload to an in-app route (docs/08 §14: every
 *  push deep-links). Covers server push (pushDispatch `data.route`/`type`)
 *  and local schedules (meal reminders, partner timer alarms). Null → no
 *  specific destination; the caller stays put. */
export function routeFromNotification(data?: Record<string, unknown> | null): string | null {
  if (!data) return null;
  const explicit = safeNotificationRoute(data.route);
  if (explicit) return explicit;
  const kind = typeof data.kind === 'string' ? data.kind : typeof data.type === 'string' ? data.type : '';
  switch (kind) {
    case 'meal_reminder': return data.entryId ? `/calendar/entry/${String(data.entryId)}` : '/calendar';
    case 'partner_timer': return data.sessionId ? `/partner/session/${String(data.sessionId)}` : null;
    case 'pantry_expiring': return '/pantry';
    case 'weekly_digest': return '/library';
    case 'automation_ready': return '/agents';
    case 'price_drop': return '/shopping';
    case 'import_done':
    case 'import_failed': return '/library';
    case 'cart_ready': return '/shopping';
    case 'agent_confirmation': return '/agents/history';
    case 'payment_failed':
    case 'subscription_expiring':
    case 'refund_issued': return '/settings/billing';
    default: return '/inbox';
  }
}

/**
 * Wire push/notification taps to in-app routing — warm start via the response
 * listener, cold start (app launched by the tap) via the last stored response.
 * Returns an unsubscribe fn for useEffect.
 */
export function attachPushTapRouter(navigate: (route: string) => void): () => void {
  const open = (data?: Record<string, unknown> | null) => {
    const route = routeFromNotification(data);
    if (route) navigate(route);
  };
  void Notifications.getLastNotificationResponseAsync()
    .then((res) => {
      open(res?.notification.request.content.data as Record<string, unknown> | undefined);
    })
    .catch(() => undefined);
  const sub = Notifications.addNotificationResponseReceivedListener((res) => {
    open(res.notification.request.content.data as Record<string, unknown> | undefined);
  });
  return () => sub.remove();
}

// ── Local scheduled notifications (FR-5.2 / FR-3.8) ──
// Meal reminders and partner timers MUST fire with the app killed
// (docs/08 §8: "local scheduled notifications, not remote push"), so they are
// scheduled on-device at booking time and cancelled on edit/delete.

/** Schedule one local notification at `date`. Returns the platform id. */
export async function scheduleLocalAt(input: {
  identifier: string;
  title: string;
  body: string;
  date: Date;
  data?: Record<string, unknown>;
}): Promise<string | null> {
  try {
    if (input.date.getTime() <= Date.now()) return null;
    await ensureAndroidChannel();
    const id = await Notifications.scheduleNotificationAsync({
      identifier: input.identifier,
      content: {
        title: input.title,
        body: input.body,
        sound: true,
        data: (input.data ?? {}) as never,
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: input.date } as never,
    });
    return id ?? input.identifier;
  } catch {
    // Expo Go on some platforms refuses scheduling — degrade quietly.
    return null;
  }
}

export async function cancelScheduled(identifier: string): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(identifier);
  } catch {
    /* already gone */
  }
}

const MEAL_PREFIX = 'meal-';
const TIMER_PREFIX = 'timer-';

/** How many meal reminders one entry may hold on the device. A series gets
 *  its next occurrences; iOS keeps 64 pending notifications in total. */
const MEAL_SLOTS = 32;

/** Schedule an entry's reminders on the device, replacing any it had.
 *  `mealDates` are the moments the meal starts (several for a series) and
 *  `offsetMinutes` is how long before each to fire. */
export async function syncMealReminders(input: {
  entryId: string;
  recipeTitle: string;
  slotLabel: string;
  mealDates: Date[];
  offsetMinutes: number[];
}): Promise<void> {
  await cancelMealReminders(input.entryId);
  const fires = input.mealDates
    .flatMap((meal) => input.offsetMinutes.map((offset) => ({ offset, at: new Date(meal.getTime() - offset * 60_000) })))
    .filter((f) => f.at.getTime() > Date.now())
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, MEAL_SLOTS);
  for (const [i, { offset, at }] of fires.entries()) {
    await scheduleLocalAt({
      identifier: `${MEAL_PREFIX}${input.entryId}-${i}`,
      title: offset >= 12 * 60
        ? t('notifications.cookToday', { recipe: input.recipeTitle })
        : t('notifications.startingSoon', { recipe: input.recipeTitle, slot: input.slotLabel }),
      body: offset >= 12 * 60 ? t('notifications.cookTodayBody') : t('notifications.startingSoonBody'),
      date: at,
      data: { kind: 'meal_reminder', entryId: input.entryId },
    });
  }
}

export async function cancelMealReminders(entryId: string): Promise<void> {
  for (let i = 0; i < MEAL_SLOTS; i++) await cancelScheduled(`${MEAL_PREFIX}${entryId}-${i}`);
}

/** FR-3.8 persistent alarm: named timer fires even on a locked screen. */
export async function scheduleTimerAlarm(timerId: string, label: string, firesAt: string | Date, sessionId?: string): Promise<void> {
  await cancelScheduled(`${TIMER_PREFIX}${timerId}`);
  await scheduleLocalAt({
    identifier: `${TIMER_PREFIX}${timerId}`,
    title: t('notifications.timerDone'),
    body: label,
    date: typeof firesAt === 'string' ? new Date(firesAt) : firesAt,
    data: { kind: 'partner_timer', timerId, ...(sessionId ? { sessionId } : {}) },
  });
}

export async function cancelTimerAlarm(timerId: string): Promise<void> {
  await cancelScheduled(`${TIMER_PREFIX}${timerId}`);
}

