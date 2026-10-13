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
// It degrades gracefully on its own: on web, or in a build without the
// `@clerk/expo` config plugin linked (Expo Go), it renders an explanatory notice
// instead of crashing — so we only supply a themed, safe-area-padded container.
//
// Flow completion: Clerk's native view deliberately never navigates itself, so
// this wrapper watches for a user to appear and hands control to `onComplete`.
// While it is mounted it also marks the auth view as active, which stands the
// root Gate down so it cannot redirect to /(tabs)/home out from under the flow.
import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AuthView, type AuthViewMode } from '@clerk/expo/native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useSession } from '@/lib/session';
import { markAuthViewMounted, releaseAuthViewMounted } from '@/lib/auth-view-state';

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

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.bg,
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
      }}
    >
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

