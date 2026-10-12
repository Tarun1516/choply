// expo-router +native-intent: cold/warm OS shares route into /share-intent
// (FR-1.1). Pairs with lib/shareIntent.ts; runs on every native intent.
import { useEffect } from 'react';
import { useRouter } from 'expo-router';
import { parseShareIntent } from 'expo-share-intent';
import { toScreenParams } from '@/lib/shareIntent';

export default function NativeIntent({ intent }: { intent: unknown }) {
  const router = useRouter();

  useEffect(() => {
    if (!intent) return;
    try {
      // Raw Android intent / iOS extension payload → normalized ShareIntent.
      const parsed = parseShareIntent(intent as never, { resetOnBackground: true });
      const params = toScreenParams(parsed);
      if (params) router.replace(`/share-intent?${params}`);
    } catch {
      // Malformed intent — drop silently; user can paste manually instead.
    }
  }, [intent, router]);

  return null;
}
