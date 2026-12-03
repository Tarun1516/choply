// Clerk's own native authentication UI for the sign-in / create-account
// screens. `AuthView` (from @clerk/expo/native) renders Clerk's native
// SwiftUI (iOS) / Jetpack Compose (Android) flows inline, driven by the
// strategies configured in the Clerk dashboard. On success the session syncs
// with the JS SDK and the caller navigates on `user`.
//
// Degradation paths: on web (no SwiftUI/Compose surface) this renders Clerk's
// browser-native <SignIn/>/<SignUp/>; without a publishable key both platforms
// show an explanatory notice instead of a dead-end auth surface.
import { useEffect, useRef } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AuthView, type AuthViewMode } from '@clerk/expo/native';
import { SignIn, SignUp } from '@clerk/expo/web';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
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
  /** Called once, when the flow finishes and a user now exists. */
  onComplete?: () => void;
  /**
   * When false the user must finish authenticating to leave the screen. Used
   * on the create-account entry so they cannot accidentally drop back.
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

  // React to flow completion. Firing on the transition (not on "already
  // signed in") keeps a re-mount from re-navigating.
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
  // surface can work. Bail out with an explanation on both platforms.
  if (!CLERK_PUBLISHABLE_KEY) {
    return (
      <View style={containerStyle}>
        <View style={styles.notice}>
          <AppText style={[typeScale.bodyLarge, styles.center, { color: theme.textSecondary }]}>
            Sign-in is unavailable right now: the Clerk publishable key is missing in this build.
          </AppText>
          {__DEV__ ? (
            <>
              <AppText style={[typeScale.caption, styles.center, { color: theme.textSecondary, marginTop: 12 }]}>
                apps/mobile/.env exists but EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY is empty. Paste your
                pk_test_ / pk_live_ key from dashboard.clerk.com → API keys, then restart the dev
                server with `pnpm start --clear` so the bundle picks it up.
              </AppText>
              <Pressable
                onPress={() => { if (onDismiss) onDismiss(); }}
                accessibilityRole="button"
                accessibilityLabel="Back to language choice"
                style={({ pressed }) => ({
                  marginTop: 20,
                  paddingVertical: 12,
                  paddingHorizontal: 24,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: theme.border,
                  backgroundColor: pressed ? theme.surfaceMuted : 'transparent',
                })}
              >
                <AppText style={[typeScale.titleMedium, { color: theme.text }]}>Back</AppText>
              </Pressable>
            </>
          ) : null}
          {onDismiss && !__DEV__ ? (
            <Pressable
              onPress={onDismiss}
              accessibilityRole="button"
              accessibilityLabel="Go back"
              style={({ pressed }) => ({
                marginTop: 24,
                paddingVertical: 16,
                paddingHorizontal: 32,
                borderRadius: 10,
                backgroundColor: pressed ? theme.primaryPressed : theme.primary,
              })}
            >
              <AppText style={[typeScale.titleMedium, { color: theme.onPrimary }]}>Go back</AppText>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }

  // Web has no SwiftUI/Compose surface — run Clerk's browser sign-in/up flow.
  if (Platform.OS === 'web') {
    const loading = (
      <View style={styles.notice}>
        <ActivityIndicator color={theme.primary} />
      </View>
    );
    const webContainerStyle = {
      ...containerStyle,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 16,
    } as const;
    return (
      <View style={webContainerStyle}>
        {mode === 'signUp' ? <SignUp fallback={loading} /> : <SignIn fallback={loading} />}
      </View>
    );
  }

  return (
    <View style={containerStyle}>
      <AuthView mode={mode} isDismissible={isDismissible} onDismiss={onDismiss} />
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  center: { textAlign: 'center' },
});
