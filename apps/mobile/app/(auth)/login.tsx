// Sign-in: Clerk's native auth UI. On success the session syncs with the JS
// SDK and `onComplete` sends the cook into the app.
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
