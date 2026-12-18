// SSRF pre-flight guard for the Cloudflare-Workers API runtime.
//
// The Workers edge cannot use node:dns (no Resolver) and cannot pin sockets the
// way apps/workers/src/lib/ssrf.ts does with undici. What it CAN do — and must,
// fail-closed — is reject the request at the URL/host layer BEFORE fetch():
// cloud-metadata, RFC1918, CGNAT, loopback, ULA/link-local and other private
// targets are unreachable regardless of TLS. This mirrors the denylist ranges in
// apps/workers/src/lib/ssrf.ts (docs/10 §6.4.2) so both layers agree.
//
// Defense in depth: Workers egress isolation backs this up; DNS-rebinding and
// redirect re-validation for the long-pipeline fetchers live in the workers
// package (guardedFetch). Here we only need host-level fail-closed filtering.

const BIG = 0xffff_ffffn;

/** Parse an IPv4 literal in any inet_aton-accepted spelling (incl. decimal /
 *  hex 0x.., octal 0..) to its u32 value, else null. */
function ipv4Loose(host: string): bigint | null {
  const parts = host.split('.');
  if (parts.length < 1 || parts.length > 4) return null;
  const nums: bigint[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (p === '') return null;
    let v: bigint;
    if (/^0[xX][0-9a-fA-F]{1,8}$/.test(p)) v = BigInt(p);
    else if (/^0[0-7]+$/.test(p)) v = BigInt(parseInt(p, 8));
    else if (/^\d{1,10}$/.test(p)) v = BigInt(p);
    else return null;
    const isLast = i === parts.length - 1;
    const max = isLast ? 256n ** BigInt(5 - parts.length) : 256n;
    if (v >= max || v < 0n) return null;
    nums.push(v);
  }
  let value = 0n;
  for (let i = 0; i < nums.length; i++) {
    const isLast = i === nums.length - 1;
    value = (value << (isLast ? BigInt(8 * (5 - nums.length)) : 8n)) | nums[i]!;
  }
  return value & BIG;
}

function cidr(base: string, bits: number): { lo: bigint; hi: bigint } {
  const v = ipv4Loose(base)!;
  const mask = bits === 0 ? 0n : (BIG << (32n - BigInt(bits))) & BIG;
  const lo = v & mask;
  return { lo, hi: lo | (~mask & BIG) };
}

const V4_DENY: Array<{ lo: bigint; hi: bigint }> = [
  cidr('0.0.0.0', 8),       // this / unspecified
  cidr('10.0.0.0', 8),      // private
  cidr('100.64.0.0', 10),   // CGNAT
  cidr('127.0.0.0', 8),     // loopback
  cidr('169.254.0.0', 16),  // link-local + 169.254.169.254 cloud metadata
  cidr('172.16.0.0', 12),   // private
  cidr('192.168.0.0', 16),  // private
  cidr('192.0.0.0', 24),    // IETF protocol assignments
  cidr('224.0.0.0', 4),     // multicast
  cidr('240.0.0.0', 4),     // reserved (class E)
];

function deniedV4(host: string): boolean {
  const v = ipv4Loose(host);
  if (v === null) return false;
  return V4_DENY.some((r) => v >= r.lo && v <= r.hi);
}

function ipv6ToU128(addr: string): bigint | null {
  let s = addr.toLowerCase();
  const pct = s.indexOf('%');
  if (pct !== -1) s = s.slice(0, pct);
  const parts = s.split('::');
  if (parts.length > 2) return null;
  const parseSeg = (str: string): { groups: string[]; v4: bigint | null } | null => {
    if (str === '') return { groups: [], v4: null };
    let rest = str;
    let v4: bigint | null = null;
    if (rest.includes('.')) {
      const idx = rest.lastIndexOf(':');
      const quad = idx === -1 ? rest : rest.slice(idx + 1);
      const octets = quad.split('.');
      if (octets.length !== 4) return null;
      let val = 0n;
      for (const o of octets) {
        if (!/^\d{1,3}$/.test(o) || Number(o) > 255) return null;
        val = (val << 8n) | BigInt(o);
      }
      v4 = val;
      rest = idx === -1 ? '' : rest.slice(0, idx);
    }
    const groups = rest === '' ? [] : rest.split(':');
    for (const g of groups) if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    return { groups, v4 };
  };
  const head = parseSeg(parts[0] ?? '');
  if (!head) return null;
  const tail = parts.length === 2 ? parseSeg(parts[1] ?? '') : null;
  if (parts.length === 2 && !tail) return null;
  if (parts.length === 2 && head.v4 !== null) return null;
  const v4 = parts.length === 2 ? (tail?.v4 ?? null) : head.v4;
  const hg = head.groups.map((g) => BigInt(parseInt(g, 16)));
  const tg = (tail?.groups ?? []).map((g) => BigInt(parseInt(g, 16)));
  const explicit = hg.length + tg.length + (v4 !== null ? 2 : 0);
  if (explicit > 8) return null;
  let groups: bigint[];
  if (parts.length === 2) {
    const fill = 8 - explicit;
    if (fill < 1) return null;
    groups = [...hg, ...new Array<bigint>(fill).fill(0n), ...tg];
  } else {
    if (explicit !== 8) return null;
    groups = [...hg];
  }
  if (v4 !== null) groups.push(v4 >> 16n, v4 & 0xffffn);
  while (groups.length < 8) groups.push(0n);
  let value = 0n;
  for (const g of groups) value = (value << 16n) | g;
  return value;
}

