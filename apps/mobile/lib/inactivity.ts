// Signing in lasts as long as the app keeps being used: only a cook who has not
// opened it for 45 days is asked to sign in again. The last time the app was in
// use is kept on the device; nothing else ends a session on a timer.
import { storageDelete, storageGet, storageSet } from './storage';

export const INACTIVITY_LIMIT_DAYS = 45;

export const LAST_ACTIVE_KEY = 'choply.lastActiveAt';

/** No record (a fresh sign-in, or the first run with this rule) is not stale. */
export function isStale(lastActive: string | null, now: number = Date.now()): boolean {
  const at = Number(lastActive);
  return Boolean(lastActive) && Number.isFinite(at) && now - at > INACTIVITY_LIMIT_DAYS * 86_400_000;
}

export async function hasBeenAwayTooLong(): Promise<boolean> {
  return isStale(await storageGet(LAST_ACTIVE_KEY));
}

export function markActive(): Promise<void> {
  return storageSet(LAST_ACTIVE_KEY, String(Date.now()));
}

export function forgetActivity(): Promise<void> {
  return storageDelete(LAST_ACTIVE_KEY);
}
