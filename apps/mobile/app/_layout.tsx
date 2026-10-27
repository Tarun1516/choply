// Root providers: Clerk session, app session gate, theme, notifications
// tap-in. Redirects to (auth)/welcome or (tabs)/home by session state (FR-1).
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { typeScale } from '@choply/config';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ClerkProvider } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import { SessionProvider, useSession } from '@/lib/session';
import { ThemeProvider, useTheme } from '@/lib/theme/ThemeProvider';
import { isAuthViewActive } from '@/lib/auth-view-state';
import { hydrateStoredLocale, useAppLanguage, applyRtlLayout, hasChosenLanguage, t } from '@/lib/i18n';
import { initSentry, tagRequestId } from '@/lib/sentry';
import { initAnalytics } from '@/lib/analytics';
import { initPurchases, identifyPurchaser } from '@/lib/purchases';
import { configureForegroundPresentation, registerForPush, attachPushTapRouter } from '@/lib/notifications';
import { useIsOffline } from '@/lib/network';
import NetworkBanner from '@/components/NetworkBanner';
import AppText from '@/components/AppText';

// Custom-flow quickstart (Expo Go compatible): publishable key + SecureStore
// token cache. When MISSING the app must not crash — SessionProvider runs in
// its offline signed-out mode and Shell shows a localized dev notice.
const CLERK_PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '';

// Typeface: the app renders in the SYSTEM face — San Francisco on iOS, the
// platform default on Android (HIG typography.md › Using system fonts: don't
// embed system fonts). No font load gates first paint; the splash holds only
// until the persisted locale has resolved so no screen flashes the wrong
// language.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

function Gate() {
  const { user, loading } = useSession();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    // Clerk's native AuthView never navigates itself: it stays mounted when it
    // completes and the app is expected to react to the resulting session. If
    // this effect ran then it would replace to /(tabs)/home the instant `user`
    // appeared — yanking the route out from under the just-finished flow and
    // skipping post-sign-up onboarding. While an auth view is mounted the Gate
    // stands down and the screen decides (login -> tabs, signup -> onboarding).
    if (isAuthViewActive()) return;
    // Routing authority for the signed-out flow lives here, in one place, on
    // purpose. The language chooser (FR-1.5) has to be reached BEFORE auth,
    // and deciding that in a separate screen-level effect raced this guard:
    // this effect saw "/" with no user and replaced to /welcome before the
    // chooser's async storage read had resolved, so the chooser was
    // unreachable and every cook landed on sign-in in a language they never
    // picked. One decision, one place, no race.
    const seg0 = segments[0] ?? '';
    // useSegments() is typed as a single-element tuple, but the (auth) routes
    // are nested — /(auth)/onboarding yields ['(auth)', 'onboarding'] at
    // runtime. Read it off the array rather than the tuple type.
    const seg1 = (segments as readonly string[])[1] ?? '';
    const onChooser = seg0 === 'language';
    const inAuth = seg0 === '(auth)';
    const atRoot = seg0 === '';
    // Screens reached AFTER a successful sign-in. The old custom flow replaced
    // to /(auth)/onboarding once the account existed, but this same guard sent
    // every signed-in user off the (auth) stack — so onboarding was effectively
    // unreachable. These routes are exempt: they are only ever entered with a
    // user already present, and they each own their own exit.
    const postSignup = ['onboarding', 'vault-setup', 'vault-recover'].includes(seg1);

    if (!user) {
      // The chooser owns its own next step (it persists the choice, then
      // navigates), so leave it alone.
      if (onChooser) return;
      if (inAuth) return;
      if (!atRoot) {
        router.replace('/(auth)/welcome');
        return;
      }
      // On the entry route: first run goes to the chooser, everyone else to
      // sign-in. Falls open to the chooser if the flag cannot be read — an
      // unreadable flag must never lock a cook out of signing in.
      void hasChosenLanguage()
        .then((chosen) => router.replace(chosen ? '/(auth)/welcome' : '/language'))
        .catch(() => router.replace('/language'));
      return;
    }

    // Signed in: never leave someone on the chooser, the entry route, or the
    // auth stack — except for the post-sign-up screens, which are part of that
    // stack by design. The entry route matters on every cold start that
    // restores a session (and for the dev auth bypass): app/index.tsx renders
    // null, so staying there is a blank screen.
    if (atRoot || onChooser || (inAuth && !postSignup)) router.replace('/(tabs)/home');
    tagRequestId(null);
  }, [user, loading, segments, router]);

  // Push registration on every authenticated launch — idempotent per token.
  useEffect(() => {
    if (!user || loading) return;
    configureForegroundPresentation();
    void registerForPush();
  }, [user, loading]);

  // Notification tap → deep-link (docs/08 §14: every push deep-links). Warm
  // start rides the response listener; cold start (tap launched the app) is
  // recovered from the last stored notification response.
  useEffect(() => {
    if (!user || loading) return;
    return attachPushTapRouter((route) => router.push(route as never));
  }, [user, loading, router]);

  // RevenueCat rail: configure once the session resolves and attach the user
  // id so store entitlements survive reinstalls. No-op when the SDK/key are
  // absent (PaywallSheet then uses the Razorpay hosted rail).
  useEffect(() => {
    if (loading) return;
    void initPurchases(user?.id ?? null).then((live) => {
      if (live && user?.id) void identifyPurchaser(user.id);
    });
  }, [user?.id, loading]);

  return null;
}

