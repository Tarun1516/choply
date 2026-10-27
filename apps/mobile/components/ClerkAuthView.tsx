// Clerk's own native authentication UI for the sign-in / create-account
// screens (task C7). Replaces the hand-rolled email/phone-OTP forms that used
// to live in (auth)/login.tsx and (auth)/signup.tsx.
//
// `AuthView` (from @clerk/expo/native) renders Clerk's native SwiftUI (iOS) /
// Jetpack Compose (Android) sign-in, sign-up and verification flows inline,
// driven by the strategies configured in the Clerk dashboard. On success the
// session syncs with the JS SDK, so the app's Gate still sees `user` and routes
// to /(tabs)/home exactly as before.
//
// It degrades gracefully: without the `@clerk/expo` config plugin linked (Expo
// Go) the native view renders Clerk's own explanatory notice instead of
// crashing. On web — where Clerk's SwiftUI/Compose view does not exist at all —
// this wrapper renders Clerk's browser-native <SignIn/>/<SignUp/> (clerk-js,
// re-exported by @clerk/expo/web) instead, so a browser session gets a real
// auth flow rather than a "not available" message. When the build has no
// publishable key at all, both platforms show a plain "key is missing" notice
// (the app is in offline signed-out mode) instead of a dead-end auth surface.
// Either way this component only supplies a themed, safe-area-padded container
// around whichever surface.
import { useEffect, useRef } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { typeScale } from '@choply/config';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AuthView, type AuthViewMode } from '@clerk/expo/native';
import { SignIn, SignUp } from '@clerk/expo/web';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useSession } from '@/lib/session';
import { markAuthViewMounted, releaseAuthViewMounted } from '@/lib/auth-view-state';
import AppText from '@/components/AppText';

// Mirrors the root layout's boot-time gate: when the key is missing the
// SessionProvider runs offline signed-out (no ClerkProvider mounted), so the
// web components' wrapped-by-provider assertion would throw at render time.
const CLERK_PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '';

interface Props {
  mode: AuthViewMode;
  /** Dismiss the native view (back out to welcome). */
  onDismiss?: () => void;
  /**
   * Called once, when the native flow finishes and a user now exists.
   * Login sends them to the app; sign-up sends them to onboarding.
   */
  onComplete?: () => void;
  /**
   * When false the user must finish authenticating to leave the screen. Used on
   * the create-account entry so they cannot accidentally drop back to welcome.
   * @default true
   */
  isDismissible?: boolean;
}

export default function ClerkAuthView({
  mode,
  onDismiss,
  onComplete,
  isDismissible = true,
}: Props) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useSession();

  // Stand the root Gate down for as long as this screen is on the stack.
  useEffect(() => {
    markAuthViewMounted();
    return releaseAuthViewMounted;
  }, []);

  // React to flow completion. `user` is the only signal Clerk gives us, and it
  // is exactly what the old custom flows keyed off too. Firing on the transition
  // (not on "already signed in") keeps a re-mount from re-navigating.
  const completed = useRef(false);
  useEffect(() => {
    if (!user || completed.current) return;
    completed.current = true;
    onComplete?.();
  }, [user, onComplete]);

  const containerStyle = {
    flex: 1,
    backgroundColor: theme.bg,
    paddingTop: insets.top,
    paddingBottom: insets.bottom,
  } as const;

  // Without a key the root layout mounts no ClerkProvider, so neither Clerk
  // surface can work: the web components throw at render time, and the native
  // AuthView only paints its chrome (no form) against a missing provider. Bail
  // out with an explanation on both platforms instead of a dead-end screen.
  if (!CLERK_PUBLISHABLE_KEY) {
    return (
      <View style={containerStyle}>
        <View style={styles.notice}>
          <AppText style={[styles.noticeText, { color: theme.textSecondary }]}>
            Sign-in is unavailable right now: the Clerk publishable key is missing in this build.
          </AppText>
          {__DEV__ ? (
            <AppText style={[styles.noticeHint, { color: theme.textSecondary }]}>
              For local development: add EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY to apps/mobile/.env,
              then restart the dev server.
            </AppText>
          ) : null}
          {/* AuthView normally owns the close affordance; the notice must not
              be a dead end (the auth stack hides its header). `isDismissible`
              is about staying inside a *working* sign-up flow — with no key
              there is no flow to stay in, so leave when the caller allows it.
              Plain object style (not a `pressed` callback): the release build
              ignored the callback form here and laid the button out unstyled. */}
          {onDismiss ? (
            <Pressable
              onPress={onDismiss}
              accessibilityRole="button"
              accessibilityLabel="Go back"
              style={{
                marginTop: 24,
                paddingVertical: 16,
                paddingHorizontal: 32,
                borderRadius: 999,
                backgroundColor: theme.primary,
              }}
            >
              <AppText style={{ color: theme.onPrimary, ...typeScale.titleM,}}>
                Go back
              </AppText>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }

  // Web has no SwiftUI/Compose surface — run Clerk's browser sign-in/up flow.
  // `SignIn`/`SignUp` mount clerk-js and drive the dashboard-configured
  // strategies; completion syncs into the JS SDK exactly like the native view.
  if (Platform.OS === 'web') {
    // clerk-js loads asynchronously; `fallback` keeps the screen from going
    // blank while its bundle is fetched (and is what we render between the
    // provider mounting and the sign-in surface being ready).
    const loading = (
      <View style={styles.notice}>
        <ActivityIndicator color={theme.primary} />
      </View>
    );
    // Center the browser sign-in/up card vertically and horizontally on every
    // viewport (task C1): clerk-js keeps its card's intrinsic width, so a
    // plain flex column without centering pins it to the top on tall screens.
    const webContainerStyle = {
      ...containerStyle,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 16,
    } as const;
    return (
      <View style={webContainerStyle}>
        {mode === 'signUp' ? (
          <SignUp fallback={loading} />
        ) : (
          // `signIn` and `signInOrUp` both route through the sign-in surface;
          // its capability link offers sign-up where the dashboard allows it.
          <SignIn fallback={loading} />
        )}
      </View>
    );
  }

  return (
    <View style={containerStyle}>
      <AuthView
        mode={mode}
        isDismissible={isDismissible}
        onDismiss={onDismiss}
        // No `logo` prop: the auth surfaces stay logo-free (task C2). When
        // omitted, Clerk falls back to the dashboard-configured logo; setting
        // logoMaxHeight to 0 is not reliable, so we accept Clerk's default mark.
      />
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  noticeText: {
    ...typeScale.bodyL,textAlign: 'center',
  },
  noticeHint: {
    marginTop: 12,
    ...typeScale.body,textAlign: 'center',
    opacity: 0.8,
  },
});
