// Provider logos, with a guaranteed fallback.
//
// The catalog on the server carries each provider's public domain; this module
// turns that into a real logo URL via logo.dev. The monogram tile in
// components/ProviderMark.tsx stays as the fallback, because a logo service is
// a third party: if the key is missing, the device is offline, or the domain is
// not in logo.dev's index, the tile must still render something recognisable
// rather than a broken image.
//
// The key is logo.dev's PUBLISHABLE key, which is designed to be shipped in a
// client bundle (it identifies the account, it does not authorize writes). It is
// read from the environment and never hardcoded here; the app degrades to
// monograms when it is absent, which is also what the browser E2E exercises.

const PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY ?? '';

/** True when real provider marks can be requested at all. */
export function hasLogoProvider(): boolean {
  return PUBLISHABLE_KEY.length > 0;
}

/**
 * URL for a provider's logo, or null when it cannot be resolved.
 *
 * `size` is the on-screen size in pt; the request asks for 2x so the mark stays
 * crisp on a retina screen without shipping oversized bitmaps.
 */
export function providerLogoUrl(domain: string | null | undefined, size = 52): string | null {
  if (!PUBLISHABLE_KEY || !domain) return null;
  // logo.dev wants the bare host; the catalog stores it that way, but be
  // forgiving if a value ever arrives as a full URL or with a leading www.
  const host = domain
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
  if (!host) return null;
  const px = Math.round(size * 2);
  const params = new URLSearchParams({
    token: PUBLISHABLE_KEY,
    size: String(px),
    format: 'png',
    retina: 'true',
    fallback: '404',
  });
  return `https://img.logo.dev/${host}?${params.toString()}`;
}
