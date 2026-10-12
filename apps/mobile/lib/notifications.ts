// expo-notifications wiring (FR-5.2/5.3, FR-7.3): device push registration to
// POST /devices, permission flow, and foreground presentation. Server-side
// delivery rides inbox_items → pushDispatch (Expo Push API); this module makes
// the DEVICE reachable and keeps local badges sane.
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { api } from './client';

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
    name: 'Meal reminders & alerts',
    importance: Notifications.AndroidImportance.HIGH,
    lightColor: '#E85D04',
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

    // Project id is read from app config (expo.extra.eas.projectId) by the
    // installed SDK version — no explicit arg needed.
    const token = await Notifications.getDevicePushTokenAsync();
    if (!token?.data) return null;

    // POST /devices — the API spec §1.8 registration endpoint.
    await api.post('/devices', {
      expoPushToken: token.data,
      platform: Platform.OS,
      appVersion: '1.0.0',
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

/** Book a meal reminder pair (morning-of 08:00 + 1h before), per docs/08 §8.
 *  Existing reminders for the entry are replaced — call after PUT reminders. */
export async function syncMealReminders(input: {
  entryId: string;
  recipeTitle: string;
  slotLabel: string;
  mealDate: Date;
  offsetMinutes: number[];
}): Promise<void> {
  await cancelMealReminders(input.entryId);
  const when = (offsetMin: number) =>
    new Date(input.mealDate.getTime() - offsetMin * 60_000);
  for (const [i, offset] of input.offsetMinutes.entries()) {
    const fire = when(offset);
    if (fire.getTime() <= Date.now()) continue;
    const label = offset >= 12 * 60 ? 'Today' : 'Starting soon';
    await scheduleLocalAt({
      identifier: `${MEAL_PREFIX}${input.entryId}-${i}`,
      title: label === 'Today' ? `Cook ${input.recipeTitle} today` : `${input.recipeTitle} — ${input.slotLabel}`,
      body: offset >= 12 * 60 ? 'Your planned meal is today. Check the pantry flags before you shop.' : 'Start cooking in about an hour — ingredients were checked when you booked.',
      date: fire,
      data: { kind: 'meal_reminder', entryId: input.entryId },
    });
  }
}

export async function cancelMealReminders(entryId: string): Promise<void> {
  for (const i of [0, 1, 2]) await cancelScheduled(`${MEAL_PREFIX}${entryId}-${i}`);
}

/** FR-3.8 persistent alarm: named timer fires even on a locked screen. */
export async function scheduleTimerAlarm(timerId: string, label: string, firesAt: string | Date): Promise<void> {
  await cancelScheduled(`${TIMER_PREFIX}${timerId}`);
  await scheduleLocalAt({
    identifier: `${TIMER_PREFIX}${timerId}`,
    title: '⏲ Timer done',
    body: label,
    date: typeof firesAt === 'string' ? new Date(firesAt) : firesAt,
    data: { kind: 'partner_timer', timerId },
  });
}

export async function cancelTimerAlarm(timerId: string): Promise<void> {
  await cancelScheduled(`${TIMER_PREFIX}${timerId}`);
}

