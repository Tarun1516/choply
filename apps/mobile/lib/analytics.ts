// PostHog analytics (T010, PRD §11). The native SDK is optional at build time:
// when posthog-react-native is installed we delegate to it; otherwise events
// queue to SecureStore and flush on the next init with a provider available.
// Event names come from @choply/shared ANALYTICS_EVENTS — never inline strings.
import { ANALYTICS_EVENTS, CONSENT_GATED_EVENTS, type AnalyticsProps } from '@choply/shared';

const QUEUE_KEY = 'choply.analytics.queue';
const MAX_QUEUE = 200;

interface QueuedEvent {
  event: string;
  props?: Record<string, unknown>;
  at: string;
}

interface AnalyticsProvider {
  track(event: string, props?: Record<string, unknown>): void;
  identify(distinctId: string): void;
  flush(): Promise<void>;
}

let provider: AnalyticsProvider | null = null;
let initPromise: Promise<void> | null = null;
let consentForAiSurfaces = true; // PRD §7.2 toggle; wired from settings in T024
const fallbackQueue: QueuedEvent[] = [];

export function setAnalyticsConsent(aiSurfaces: boolean) {
  consentForAiSurfaces = aiSurfaces;
}

/** Sign-out boundary: queued events belong to the outgoing account and must
 *  never be flushed under the next account's identity. */
export function clearQueuedAnalytics() {
  fallbackQueue.length = 0;
  provider = null;
  initPromise = null;
}

async function persistQueue() {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (!SecureStore) return;
    const merged = [...fallbackQueue].slice(-MAX_QUEUE);
    await SecureStore.setItemAsync(QUEUE_KEY, JSON.stringify(merged));
  } catch {
    /* storage unavailable — drop silently */
  }
}

async function loadPersistedQueue(): Promise<QueuedEvent[]> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (!SecureStore) return [];
    const raw = await SecureStore.getItemAsync(QUEUE_KEY);
    if (!raw) return [];
    await SecureStore.deleteItemAsync(QUEUE_KEY);
    return JSON.parse(raw) as QueuedEvent[];
  } catch {
    return [];
  }
}

/** Init once per app launch; safe to call from multiple screens. */
export function initAnalytics(opts?: { distinctId?: string }): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const mod = (await import('posthog-react-native' as string).catch(() => null)) as {
        default: { new (apiKey: string, options?: Record<string, unknown>): AnalyticsProvider };
      } | null;
      const apiKey = process.env.EXPO_PUBLIC_POSTHOG_KEY;
      if (mod?.default && apiKey) {
        provider = new mod.default(apiKey, {
          host: process.env.EXPO_PUBLIC_POSTHOG_HOST ?? 'https://in.i.posthog.com',
          captureAppLifecycleEvents: true,
        });
      }
    } catch {
      provider = null;
    }
    if (opts?.distinctId) provider?.identify(opts.distinctId);
    // Replay anything queued while offline or before the SDK existed.
    const persisted = await loadPersistedQueue();
    for (const e of persisted) provider?.track(e.event, e.props);
    for (const e of fallbackQueue.splice(0)) provider?.track(e.event, e.props);
  })();
  return initPromise;
}

/**
 * Track a PRD §11 event. Consent-gated AI-surface events are dropped when the
 * user has declined analytics on AI features (PRD §7.2 consent matrix).
 */
export function track<E extends keyof AnalyticsProps>(
  event: E,
  props: AnalyticsProps[E],
): void;
export function track(event: string, props?: Record<string, unknown>): void;
export function track(event: string, props?: Record<string, unknown>): void {
  if (CONSENT_GATED_EVENTS.has(event) && !consentForAiSurfaces) return;

  const enriched = { ...props, $timestamp: new Date().toISOString(), source: 'mobile' };
  if (!provider) {
    fallbackQueue.push({ event, props: enriched, at: new Date().toISOString() });
    if (fallbackQueue.length > MAX_QUEUE) fallbackQueue.shift();
    void persistQueue();
    return;
  }
  provider.track(event, enriched);
}

export async function flushAnalytics(): Promise<void> {
  if (provider) await provider.flush().catch(() => undefined);
}

export { ANALYTICS_EVENTS };
