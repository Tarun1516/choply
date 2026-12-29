// Root providers: Clerk session, app session gate, theme. Redirects signed-out
// cooks to the language chooser (first run) or the auth stack, and signed-in
// cooks to the tabs. Push registration, RevenueCat init and the offline banner
// hang off the gate (FR-1, FR-5.2, FR-7.3).
import { useKeyboardOpen } from '@/lib/useKeyboardOpen';
import React, { useEffect } from 'react';
import { Stack, usePathname, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ShareIntentProvider } from 'expo-share-intent';
import ShareIntentRouter from '@/components/ShareIntentRouter';
import { ClerkProvider } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import { SessionProvider, useSession } from '@/lib/session';
import { ThemeProvider, useTheme } from '@/lib/theme/ThemeProvider';
import { useDisplayFont } from '@/lib/theme/useDisplayFont';
import { isAuthViewActive } from '@/lib/auth-view-state';
import { I18nProvider, useAppLanguage, hydrateStoredLocale, applyRtlLayout, hasChosenLanguage } from '@/lib/i18n';
import { getStartupDestination } from '@/lib/startupNavigation';
import { captureInstallPrompt } from '@/lib/homeAgents';
import { initAnalytics, setAnalyticsConsent } from '@/lib/analytics';
import { initPurchases, identifyPurchaser } from '@/lib/purchases';
import { configureForegroundPresentation, registerForPush, attachPushTapRouter } from '@/lib/notifications';
import { initSentry, tagRequestId, withSentry } from '@/lib/sentry';
import { useIsOffline, onReconnect } from '@/lib/network';
import AppText from '@/components/AppText';
import ErrorBoundary from '@/components/ErrorBoundary';
import WebDocumentStyles from '@/components/WebDocumentStyles';
import { FloatingDock } from './(tabs)/_layout';

const CLERK_PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

/** Thin offline notice pinned above the dock (FR-1.8: offline is explicit,
 *  never silently empty). */
// Crash reporting is opt-in by DSN, and starts before anything renders.
initSentry();

function OfflineBanner() {
  const theme = useTheme();
  const offline = useIsOffline();
  if (!offline) return null;
  return (
    <View style={{ position: 'absolute', bottom: 76, left: 16, right: 16, paddingVertical: 8, paddingHorizontal: 14, backgroundColor: theme.warningSoft, borderWidth: 1, borderColor: theme.border, alignItems: 'center' }}>
      <AppText style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}>
        Offline — showing what's cached; edits sync when you reconnect
      </AppText>
    </View>
  );
}

function Shell() {
  const theme = useTheme();
  // Root-level language subscription: any screen (not only the ones that call
  // t() themselves) must re-render when the language changes, so the reset key
  // below remounts the router tree once per language change. Without it, a
  // screen that renders server-side or cached strings kept the old language
  // until it was navigated away from.
  const locale = useAppLanguage();
  // expo-router's usePathname returns null on first render; a stable string
  // keeps the startsWith checks honest without a separate effect.
  const pathname = usePathname() ?? '/';
  const focusedSession = pathname.startsWith('/partner/session');

  // The dock is the app's navigation, so it belongs to the app — not to the
  // first-run flow. Onboarding order is: language chooser → account creation →
  // onboarding/vault → main app. The signed-out stack renders full-screen with
  // no navigation, and the dock appears only once the cook is actually inside
  // the authenticated app.
  const { user } = useSession();
  const segments = useSegments();
  const seg0 = segments[0] ?? '';
  const seg1 = (segments as readonly string[])[1] ?? '';
  // Post-sign-up steps that are part of (auth) but still setup, not the app.
  const inSetup = ['onboarding', 'vault-setup', 'vault-recover'].includes(seg1);
  // The dock rides on app routes only: the tab screens and their pushed
  // detail screens. It is hidden for the chooser, (auth), and while signed out.
  const keyboardOpen = useKeyboardOpen();
  const showDock =
    Boolean(user) && !inSetup && !focusedSession && seg0 !== 'language' && !keyboardOpen;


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
          const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8790/v1';
          const { flushOfflineShares } = await import('@/lib/powersync');
          const { getSessionTokenSnapshot } = await import('@/lib/client');
          await flushOfflineShares(baseUrl, () => Promise.resolve(getSessionTokenSnapshot()));
        } catch { /* stays queued */ }
      })();
    });
    return off;
  }, []);
  // The root wrapper paints behind every screen: a literal here would tint the
  // entire app regardless of the tokens, which is exactly what v2 left behind.
  const bg = theme.bg;

  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />
      {/* Themed selection / caret / scrollbar on the web only. */}
      <WebDocumentStyles />
      {/* Crash safety: a render-time error in ANY screen used to take the whole
          app down (white screen, no recovery). The boundary catches it, reports
          it to Sentry, and shows a retry affordance instead. */}
      <ErrorBoundary>
      {/* The router subtree is keyed on the active language so EVERY screen,
          including ones that cache or memoize their copy, re-reads t() on the
          first frame after a change. This is what makes the switcher visible
          app-wide rather than only on the settings screen. */}
      <Stack key={locale} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: bg } }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen name="language" options={{ headerShown: false }} />
        <Stack.Screen name="recipe/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="recipe/edit" options={{ headerShown: false }} />
        <Stack.Screen name="recipe/voice" options={{ headerShown: false }} />
        <Stack.Screen name="recipe/share" options={{ headerShown: false }} />
        <Stack.Screen name="imports/index" options={{ headerShown: false }} />
        <Stack.Screen name="agents/index" options={{ headerShown: false }} />
        {/* Every agent sub-route the hub can open must be declared here:
            an undeclared dynamic route (/agents/<type>/index) resolved to
            +not-found, so tapping an available agent said "page doesn't exist". */}
        <Stack.Screen name="agents/[type]/index" options={{ headerShown: false }} />
        <Stack.Screen name="agents/kitchen" options={{ headerShown: false }} />
        <Stack.Screen name="agents/history" options={{ headerShown: false }} />
        <Stack.Screen name="agents/debrief" options={{ headerShown: false }} />
        <Stack.Screen name="agents/dinner" options={{ headerShown: false }} />
        <Stack.Screen name="agents/helpers" options={{ headerShown: false }} />
        <Stack.Screen name="pantry/cook" options={{ headerShown: false }} />
        <Stack.Screen name="agents/run/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="inbox/index" options={{ headerShown: false }} />
        <Stack.Screen name="memory/index" options={{ headerShown: false }} />
        <Stack.Screen name="workspaces/index" options={{ headerShown: false }} />
        <Stack.Screen name="workspaces/[id]" options={{ headerShown: false }} />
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
      </ErrorBoundary>
      <ShareIntentRouter />
      <OfflineBanner />
      {/* Navigation opens only once setup is done — see showDock above. */}
      {showDock ? <FloatingDock /> : null}
    </View>
  );
}