function Shell() {
  const theme = useTheme();
  const { user } = useSession();
  const offline = useIsOffline();
  return (
    <>
      <StatusBar style="auto" />
      {/* changes.md checklist #6 — a device-level connectivity failure is
          announced once, globally, instead of every screen failing in place. */}
      <NetworkBanner visible={offline} />
      {/* Only warn while actually signed out — the EXPO_PUBLIC_DEV_TOKEN E2E
          path is intentionally key-less yet fully signed in. */}
      {!CLERK_PUBLISHABLE_KEY && !user && __DEV__ ? (
        <View style={{ paddingHorizontal: 16, paddingVertical: 8, backgroundColor: theme.warning }}>
          <AppText style={{ color: theme.onWarning, ...typeScale.caption,textAlign: 'center' }}>{t('auth.clerkKeyMissing')}</AppText>
        </View>
      ) : null}
      <Gate />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }}>
        <Stack.Screen name="share-intent" options={{ presentation: 'modal' }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  // Cold-boot language gate: hold the first paint until the persisted locale
  // resolves, so already-mounted screens never flash the system locale when
  // the user picked another (hydration is <100ms; never throws).
  const [booted, setBooted] = useState(false);
  useEffect(() => {
    initSentry();
    void initAnalytics();
    // Cold-boot language persistence: SecureStore read is async, so the
    // first render may use the system locale; hydrate + re-render in Tamil
    // (or whatever the user picked) once the stored choice resolves.
    // applyRtlLayout runs after hydration so RTL locales boot mirrored.
    void hydrateStoredLocale().then(() => applyRtlLayout()).finally(() => setBooted(true));
    // FR-1.8: start the offline sync client at boot. `connect()` was never
    // called from anywhere in the app, so the PowerSync database was created
    // and then never populated — bucket sync could not start and no row was
    // ever downloaded. Non-fatal: getPowerSync() falls back to the SecureStore
    // stub when the native SQLite driver is unavailable (Expo Go).
    void (async () => {
      try {
        const { getPowerSync } = await import('@/lib/powersync');
        const ps = await getPowerSync();
        await ps.connect();
      } catch {
        /* offline sync is best-effort; the app still works online-only */
      }
    })();
  }, []);
  // Subscribed: re-renders the whole tree whenever the language changes.
  useAppLanguage();
  // Nothing gates on fonts — the system face is always available.
  const appReady = booted;
  useEffect(() => {
    if (appReady) void SplashScreen.hideAsync().catch(() => undefined);
  }, [appReady]);
  if (!appReady) return null;

  const inner = (
    // SafeAreaProvider was never mounted even though the package is a
    // dependency, so every useSafeAreaInsets() call in the app (language.tsx,
    // ClerkAuthView, the partner session, tab bars) silently got zeroed insets.
    // Content then sat under notches, status bars and the Android gesture/home
    // bar — which is what made layouts look like they did not fit on a device.
    // Mounting it here, above every screen, is the fix.
    <SafeAreaProvider>
      <SessionProvider clerkAvailable={Boolean(CLERK_PUBLISHABLE_KEY)}>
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
