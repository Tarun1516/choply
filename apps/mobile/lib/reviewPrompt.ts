// Ask for a store rating once, after the first finished cook: a good moment,
// and late enough that the cook has used the app. The store decides whether its
// sheet actually appears. Does nothing on web or in a build without the module.
import { storageGet, storageSet } from '@/lib/storage';

const ASKED_KEY = 'choply.review.asked';

export async function askForReviewAfterCook(): Promise<void> {
  try {
    if (await storageGet(ASKED_KEY)) return;
    const Store = await import('expo-store-review');
    if (!(await Store.isAvailableAsync()) || !(await Store.hasAction())) return;
    await storageSet(ASKED_KEY, '1');
    await Store.requestReview();
  } catch {
    // A rating prompt is never worth an error in the cook's way.
  }
}
