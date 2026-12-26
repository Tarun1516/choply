// expo-router hook for links the OS opens the app with. iOS hands a share over
// as `choply://dataUrl=<key>`, which is not a route: send it to the share
// screen. ShareIntentRouter then reads what was actually shared (on Android
// there is no URL at all, so it does the whole job).
import { getShareExtensionKey } from 'expo-share-intent';

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    return path.includes(`dataUrl=${getShareExtensionKey()}`) ? '/share-intent' : path;
  } catch {
    return path;
  }
}
