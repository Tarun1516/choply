// Create account: Clerk's native sign-up UI. Completion routes to onboarding
// (units / skill / vault) rather than straight into the app.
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
