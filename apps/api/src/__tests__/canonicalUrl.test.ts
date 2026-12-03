// FR-1.4 canonical URL normalization tests (B1.4).
// We exercise the helper directly (no DB needed) so the assertion set is
// deterministic and survives any Drizzle mocking churn.
import { describe, it, expect } from 'vitest';
import { canonicalizeUrl } from '../routes/imports';

describe('canonicalizeUrl', () => {
  it('returns null for non-URL strings', () => {
    expect(canonicalizeUrl('not a url')).toBeNull();
    expect(canonicalizeUrl('')).toBeNull();
  });

  it('returns null for non-http(s) schemes (no javascript: / file: / etc.)', () => {
    expect(canonicalizeUrl('javascript:alert(1)')).toBeNull();
    expect(canonicalizeUrl('file:///etc/passwd')).toBeNull();
  });

  it('lowercases host but preserves path case', () => {
    expect(canonicalizeUrl('https://Instagram.com/Reel/ABC')).toBe(
      'https://instagram.com/Reel/ABC',
    );
  });

  it('strips utm_* tracking params and sorts the rest alphabetically', () => {
    const a = canonicalizeUrl('https://x.com/post/1?utm_source=ig&z=2&a=1&utm_medium=feed');
    const b = canonicalizeUrl('https://x.com/post/1?a=1&z=2');
    expect(a).toBe(b);
  });

  it('strips fbclid, gclid, igshid, ref, mc_cid, mc_eid', () => {
    const u = 'https://example.com/r?keep=1&fbclid=abc&gclid=xyz&igshid=q&ref=ig&mc_cid=1&mc_eid=2';
    expect(canonicalizeUrl(u)).toBe('https://example.com/r?keep=1');
  });

  it('removes a trailing slash', () => {
    expect(canonicalizeUrl('https://example.com/r/')).toBe('https://example.com/r');
  });

  it('drops the default port for http(s)', () => {
    expect(canonicalizeUrl('https://example.com:443/x')).toBe('https://example.com/x');
    expect(canonicalizeUrl('http://example.com:80/x')).toBe('http://example.com/x');
  });

  it('preserves a non-default port', () => {
    expect(canonicalizeUrl('https://example.com:8443/x')).toBe('https://example.com:8443/x');
  });

  it('two share-sheet copies of the same URL collapse to one canonical form', () => {
    // Same host (no www subdomain); share 1 has utm_*; share 2 has igshid.
    // Both must canonicalise to the same URL.
    const share1 = 'https://instagram.com/reel/AbC/?utm_source=ig_web_copy_link';
    const share2 = 'https://Instagram.com/reel/AbC/?igshid=xyz';
    expect(canonicalizeUrl(share1)).toBe(canonicalizeUrl(share2));
  });

  it('two distinct URLs do NOT collapse', () => {
    expect(canonicalizeUrl('https://x.com/a')).not.toBe(canonicalizeUrl('https://x.com/b'));
  });
});
