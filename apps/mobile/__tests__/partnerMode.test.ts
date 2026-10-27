// One-time partner capture-mode sheet (changes.md §5): account-keyed seen
// state with a SERVER mirror, so a reinstall on the same account never
// re-shows the sheet, plus fire-and-forget mirroring of the user's pick.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { storageDelete } from '../lib/storage';
import {
  resolveModeSheetState,
  mirrorModeSheetToServer,
  markModeSheetSeen,
  setLastFrameMode,
  hasSeenModeSheet,
  getLastFrameMode,
  DEFAULT_MODE,
  type ModeSheetApi,
} from '../lib/partnerMode';

const USER = 'acct-mode-1';

beforeEach(async () => {
  // Real per-test reset: wipe this account's two keys from the store.
  await storageDelete(`choply.partnerMode.seen.${USER}`);
  await storageDelete(`choply.partnerMode.last.${USER}`);
});

function apiMock(me: unknown, fail = false): ModeSheetApi & { patches: Array<{ path: string; body: unknown }> } {
  const patches: Array<{ path: string; body: unknown }> = [];
  return {
    patches,
    get: vi.fn(async (_path: string) => {
      if (fail) throw new Error('offline');
      return me;
    }),
    patch: vi.fn(async (path: string, body: unknown) => {
      patches.push({ path, body });
      return {};
    }),
  } as unknown as ModeSheetApi & { patches: Array<{ path: string; body: unknown }> };
}

const meWith = (settings: Record<string, unknown> | null) => ({ settings });

describe('resolveModeSheetState (changes.md §5 — keyed to the account)', () => {
  it('short-circuits on the local flag without a server round-trip', async () => {
    await markModeSheetSeen(USER);
    await setLastFrameMode(USER, 'ondemand');
    const api = apiMock(meWith(null));
    const state = await resolveModeSheetState(USER, api);
    expect(state).toEqual({ seen: true, lastMode: 'ondemand' });
    expect(api.get).not.toHaveBeenCalled();
  });

  it('a fresh install of a seen account takes the server mirror as truth', async () => {
    // Local storage is empty (reinstall); the server knows this account saw it.
    const api = apiMock(meWith({ partnerModeSheetSeen: true, lastFrameMode: 'continuous' }));
    const state = await resolveModeSheetState(USER, api);
    expect(state).toEqual({ seen: true, lastMode: 'continuous' });
    // And the local fast-path is backfilled for next launch.
    expect(await hasSeenModeSheet(USER)).toBe(true);
    expect(await getLastFrameMode(USER)).toBe('continuous');
  });

  it('a server mirror that has never seen the sheet keeps it unseen', async () => {
    const api = apiMock(meWith({ partnerModeSheetSeen: false, lastFrameMode: null }));
    const state = await resolveModeSheetState(USER, api);
    expect(state).toEqual({ seen: false, lastMode: DEFAULT_MODE });
    expect(await hasSeenModeSheet(USER)).toBe(false);
  });

  it('an unseen account still adopts the server\u2019s last-used mode', async () => {
    const api = apiMock(meWith({ partnerModeSheetSeen: false, lastFrameMode: 'phase_auto' }));
    const state = await resolveModeSheetState(USER, api);
    expect(state).toEqual({ seen: false, lastMode: 'phase_auto' });
  });

  it('falls back to local-only when the server is unreachable (offline cook)', async () => {
    const api = apiMock(meWith(null), true);
    const state = await resolveModeSheetState(USER, api);
    expect(state).toEqual({ seen: false, lastMode: DEFAULT_MODE });
  });

  it('an invalid stored mode string falls back to phase_auto, never continuous', async () => {
    const api = apiMock(meWith({ partnerModeSheetSeen: false, lastFrameMode: 'hyperdrive' }));
    const state = await resolveModeSheetState(USER, api);
    expect(state.lastMode).toBe(DEFAULT_MODE);
  });
});

describe('mirrorModeSheetToServer (changes.md §5)', () => {
  it('PATCHes /me/settings with the partnerMode block — names only', async () => {
    const api = apiMock(meWith(null));
    mirrorModeSheetToServer(api, { hasSeenModeSheet: true, lastFrameMode: 'ondemand' });
    // Fire-and-forget: flush the microtask queue.
    await new Promise((r) => setTimeout(r, 0));
    expect(api.patches).toEqual([
      { path: '/me/settings', body: { partnerMode: { hasSeenModeSheet: true, lastFrameMode: 'ondemand' } } },
    ]);
  });

  it('never rejects the caller — a failed mirror is swallowed', async () => {
    const failing = {
      patches: [] as unknown[],
      get: vi.fn(async () => ({})),
      patch: vi.fn(async () => {
        throw new Error('network down');
      }),
    } as unknown as ModeSheetApi;
    expect(() => mirrorModeSheetToServer(failing, { hasSeenModeSheet: true })).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });
});
