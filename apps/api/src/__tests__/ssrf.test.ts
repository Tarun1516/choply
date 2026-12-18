import { describe, expect, it } from 'vitest';
import { assertPublicHttpUrl, assertResolvesPublic } from '../lib/ssrf';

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

describe('assertResolvesPublic (DoH, injected fetch)', () => {
  const doh = (answers: Record<string, string[]>) =>
    (async (input: RequestInfo | URL) => {
      const url = String(input);
      const type = /type=AAAA/.test(url) ? 'AAAA' : 'A';
      const rows = (answers[type] ?? []).map((data) => ({ type: type === 'A' ? 1 : 28, data }));
      return new Response(JSON.stringify({ Answer: rows }), { status: 200 });
    }) as typeof fetch;

  it('accepts a hostname resolving only to public addresses', async () => {
    expect(await assertResolvesPublic('example.com', doh({ A: ['93.184.215.14'] }))).toBe(true);
  });

  it('rejects a public hostname whose A record is metadata/loopback/private', async () => {
    expect(await assertResolvesPublic('evil.example', doh({ A: ['169.254.169.254'] }))).toBe(false);
    expect(await assertResolvesPublic('evil.example', doh({ A: ['127.0.0.1'] }))).toBe(false);
    expect(await assertResolvesPublic('evil.example', doh({ A: ['10.0.0.5'] }))).toBe(false);
    expect(await assertResolvesPublic('evil.example', doh({ A: ['93.184.215.14'], AAAA: ['::1'] }))).toBe(false);
  });

  it('fails closed on resolver error or an empty answer', async () => {
    const failing = (async () => new Response('boom', { status: 500 })) as typeof fetch;
    expect(await assertResolvesPublic('example.com', failing)).toBe(false);
    expect(await assertResolvesPublic('example.com', doh({}))).toBe(false);
  });

  it('checks IP literals without a DNS query', async () => {
    let called = false;
    const spy = (async () => { called = true; return new Response('{}'); }) as typeof fetch;
    expect(await assertResolvesPublic('127.0.0.1', spy)).toBe(false);
    expect(await assertResolvesPublic('93.184.215.14', spy)).toBe(true);
    expect(called).toBe(false);
  });
});
