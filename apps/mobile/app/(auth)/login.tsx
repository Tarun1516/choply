// Login: Clerk's native sign-in UI (task C7). The hand-rolled email/password +
// phone-OTP form was replaced with `AuthView`, which renders Clerk's native
// SwiftUI (iOS) / Jetpack Compose (Android) flows for the strategies configured
// in the Clerk dashboard. On success the session syncs with the JS SDK and
// `onComplete` sends the cook into the app.
import { router } from 'expo-router';
import ClerkAuthView from '@/components/ClerkAuthView';

export default function LoginScreen() {
  return (
    <ClerkAuthView
      mode="signIn"
      isDismissible
      onComplete={() => router.replace('/(tabs)/home')}
      onDismiss={() => {
        if (router.canGoBack()) router.back();
        else router.replace('/(auth)/welcome');
      }}
    />
  );
}