/** Keep routed screens unmounted until the session token exists. Deep links
 *  (/ai, /pantry, …) previously mounted immediately and fired their first GET
 *  with no Authorization header, showing "Missing or malformed Bearer token"
 *  until a manual retry even though /me succeeded moments later. */
function ShellGate() {
  const { loading } = useSession();
  const theme = useTheme();
  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.bg }}>
        <ActivityIndicator color={theme.primary} />
      </View>
    );
  }
  return <Shell />;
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

    // Check the saved choice on every entry, including the chooser itself.
    // A restored choice must advance automatically instead of trapping the
    // cook on /language after a restart or completed sign-up.
    void hasChosenLanguage()
      .then((chosen) => {
        const destination = getStartupDestination({ isSignedIn: Boolean(user), hasChosenLanguage: chosen });
        if (!chosen) {
          if (!onChooser) router.replace(destination);
          return;
        }
        if (!user) {
          if (onChooser || !inAuth) router.replace(destination);
          return;
        }
        // Setup screens own their exit. Other auth/entry screens are left only
        // after a real session exists; ordinary authenticated deep links stay.
        if (atRoot || onChooser || (inAuth && !postSignup)) router.replace(destination);
      })
      .catch(() => router.replace('/language'));
    if (user) tagRequestId(null);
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

  // Product analytics init (PostHog) once per session. Apply the stored
  // consent blob BEFORE init so a user who opted out stays opted out across
  // launches — the privacy screen used to write server-side only, so this
  // gate never saw it.
  useEffect(() => {
    if (loading) return;
    const mt = user?.settings?.memoryToggles;
    if (mt) setAnalyticsConsent(mt.pantryContext !== false && mt.memoryPersonalization !== false);
    void initAnalytics(user?.id ? { distinctId: user.id } : undefined);
  }, [user, loading]);

  return null;
}

function RootLayout() {
  // Hold the splash until the display face is registered, so the first screen
  // never paints in the system font and then reflows.
  const { ready: fontReady } = useDisplayFont();
  useEffect(() => {
    if (fontReady) void SplashScreen.hideAsync().catch(() => {});
  }, [fontReady]);

  // Keep the browser's PWA install prompt, if it offers one, so "Add to home
  // screen" can trigger a real install instead of only explaining where the
  // menu is. No-op off the web.
  useEffect(() => {
    captureInstallPrompt();
  }, []);

  const inner = (
    // Outermost, so a share that launched the app is held until the screens exist.
    <ShareIntentProvider>
      <SafeAreaProvider>
        <I18nProvider>
          <SessionProvider clerkAvailable={Boolean(CLERK_PUBLISHABLE_KEY)}>
            <Gate />
            <ThemeProvider>
              <ShellGate />
            </ThemeProvider>
          </SessionProvider>
        </I18nProvider>
      </SafeAreaProvider>
    </ShareIntentProvider>
  );

  if (!fontReady) return null;
  if (!CLERK_PUBLISHABLE_KEY) return inner;

  return (
    <ClerkProvider publishableKey={CLERK_PUBLISHABLE_KEY} tokenCache={tokenCache}>
      {inner}
    </ClerkProvider>
  );
}

export default withSentry(RootLayout);
