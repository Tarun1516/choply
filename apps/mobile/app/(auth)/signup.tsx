// Create account: Clerk's native sign-up UI (task C7). Replaces the hand-rolled
// email/password + email-code form with `AuthView`, which renders Clerk's native
// SwiftUI (iOS) / Jetpack Compose (Android) sign-up and verification flows for
// the strategies configured in the Clerk dashboard.
//
// Two deliberate choices:
// - `isDismissible={false}` keeps the cook inside the flow until an account
//   exists, so they cannot drop back to welcome mid-sign-up.
// - On completion they go to /(auth)/onboarding, not straight into the app:
//   that screen is where units, skill level and the paid-plan vault setup are
//   collected, and the old custom flow sent them there too.
import { router } from 'expo-router';
import ClerkAuthView from '@/components/ClerkAuthView';

export default function SignupScreen() {
  return (
    <ClerkAuthView
      mode="signUp"
      isDismissible={false}
      onComplete={() => router.replace('/(auth)/onboarding')}
    />
  );
}