function deniedV6(host: string): boolean {
  const v = ipv6ToU128(host);
  if (v === null) return false;
  const lo32 = v & 0xffff_ffffn;
  const top96 = v >> 32n;
  // IPv4-mapped (::ffff:a.b.c.d) / -compatible (::a.b.c.d): apply v4 denylist.
  if (top96 === 0xffffn || top96 === 0n) {
    const v4host = [lo32 >> 24n, (lo32 >> 16n) & 0xffn, (lo32 >> 8n) & 0xffn, lo32 & 0xffn].join('.');
    if (deniedV4(v4host)) return true;
  }
  if ((v >> 96n) === 0x0064_ff9bn) { // NAT64 64:ff9b::/96
    const v4host = [lo32 >> 24n, (lo32 >> 16n) & 0xffn, (lo32 >> 8n) & 0xffn, lo32 & 0xffn].join('.');
    if (deniedV4(v4host)) return true;
  }
  if (v === 0n) return true;          // ::
  if (v === 1n) return true;          // ::1 loopback
  const top16 = v >> 112n;
  if (top16 >= 0xfc00n && top16 <= 0xfdffn) return true; // fc00::/7 ULA
  if (top16 >= 0xfe80n && top16 <= 0xfebfn) return true; // fe80::/10 link-local
  if (top16 >= 0xff00n && top16 <= 0xffffn) return true; // multicast
  return false;
}

const INTERNAL_SUFFIXES = ['.local', '.internal', '.localhost', '.home.arpa', '.intranet'];

/**
 * Parse an untrusted URL and reject anything that must never be fetched:
 * non-http(s) schemes, embedded credentials, internal hostnames, and private /
 * link-local / loopback IP literals (v4 incl. decimal/hex/octal spellings, v6,
 * and IPv4-mapped-in-IPv6). Returns the validated URL, or null if denied.
 */
export function assertPublicHttpUrl(rawUrl: string): URL | null {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return null;

  const lower = host;
  if (lower === 'localhost') return null;
  if (INTERNAL_SUFFIXES.some((suf) => lower.endsWith(suf))) return null;

  const isV6 = host.includes(':');
  if (isV6) {
    if (deniedV6(host)) return null;
  } else if (/^[0-9.]+$/.test(host) || /^0[xX]/.test(host)) {
    if (deniedV4(host)) return null;
  }
  return u;
}

/** True when a resolved address (v4 or v6 literal) is in a denied range. */
export function isDeniedAddress(address: string): boolean {
  const host = address.replace(/^\[|\]$/g, '').toLowerCase();
  if (host.includes(':')) return deniedV6(host);
  return deniedV4(host);
}

/**
 * Resolve a hostname over DNS-over-HTTPS (Workers has fetch but no node:dns)
 * and reject it if ANY answer is private/metadata. A public hostname whose A
 * record points at 169.254.169.254 or 127.0.0.1 would otherwise pass the
 * literal-only check above and be fetched normally.
 *
 * Injected `dohFetch` keeps it testable and lets callers reuse one resolver.
 * Fail-closed: a resolver error, empty answer, or non-JSON body denies.
 * Note: a rebinding attacker can still answer differently on the second
 * lookup; Workers egress isolation remains the backstop for that.
 */
export async function assertResolvesPublic(
  hostname: string,
  dohFetch: typeof fetch = fetch,
): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  // IP literals were already checked by assertPublicHttpUrl.
  if (host.includes(':') || /^[0-9.]+$/.test(host) || /^0[xX]/.test(host)) return !isDeniedAddress(host);

  const query = async (type: 'A' | 'AAAA'): Promise<string[]> => {
    const res = await dohFetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {
      headers: { accept: 'application/dns-json' },
    });
    if (!res.ok) throw new Error(`doh ${res.status}`);
    const body = (await res.json()) as { Answer?: Array<{ type: number; data: string }> };
    // type 1 = A, type 28 = AAAA (the Answer may also carry CNAMEs).
    return (body.Answer ?? []).filter((a) => a.type === (type === 'A' ? 1 : 28)).map((a) => a.data);
  };

  let answers: string[];
  try {
    answers = [...(await query('A')), ...(await query('AAAA'))];
  } catch {
    return false;
  }
  if (answers.length === 0) return false;
  return answers.every((a) => !isDeniedAddress(a));
}
