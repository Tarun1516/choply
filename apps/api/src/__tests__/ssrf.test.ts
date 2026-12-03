import { describe, expect, it } from 'vitest';
import { assertPublicHttpUrl } from '../lib/ssrf';

describe('SSRF URL guard', () => {
  it.each([
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/',
    'http://172.16.0.1/',
    'http://192.168.1.1/',
    'http://100.64.0.1/',
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://[fd00::1]/',
    'http://localhost/',
    'http://metadata.google.internal/',
    'file:///etc/passwd',
    'ftp://example.com/',
    'http://user:pass@example.com/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0177.0.0.1/',
    'http://[::ffff:127.0.0.1]/',
  ])('rejects %s', (url) => {
    expect(assertPublicHttpUrl(url)).toBeNull();
  });

  it('accepts a normal public HTTPS URL', () => {
    const parsed = assertPublicHttpUrl('https://example.com/recipe?id=1');
    expect(parsed?.hostname).toBe('example.com');
  });
});
