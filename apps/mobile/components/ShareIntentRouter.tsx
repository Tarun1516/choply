// "Share → Uneats" from any app: when the native module reports something
// shared, open the share screen with it. Mounted once, beside the root Stack.
import { useEffect } from 'react';
import { useRouter } from 'expo-router';
import { useShareIntentContext } from 'expo-share-intent';
import { toScreenParams } from '@/lib/shareIntent';

export default function ShareIntentRouter() {
  const router = useRouter();
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntentContext();

  useEffect(() => {
    if (!hasShareIntent) return;
    const params = toScreenParams(shareIntent);
    // Cleared first, so coming back to the app does not import it twice.
    resetShareIntent();
    if (params) router.replace(`/share-intent?${params}`);
  }, [hasShareIntent, shareIntent, resetShareIntent, router]);

  return null;
}
