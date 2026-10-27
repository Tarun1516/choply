// Capture-mode preference persistence (changes.md §5).
//
// Keyed to the ACCOUNT, not the device: the one-time sheet must never re-appear
// after an app update or a reinstall on the same account. `expo-secure-store` /
// localStorage both scope to one installation, so the flag is ALSO mirrored to
// the server via `lastFrameMode`/`hasSeenModeSheet` on the user's session
// preference — the local key is the fast path, the server is the source of
// truth on a fresh install.
//
// Never contains anything sensitive — mode names only.
import { storageGet, storageSet } from './storage';

export type FrameModePref = 'continuous' | 'ondemand' | 'phase_auto';

/** Default when nothing is chosen or a dismissal happens without a pick. */
export const DEFAULT_MODE: FrameModePref = 'phase_auto';

const KEY_PREFIX = 'choply.partnerMode.';

function seenKey(userId: string): string {
  return `${KEY_PREFIX}seen.${userId}`;
}
function modeKey(userId: string): string {
  return `${KEY_PREFIX}last.${userId}`;
}

/** Has this account ever seen the one-time mode sheet? */
export async function hasSeenModeSheet(userId: string): Promise<boolean> {
  return (await storageGet(seenKey(userId)).catch(() => null)) === '1';
}

export async function markModeSheetSeen(userId: string): Promise<void> {
  await storageSet(seenKey(userId), '1').catch(() => undefined);
}

/** Last-used capture mode for this account; `phase_auto` when unset. */
export async function getLastFrameMode(userId: string): Promise<FrameModePref> {
  const raw = await storageGet(modeKey(userId)).catch(() => null);
  return raw === 'continuous' || raw === 'ondemand' || raw === 'phase_auto' ? raw : DEFAULT_MODE;
}

export async function setLastFrameMode(userId: string, mode: FrameModePref): Promise<void> {
  await storageSet(modeKey(userId), mode).catch(() => undefined);
}

// ── Server mirror (changes.md §5 — "key it to the account, not the device") ──
// The local SecureStore/localStorage flag dies with the installation, so the
// sheet's seen-state is ALSO mirrored to user_settings via PATCH /me/settings.
// The local key stays the fast path; the server is authoritative on a fresh
// install with the same account.

export interface ModeSheetApi {
  get: <T>(path: string) => Promise<T>;
  patch: <T>(path: string, body: unknown) => Promise<T>;
}

interface MeSettingsResponse {
  settings?: { partnerModeSheetSeen?: boolean; lastFrameMode?: string | null } | null;
}

function asFrameMode(v: unknown): FrameModePref | null {
  return v === 'continuous' || v === 'ondemand' || v === 'phase_auto' ? v : null;
}

/**
 * Account-authoritative mode-sheet state: consult the server mirror whenever
 * the local flag says unseen, and backfill local state from the server answer.
 * Falls back to local-only when the network is down — the sheet may re-show
 * once offline, which is harmless compared to blocking a cook.
 */
export async function resolveModeSheetState(userId: string, api: ModeSheetApi): Promise<{ seen: boolean; lastMode: FrameModePref }> {
  const [seenLocal, lastLocal] = await Promise.all([hasSeenModeSheet(userId), getLastFrameMode(userId)]);
  if (seenLocal) return { seen: true, lastMode: lastLocal };
  try {
    const me = await api.get<MeSettingsResponse>('/me');
    const serverMode = asFrameMode(me.settings?.lastFrameMode);
    const serverSeen = me.settings?.partnerModeSheetSeen === true;
    if (serverMode) await setLastFrameMode(userId, serverMode);
    if (serverSeen) await markModeSheetSeen(userId);
    return { seen: serverSeen, lastMode: serverMode ?? lastLocal };
  } catch {
    return { seen: seenLocal, lastMode: lastLocal };
  }
}

/** Fire-and-forget mirror — never blocks or fails a session start. */
export function mirrorModeSheetToServer(api: ModeSheetApi, patch: { hasSeenModeSheet?: boolean; lastFrameMode?: FrameModePref }): void {
  void api
    .patch('/me/settings', { partnerMode: patch })
    .catch(() => undefined);
}
