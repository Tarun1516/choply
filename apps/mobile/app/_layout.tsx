// Root providers: Clerk session, app session gate, theme. Redirects signed-out
// cooks to the language chooser (first run) or the auth stack, and signed-in
// cooks to the tabs. Push registration, RevenueCat init and the offline banner
// hang off the gate (FR-1, FR-5.2, FR-7.3).
import React, { useEffect } from 'react';
import { Stack, usePathname, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ClerkProvider } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import { SessionProvider, useSession } from '@/lib/session';
import { ThemeProvider, useTheme } from '@/lib/theme/ThemeProvider';
import { isAuthViewActive } from '@/lib/auth-view-state';
import { hydrateStoredLocale, applyRtlLayout, hasChosenLanguage } from '@/lib/i18n';
import { initAnalytics } from '@/lib/analytics';
import { initPurchases, identifyPurchaser } from '@/lib/purchases';
import { configureForegroundPresentation, registerForPush, attachPushTapRouter } from '@/lib/notifications';
import { tagRequestId } from '@/lib/sentry';
import { useIsOffline, onReconnect } from '@/lib/network';
import AppText from '@/components/AppText';
import { FloatingDock } from './(tabs)/_layout';

const CLERK_PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

/** Thin offline notice pinned above the dock (FR-1.8: offline is explicit,
 *  never silently empty). */
function OfflineBanner() {
  const theme = useTheme();
  const offline = useIsOffline();
  if (!offline) return null;
  return (
    <View style={{ position: 'absolute', bottom: 76, left: 16, right: 16, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, backgroundColor: theme.warningSoft, borderWidth: 1, borderColor: theme.warning, alignItems: 'center' }}>
      <AppText style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}>
        Offline — showing what's cached; edits sync when you reconnect
      </AppText>
    </View>
  );
}

function Shell() {
  const theme = useTheme();
  // expo-router's usePathname returns null on first render; a stable string
  // keeps the startsWith checks honest without a separate effect.
  const pathname = usePathname() ?? '/';
  const focusedSession = pathname.startsWith('/partner/session');
  const isDark = theme.mode === 'dark';

  // FR-1.8: replay offline edits the moment connectivity returns, not just on
  // next launch. The queues are idempotent, so a redundant replay is harmless.
  useEffect(() => {
    const off = onReconnect(() => {
      void (async () => {
        try {
          const { flushLwwWrites } = await import('@/lib/offline');
          const { api } = await import('@/lib/client');
          await flushLwwWrites((path, fields) => api.patch(path, fields));
        } catch { /* stays queued */ }
        try {
          const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8787/v1';
          const { flushOfflineShares } = await import('@/lib/powersync');
          const { getSessionTokenSnapshot } = await import('@/lib/client');
          await flushOfflineShares(baseUrl, () => Promise.resolve(getSessionTokenSnapshot()));
        } catch { /* stays queued */ }
      })();
    });
    return off;
  }, []);
  const bg = isDark ? '#16110C' : '#FBF8F4';

  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: bg } }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen name="language" options={{ headerShown: false }} />
        <Stack.Screen name="recipe/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="recipe/edit" options={{ headerShown: false }} />
        <Stack.Screen name="recipe/voice" options={{ headerShown: false }} />
        <Stack.Screen name="recipe/share" options={{ headerShown: false }} />
        <Stack.Screen name="imports/index" options={{ headerShown: false }} />
        <Stack.Screen name="agents/index" options={{ headerShown: false }} />
        <Stack.Screen name="agents/run/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="inbox/index" options={{ headerShown: false }} />
        <Stack.Screen name="memory/index" options={{ headerShown: false }} />
        <Stack.Screen name="workspaces/index" options={{ headerShown: false }} />
        <Stack.Screen name="workspaces/detail" options={{ headerShown: false }} />
        <Stack.Screen name="cook-together/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="settings/index" options={{ headerShown: false }} />
        <Stack.Screen name="settings/billing" options={{ headerShown: false }} />
        <Stack.Screen name="settings/vault" options={{ headerShown: false }} />
        <Stack.Screen name="settings/language" options={{ headerShown: false }} />
        <Stack.Screen name="settings/profile" options={{ headerShown: false }} />
        <Stack.Screen name="settings/notifications" options={{ headerShown: false }} />
        <Stack.Screen name="settings/autobuy" options={{ headerShown: false }} />
        <Stack.Screen name="ai/history" options={{ headerShown: false }} />
        <Stack.Screen name="partner/setup" options={{ headerShown: false }} />
        <Stack.Screen name="partner/session/[id]" options={{ headerShown: false }} />
      </Stack>
      <OfflineBanner />
      {/* Persistent floating dock navigation bar visible on all pages */}
      {!focusedSession ? <FloatingDock /> : null}
    </View>
  );
}

