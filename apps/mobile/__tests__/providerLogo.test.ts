// The provider logo helper is small, but it has three behaviours the connected
// apps screen depends on and cannot be seen by reading the screen: it must
// return null (so the monogram tile renders) when no key is configured, it must
// build a well-formed logo.dev URL when one is, and it must normalise the
// catalog's domain however it arrives.
//
// The key is read from the environment at module load, so each case re-imports
// the module with a fresh env — the same reason the app can ship without a key.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const KEY = 'pk_test_example';

async function load() {
  vi.resetModules();
  return import('../lib/providerLogo');
}

describe('providerLogoUrl', () => {
  let original: string | undefined;
  beforeEach(() => {
    original = process.env.EXPO_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY;
    else process.env.EXPO_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY = original;
  });

  it('degrades to no logo when the key is absent', async () => {
    delete process.env.EXPO_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY;
    const { providerLogoUrl, hasLogoProvider } = await load();
    expect(hasLogoProvider()).toBe(false);
    // A null here is what keeps ProviderMark on its monogram fallback.
    expect(providerLogoUrl('blinkit.com', 44)).toBeNull();
  });

  it('builds a logo.dev URL for a catalog domain', async () => {
    process.env.EXPO_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY = KEY;
    const { providerLogoUrl, hasLogoProvider } = await load();
    expect(hasLogoProvider()).toBe(true);
    const url = providerLogoUrl('zeptonow.com', 52);
    expect(url).toContain('https://img.logo.dev/zeptonow.com?');
    expect(url).toContain(`token=${KEY}`);
    // 2x the on-screen size, so the mark is crisp without shipping huge files.
    expect(url).toContain('size=104');
  });

  it('normalises whatever the catalog hands over', async () => {
    process.env.EXPO_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY = KEY;
    const { providerLogoUrl } = await load();
    for (const raw of ['https://www.Blinkit.com/shop', 'www.blinkit.com', ' BLINKIT.COM ']) {
      expect(providerLogoUrl(raw, 44)).toContain('https://img.logo.dev/blinkit.com?');
    }
  });

  it('returns null for a provider with no domain', async () => {
    process.env.EXPO_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY = KEY;
    const { providerLogoUrl } = await load();
    expect(providerLogoUrl(null, 44)).toBeNull();
    expect(providerLogoUrl('', 44)).toBeNull();
  });
});
