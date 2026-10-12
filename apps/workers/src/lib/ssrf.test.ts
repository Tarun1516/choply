// Offline tests for the SSRF guard stack (docs/10 §6.4). No network: the DNS
// path runs against an injected lookup table, including the canonical attack —
// a public hostname whose A record points into the private range.
import { describe, it, expect } from 'vitest';
import {
  SsrfError,
  assertUrlAllowed,
  resolveHostIps,
  denyReason,
  parseIp,
  ipv4ToUint32,
  ipv6ToUint128,
  type LookupFn,
} from './ssrf';

const expectSsrf = (fn: () => unknown) => expect(fn).toThrow(SsrfError);

describe('IP literal normalization (inet_aton bypasses)', () => {
  it('decimal / hex / octal spellings all normalize to the same u32', () => {
    const canonical = ipv4ToUint32('127.0.0.1');
    expect(ipv4ToUint32('2130706433')).toBe(canonical); // decimal u32
    expect(ipv4ToUint32('0x7f000001')).toBe(canonical); // hex
    expect(ipv4ToUint32('0177.0.0.1')).toBe(canonical); // octal first octet
    expect(ipv4ToUint32('127.1')).toBe(canonical);      // 2-part form
    expect(ipv4ToUint32('127.0.1')).toBe(canonical);    // 3-part form
    expect(ipv4ToUint32('0x7f.0x0.0x0.0x1')).toBe(canonical);
  });

  it('non-IPv4 hosts do not parse as literals', () => {
    expect(ipv4ToUint32('example.com')).toBeNull();
    expect(ipv4ToUint32('999.999.999.999')).toBeNull();
    expect(ipv4ToUint32('1.2.3.4.5')).toBeNull();
    expect(parseIp('example.com')).toBeNull();
  });

  it('IPv6 expansion handles ::, mapped v4, NAT64, zone id', () => {
    expect(ipv6ToUint128('::1')).toBe(1n);
    expect(ipv6ToUint128('::')).toBe(0n);
    expect(ipv6ToUint128('fe80::1')).not.toBe(0n);
    // ::ffff:127.0.0.1 → low 32 bits must equal 0x7f000001
    const mapped = ipv6ToUint128('::ffff:127.0.0.1');
    expect(mapped! & 0xffff_ffffn).toBe(0x7f000001n);
    // NAT64 64:ff9b::192.168.0.1 keeps the v4 in low bits
    const nat64 = ipv6ToUint128('64:ff9b::192.168.0.1');
    expect(nat64! & 0xffff_ffffn).toBe(0xc0a8_0001n);
    expect(ipv6ToUint128('fe80::1%eth0')).toBe(ipv6ToUint128('fe80::1')); // zone stripped
    expect(ipv6ToUint128('1:2:3:4:5:6:7:8:9')).toBeNull(); // too many groups
    expect(ipv6ToUint128('::::')).toBeNull();              // multiple ::
  });
});

describe('denylist ranges (§6.4.2)', () => {
  it.each([
    ['127.0.0.1', 'loopback'],
    ['10.1.2.3', 'private'],
    ['172.16.0.1', 'private'],
    ['172.31.255.255', 'private'],
    ['192.168.1.1', 'private'],
    ['169.254.169.254', 'metadata'],
    ['100.64.0.1', 'cgnat'],
    ['224.0.0.1', 'multicast'],
  ])('%s is denied', (ip) => {
    expect(denyReason({ ip, family: 4 })).not.toBeNull();
  });

  it('public addresses pass', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '104.18.32.7', '2606:4700::1111']) {
      expect(denyReason({ ip, family: ip.includes(':') ? 6 : 4 })).toBeNull();
    }
  });

  it('boundary sanity: 172.15 and 172.32 are public; 172.16/172.31 private', () => {
    expect(denyReason({ ip: '172.15.255.255', family: 4 })).toBeNull();
    expect(denyReason({ ip: '172.32.0.0', family: 4 })).toBeNull();
    expect(denyReason({ ip: '172.16.0.0', family: 4 })).not.toBeNull();
    expect(denyReason({ ip: '172.31.255.255', family: 4 })).not.toBeNull();
  });

  it('IPv4-mapped IPv6 (::ffff:10.0.0.5) is denied via its embedded v4', () => {
    expect(denyReason({ ip: '::ffff:10.0.0.5', family: 6 })).toMatch(/mapped/);
    expect(denyReason({ ip: '::ffff:169.254.169.254', family: 6 })).toMatch(/mapped/);
    expect(denyReason({ ip: '::ffff:8.8.8.8', family: 6 })).toBeNull();
  });
});

describe('assertUrlAllowed — scheme/host pre-flight', () => {
  it.each([
    'file:///etc/passwd',
    'gopher://evil.example',
    'ftp://internal.example/recipe.pdf',
    'data:text/html,<h1>hi</h1>',
    'http://user:pass@169.254.169.254/latest/meta-data',
    'http://2130706433/',                    // decimal loopback
    'http://0x7f000001/',                    // hex loopback
    'http://[::1]/',                         // v6 loopback literal
    'http://[::ffff:10.0.0.5]/',             // mapped private literal
    'http://localhost/x',
    'http://api.internal/x',
    'http://my-service.local/x',
  ])('%s is rejected', (url) => {
    expectSsrf(() => assertUrlAllowed(url));
  });

  it.each([
    'https://www.instagram.com/reel/Cxyz/',
    'http://example.com/recipe',
    'https://8.8.8.8/dns-query',
    'https://youtube.com/watch?v=abc',
  ])('%s passes pre-flight', (url) => {
    expect(() => assertUrlAllowed(url)).not.toThrow();
  });
});

// Fake DNS: hostname → records. The star case maps a public-looking name into
// the private range — the exact rebinding scenario the regex-only guard missed.
const fakeDns: Record<string, Array<{ ip: string; family: 4 | 6 }>> = {
  'public.example': [{ ip: '93.184.216.34', family: 4 }],
  'rebind.example': [{ ip: '10.0.0.5', family: 4 }],
  'mixed.example': [
    { ip: '93.184.216.34', family: 4 },
    { ip: '192.168.0.10', family: 4 },
  ],
  'meta.example': [{ ip: '169.254.169.254', family: 4 }],
  'v6only.example': [{ ip: 'fd00::5', family: 6 }],
  'empty.example': [],
};

const lookup: LookupFn = async (host) => fakeDns[host] ?? [];

describe('resolveHostIps — DNS-level fail-closed checks', () => {
  it('public A record resolves', async () => {
    const ips = await resolveHostIps('public.example', lookup);
    expect(ips.map((r) => r.ip)).toEqual(['93.184.216.34']);
  });

  it('hostname resolving to a private IP is blocked (the regex-bypass case)', async () => {
    await expect(resolveHostIps('rebind.example', lookup)).rejects.toThrow(SsrfError);
  });

  it('cloud-metadata A record is blocked', async () => {
    await expect(resolveHostIps('meta.example', lookup)).rejects.toThrow(SsrfError);
  });

  it('mixed public+private records fail closed (whole host rejected)', async () => {
    await expect(resolveHostIps('mixed.example', lookup)).rejects.toThrow(SsrfError);
  });

  it('ULA-only AAAA record is blocked', async () => {
    await expect(resolveHostIps('v6only.example', lookup)).rejects.toThrow(SsrfError);
  });

  it('zero records are blocked', async () => {
    await expect(resolveHostIps('empty.example', lookup)).rejects.toThrow(SsrfError);
  });
});
