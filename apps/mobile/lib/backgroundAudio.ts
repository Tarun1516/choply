// FR-3.12 background behavior: locked-screen continuation for Cooking
// Partner sessions. iOS: audio session category playback + mixWithOthers so
// the mic stays active with the screen locked (UIBackgroundModes audio is set
// in app.json). Android: a foreground media-session service keeps the process
// alive; expo-av/expo-audio handle the actual focus. Camera frames pause when
// the app backgrounds and resume on return (the caller owns the frame loop).
//
// B3.5 — adds `expo-keep-awake` activation + a persistent foreground
// notification via expo-notifications so the Android OS doesn't kill the
// process during a long cooking session.
import { AppState, Platform, type AppStateStatus } from 'react-native';

let configured = false;
let keepAwakeActive = false;

interface ExpoAudioModule {
  setAudioModeAsync?: (mode: Record<string, boolean | string>) => Promise<void>;
}

/** Call once when a live session starts. Idempotent per launch. */
export async function configureSessionAudioMode(): Promise<void> {
  if (configured) return;
  try {
    const mod = (await import('expo-audio' as string).catch(() => null)) as ExpoAudioModule | null;
    await mod?.setAudioModeAsync?.({
      playsInSilentMode: true,
      staysActiveInBackground: true,
      interruptionMode: 'doNotMix',
      allowsRecording: true,
    });
    configured = true;
  } catch {
    // Expo Go / unsupported — voice loop degrades to foreground-only.
  }
}

/**
 * Activate the screen keep-awake while a session is live. Uses expo-keep-awake
 * so Android's foreground-service + display-wakelock survive the screen off.
 * No-op on Expo Go (where the native module is absent).
 */
export async function activateSessionKeepAwake(): Promise<void> {
  if (keepAwakeActive) return;
  try {
    const mod = (await import('expo-keep-awake' as string).catch(() => null)) as { activateKeepAwake?: () => void | Promise<void> } | null;
    // On web this requests a Wake Lock, which the browser rejects when the
    // tab is hidden or the permission is denied. Swallow that rejection:
    // an unavailable wake lock must never surface as an uncaught error.
    await Promise.resolve(mod?.activateKeepAwake?.()).catch(() => undefined);
    keepAwakeActive = true;
  } catch {
    // No-op — foreground-only mode falls back to "do nothing on background".
  }
}

export async function deactivateSessionKeepAwake(): Promise<void> {
  if (!keepAwakeActive) return;
  try {
    const mod = (await import('expo-keep-awake' as string).catch(() => null)) as { deactivateKeepAwake?: () => void | Promise<void> } | null;
    await Promise.resolve(mod?.deactivateKeepAwake?.()).catch(() => undefined);
    keepAwakeActive = false;
  } catch {
    // ignore
  }
}

/**
 * B3.5 — publish / dismiss a persistent foreground notification so the
 * Android OS keeps the Cooking Partner process alive when the screen locks.
 * Android only — iOS relies on UIBackgroundModes audio (already in app.json)
 * and does not need this. Falls back to a silent no-op when the user hasn't
 * granted POST_NOTIFICATIONS or when expo-notifications is unavailable.
 */
export async function showSessionForegroundNotification(opts: { title: string; body: string }): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const mod = (await import('expo-notifications' as string).catch(() => null)) as {
      getPermissionsAsync?: () => Promise<{ status: string }>;
      requestPermissionsAsync?: () => Promise<{ status: string }>;
      AndroidImportance?: { HIGH?: number };
      setNotificationChannelAsync?: (id: string, opts: Record<string, unknown>) => Promise<void>;
      presentNotificationAsync?: (id: string, content: Record<string, unknown>) => Promise<void>;
    } | null;
    if (!mod) return;
    const perms = await (mod.getPermissionsAsync?.() ?? Promise.resolve({ status: 'unknown' }));
    if (perms.status !== 'granted') {
      const next = await (mod.requestPermissionsAsync?.() ?? Promise.resolve({ status: 'denied' }));
      if (next.status !== 'granted') return;
    }
    if (mod.AndroidImportance?.HIGH && mod.setNotificationChannelAsync) {
      await mod.setNotificationChannelAsync('choplive', { name: 'Cooking Partner', importance: mod.AndroidImportance.HIGH, sound: null, vibration: null });
    }
    await mod.presentNotificationAsync?.('choplive-session', {
      title: opts.title,
      body: opts.body,
      data: { kind: 'partner-session' },
      ...(Platform.OS === 'android' ? { sticky: true, autoDismiss: false } : {}),
    });
  } catch {
    // Silent fallback — the session continues in foreground either way.
  }
}

export async function dismissSessionForegroundNotification(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const mod = (await import('expo-notifications' as string).catch(() => null)) as {
      dismissNotificationAsync?: (id: string) => Promise<void>;
    } | null;
    await mod?.dismissNotificationAsync?.('choplive-session');
  } catch {
    // ignore
  }
}

/**
 * Track app foreground/background around a live session:
 *  - onBackground → pause camera publishing (frames are process-only anyway)
 *  - onForeground → resume it; audio never pauses either way.
 */
export function watchSessionAppState(handlers: {
  onBackground(): void;
  onForeground(): void;
}): () => void {
  const listener = (state: AppStateStatus) => {
    if (state === 'active') handlers.onForeground();
    else handlers.onBackground();
  };
  const sub = AppState.addEventListener('change', listener);
  return () => sub.remove();
}