/** Session gate: one routing authority for signed-out vs signed-in (FR-1). */
function Gate() {
  const { user, loading } = useSession();
  const segments = useSegments();
  const router = useRouter();

  // Cold-start hydration of the persisted locale + RTL layout direction.
  useEffect(() => {
    void hydrateStoredLocale().then(() => applyRtlLayout());
  }, []);

  useEffect(() => {
    if (loading) return;
    // Clerk's native AuthView never navigates itself: while it is mounted the
    // Gate stands down and the screen decides where to go next.
    if (isAuthViewActive()) return;
    const seg0 = segments[0] ?? '';
    const seg1 = (segments as readonly string[])[1] ?? '';
    const onChooser = seg0 === 'language';
    const inAuth = seg0 === '(auth)';
    const atRoot = seg0 === '' || seg0 === 'index';
    // Post-sign-up screens are part of the auth stack by design and own their
    // own exit; the gate must not yank a signed-in user off them.
    const postSignup = ['onboarding', 'vault-setup', 'vault-recover'].includes(seg1);

    if (!user) {
      if (onChooser || inAuth) return;
      if (!atRoot) {
        router.replace('/(auth)/welcome');
        return;
      }
      // Entry route: first run goes to the chooser, everyone else to welcome.
      void hasChosenLanguage()
        .then((chosen) => router.replace(chosen ? '/(auth)/welcome' : '/language'))
        .catch(() => router.replace('/language'));
      return;
    }

    if (atRoot || onChooser || (inAuth && !postSignup)) router.replace('/(tabs)/home');
    tagRequestId(null);
  }, [user, loading, segments, router]);

  // Push registration on every authenticated launch — idempotent per token.
  useEffect(() => {
    if (!user || loading) return;
    configureForegroundPresentation();
    void registerForPush();
  }, [user, loading]);

  // Notification tap → deep-link (docs/08 §14: every push deep-links).
  useEffect(() => {
    if (!user || loading) return;
    return attachPushTapRouter((route) => router.push(route as never));
  }, [user, loading, router]);

  // RevenueCat rail: configure once the session resolves. No-op when the
  // SDK/key are absent (the billing screen then uses the Razorpay hosted rail).
  useEffect(() => {
    if (loading) return;
    void initPurchases(user?.id ?? null).then((live) => {
      if (live && user?.id) void identifyPurchaser(user.id);
    });
  }, [user, loading]);

  // Product analytics init (PostHog) once per session.
  useEffect(() => {
    if (loading) return;
    void initAnalytics(user?.id ? { distinctId: user.id } : undefined);
  }, [user, loading]);

  return null;
}

export default function RootLayout() {
  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => {});
  }, []);

  const inner = (
    <SafeAreaProvider>
      <SessionProvider clerkAvailable={Boolean(CLERK_PUBLISHABLE_KEY)}>
        <Gate />
        <ThemeProvider>
          <Shell />
        </ThemeProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );

  if (!CLERK_PUBLISHABLE_KEY) return inner;

  return (
    <ClerkProvider publishableKey={CLERK_PUBLISHABLE_KEY} tokenCache={tokenCache}>
      {inner}
    </ClerkProvider>
  );
}
