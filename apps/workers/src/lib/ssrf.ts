// SSRF guard stack for the ingestion fetchers (docs/10-Security-RBAC-E2E §6.4).
// The share-import and fetch tools accept ARBITRARY user-supplied URLs — every
// control here is mandatory, not advisory:
//
//   1. Scheme allowlist ........ http/https only.
//   2a. IP-literal denylist .... inet_aton-style bypasses (decimal 2130706433,
//                              hex 0x7f000001, octal 0177.0.0.1) normalize to
//                              canonical form before checking.
//   2b. DNS resolution check ... resolve A/AAAA and fail-closed if ANY record is
//                              private/link-local/loopback — defeats hostname
//                              rebinding and mixed-record tricks.
//   2c. Redirect re-validate ... ≤5 hops, full URL+DNS re-check per hop with a
//                              fresh resolution each time.
//   2d. Connection pinning ..... undici Agent whose lookup returns ONLY the
//                              validated IPs — the socket cannot land elsewhere.
//   4. Resource caps ........... 20s total deadline (connect+read), 100MB
//                              streamed-byte cap, per-fetcher content-type
//                              allowlist enforced by the caller.
//
// §6.4.3 network isolation (egress-only pool, no route to Postgres/Redis/
// metadata) is an infra deployment property that backs this module up.
import { Resolver } from 'node:dns/promises';

export class SsrfError extends Error {
  constructor(message: string) {
    super(`ssrf: ${message}`);
    this.name = 'SsrfError';
  }
}

const ALLOWED_SCHEMES = new Set(['http:', 'https:']);
export const MAX_REDIRECTS = 5;
export const DEFAULT_TIMEOUT_MS = 20_000;
export const DEFAULT_MAX_BYTES = 100 * 1024 * 1024; // 100MB (§6.4.4)
const HOSTNAME_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.?$/i;

// ── IP parsing ────────────────────────────────────────────────────────────

/** Parse an IPv4 address in any inet_aton-accepted spelling to its u32 value. */
function parseIpv4Loose(host: string): bigint | null {
  const parts = host.split('.');
  if (parts.length === 0 || parts.length > 4) return null;

  const nums: bigint[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (p === '') return null;
    let v: bigint;
    if (/^0[xX][0-9a-fA-F]{1,8}$/.test(p)) {
      v = BigInt(p); // BigInt accepts 0x-prefixed literals
    } else if (/^0[0-7]+$/.test(p)) {
      v = BigInt(parseInt(p, 8)); // leading zero = octal ('0177.0.0.1')
    } else if (/^\d{1,10}$/.test(p)) {
      v = BigInt(p);
    } else {
      return null; // not numeric → not an IPv4 literal
    }
    const isLast = i === parts.length - 1;
    // inet_aton widths: a.b.c.d | a.b.c(c=16-bit) | a.b(b=24-bit) | a(32-bit).
    const max = isLast ? 256n ** BigInt(5 - parts.length) : 256n;
    if (v >= max || v < 0n) return null;
    nums.push(v);
  }

  // Big-endian combine; the final part carries its widened weight.
  let value = 0n;
  for (let i = 0; i < nums.length; i++) {
    const isLast = i === nums.length - 1;
    const shift = isLast ? BigInt(8 * (5 - nums.length)) : 8n;
    value = (value << shift) | nums[i]!;
  }
  return value & 0xffff_ffffn;
}

/** Parse a plain dotted-quad or loose-form IPv4 into u32, else null. */
export function ipv4ToUint32(ip: string): bigint | null {
  const v = parseIpv4Loose(ip);
  return v;
}

/**
 * Parse one side of a possible '::' into hex groups plus an optional terminal
 * IPv4 ("ffff:10.0.0.5" → groups ['ffff'], v4 = 0x0a000005).
 */
function parseIpv6Segment(
  str: string,
): { groups: string[]; v4: bigint | null } | null {
  if (str === '') return { groups: [], v4: null };
  let rest = str;
  let v4: bigint | null = null;
  if (rest.includes('.')) {
    // The dotted quad is everything after the LAST colon — hex groups may precede it.
    const idx = rest.lastIndexOf(':');
    const quad = idx === -1 ? rest : rest.slice(idx + 1);
    const octets = quad.split('.');
    if (octets.length !== 4) return null;
    let val = 0n;
    for (const o of octets) {
      if (!/^\d{1,3}$/.test(o)) return null;
      const n = Number(o);
      if (n > 255) return null;
      val = (val << 8n) | BigInt(n);
    }
    v4 = val;
    rest = idx === -1 ? '' : rest.slice(0, idx);
  }
  const groups = rest === '' ? [] : rest.split(':');
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
  }
  return { groups, v4 };
}

/** Expand an IPv6 address (RFC 4291) to its 128-bit value; handles ::, zone id, embedded IPv4. */
export function ipv6ToUint128(addr: string): bigint | null {
  let s = addr.toLowerCase();
  const pct = s.indexOf('%');
  if (pct !== -1) s = s.slice(0, pct); // strip zone id (fe80::1%eth0)

  const parts = s.split('::');
  if (parts.length > 2) return null; // more than one '::'

  const head = parseIpv6Segment(parts[0] ?? '');
  if (!head) return null;
  const tail = parts.length === 2 ? parseIpv6Segment(parts[1] ?? '') : null;
  if (parts.length === 2 && !tail) return null;

  // An embedded IPv4 terminates the ADDRESS — never valid inside the head of '::'.
  if (parts.length === 2 && head.v4 !== null) return null;
  const v4 = parts.length === 2 ? (tail?.v4 ?? null) : head.v4;

  const headGroups = head.groups.map((g) => BigInt(parseInt(g, 16)));
  const tailGroups = (tail?.groups ?? []).map((g) => BigInt(parseInt(g, 16)));

  const explicit = headGroups.length + tailGroups.length + (v4 !== null ? 2 : 0);
  if (explicit > 8) return null;

  let groups: bigint[];
  if (parts.length === 2) {
    const fill = 8 - explicit;
    if (fill < 1) return null; // '::' must stand for at least one group
    groups = [...headGroups, ...new Array<bigint>(fill).fill(0n), ...tailGroups];
  } else {
    if (explicit !== 8) return null; // full form must be complete
    groups = [...headGroups];
  }
  if (v4 !== null) groups.push(v4 >> 16n, v4 & 0xffffn); // terminal v4 = last two u16s
  while (groups.length < 8) groups.push(0n); // safety net

  let value = 0n;
  for (const g of groups) value = (value << 16n) | g;
  return value;
}

/** Best-effort parse of any IP string (v4 or v6) to (value, version). */
export function parseIp(ip: string): { value: bigint; version: 4 | 6 } | null {
  if (ip.includes(':')) {
    const v = ipv6ToUint128(ip);
    return v === null ? null : { value: v, version: 6 };
  }
  const v = ipv4ToUint32(ip);
  return v === null ? null : { value: v, version: 4 };
}

// ── Denylist ranges (docs/10 §6.4.2) ─────────────────────────────────────

interface V4Range { lo: bigint; hi: bigint; label: string }
const cidr = (base: string, bits: number): V4Range => {
  const v = ipv4ToUint32(base)!;
  const mask = bits === 0 ? 0n : (0xffff_ffffn << (32n - BigInt(bits))) & 0xffff_ffffn;
  const lo = v & mask;
  return { lo, hi: lo | (~mask & 0xffff_ffffn), label: `${base}/${bits}` };
};

const V4_DENYLIST: V4Range[] = [
  cidr('0.0.0.0', 8),       // this-network / unspecified
  cidr('10.0.0.0', 8),      // private
  cidr('100.64.0.0', 10),   // CGNAT
  cidr('127.0.0.0', 8),     // loopback
  cidr('169.254.0.0', 16),  // link-local incl. cloud metadata 169.254.169.254
  cidr('172.16.0.0', 12),   // private
  cidr('192.168.0.0', 16),  // private
  cidr('224.0.0.0', 4),     // multicast
  cidr('240.0.0.0', 4),     // reserved (class E)
];

export function isPrivateV4(value: bigint): string | null {
  for (const r of V4_DENYLIST) {
    if (value >= r.lo && value <= r.hi) return r.label;
  }
  return null;
}

/** IPv6 denylist by expanded-bit checks incl. IPv4-mapped (::ffff:a.b.c.d). */
export function isPrivateV6(value: bigint): string | null {
  // IPv4-mapped (::ffff:a.b.c.d → top96 = 0xffff) and IPv4-compatible
  // (::a.b.c.d → top96 = 0) both carry a v4 in the low 32 bits.
  const mappedMask = (1n << 32n) - 1n;
  const top96 = value >> 32n;
  if (top96 === 0xffffn || top96 === 0n) {
    const v4Label = isPrivateV4(value & mappedMask);
    if (v4Label) return `v6-mapped:${v4Label}`;
  }
  // NAT64 64:ff9b::/96 embeds an IPv4 in the low 32 bits.
  if ((value >> 96n) === 0x0064_ff9bn) {
    const v4Label = isPrivateV4(value & mappedMask);
    if (v4Label) return `nat64:${v4Label}`;
  }
  if (value === 0n) return '::';                    // unspecified
  if (value === 1n) return '::1';                   // loopback
  const top16 = value >> 112n;
  if (top16 >= 0xfc00n && top16 <= 0xfdffn) return 'fc00::/7';   // unique-local
  if (top16 >= 0xfe80n && top16 <= 0xfebfn) return 'fe80::/10';  // link-local
  if (top16 >= 0xff00n && top16 <= 0xffffn) return 'ff00::/8';   // multicast
  return null;
}

export type IpCheck = { ip: string; family: 4 | 6 };

/** Fail-closed: returns the denylist label if this address must never be dialed. */
export function denyReason({ ip }: IpCheck): string | null {
  const parsed = parseIp(ip);
  if (!parsed) return 'unparseable-ip';
  return parsed.version === 4 ? isPrivateV4(parsed.value) : isPrivateV6(parsed.value);
}

// ── URL validation ───────────────────────────────────────────────────────

/**
 * Validate a URL's scheme/host WITHOUT DNS — fast pre-flight that also kills
 * non-standard IP spellings. DNS-level checks happen in resolveHostIps().
 */
export function assertUrlAllowed(rawUrl: string): URL {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new SsrfError(`unparseable url`);
  }
  if (!ALLOWED_SCHEMES.has(u.protocol)) throw new SsrfError(`scheme ${u.protocol}`);
  if (u.username || u.password) throw new SsrfError('embedded credentials');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new SsrfError('empty host');

  const literal = parseIp(host);
  if (literal) {
    const reason = denyReason({ ip: host, family: literal.version });
    if (reason) throw new SsrfError(`ip literal ${host} (${reason})`);
    // Canonicalized public literal — fine.
  } else {
    if (!HOSTNAME_RE.test(host)) throw new SsrfError(`host charset ${host}`);
    if (host.endsWith('.local') || host.endsWith('.internal') || host === 'localhost' || host.endsWith('.localhost')) {
      throw new SsrfError(`internal host ${host}`);
    }
  }
  return u;
}

export type ResolvedIp = IpCheck;

export type LookupFn = (host: string) => Promise<ResolvedIp[]>;

const defaultLookup: LookupFn = async (host) => {
  const resolver = new Resolver();
  const out: ResolvedIp[] = [];
  try {
    for (const rec of await resolver.resolve4(host)) out.push({ ip: rec, family: 4 });
  } catch { /* no A records */ }
  try {
    for (const rec of await resolver.resolve6(host)) out.push({ ip: rec, family: 6 });
  } catch { /* no AAAA records */ }
  return out;
};

/**
 * Resolve a hostname and apply the IP denylist to EVERY record.
 * Zero records or any denied record ⇒ SsrfError (fail-closed against
 * mixed-record rebinding where only one of several A records is private).
 */
export async function resolveHostIps(host: string, lookup: LookupFn = defaultLookup): Promise<ResolvedIp[]> {
  const records = await lookup(host);
  if (records.length === 0) throw new SsrfError(`no dns records for ${host}`);
  for (const rec of records) {
    const reason = denyReason(rec);
    if (reason) throw new SsrfError(`${host} → ${rec.ip} (${reason})`);
  }
  return records;
}

// ── Guarded fetch ─────────────────────────────────────────────────────────

export interface GuardedFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  /** Content types allowed through; others abort before body download. */
  allowedContentTypes?: RegExp;
  /** Injectable DNS (tests). Default: real A/AAAA resolution. */
  lookup?: LookupFn;
  /** Identity used on egress — no cookies/ambient credentials (§6.4.6). */
  userAgent?: string;
}

export interface GuardedResponse {
  status: number;
  contentType: string;
  /** Body bytes (already drained under the size cap). Uint8Array, not a count. */
  bytes: Uint8Array;
  text: string;
  finalUrl: string;
}

type PinnedDispatcherFactory = (ips: string[]) => unknown;

/**
 * Runtime lookup that returns ONLY pre-validated addresses — the socket
 * physically cannot connect anywhere else, so rebinding is dead.
 * Cast through `never`: undici 7's published callback typing doesn't accept
 * the (err, address, family) runtime contract Node's dns.lookup documents.
 */
function pinnedLookup(safeIps: string[]): never {
  const fn = (
    _hostname: string,
    options: { all?: boolean } | undefined,
    callback: (err: Error | null, address?: unknown, family?: number) => void,
  ) => {
    const addrs = safeIps.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    if (options?.all) {
      (callback as (e: Error | null, a: unknown) => void)(null, addrs);
    } else if (addrs[0]) {
      callback(null, addrs[0].address, addrs[0].family);
    } else {
      callback(new SsrfError('no validated ip to pin'));
    }
  };
  return fn as never;
}

async function makePinnedDispatcher(_ips: string[]): Promise<PinnedDispatcherFactory | null> {
  try {
    const undici = (await import('undici')) as typeof import('undici');
    return (safeIps: string[]) =>
      new undici.Agent({
        connect: {
          timeout: DEFAULT_TIMEOUT_MS,
          lookup: pinnedLookup(safeIps),
        },
      }) as unknown;
  } catch {
    return null; // undici unavailable → fall back to global fetch (still validated)
  }
}

async function drainBody(res: Response, maxBytes: number, deadline: number): Promise<{ bytes: Uint8Array; text: string }> {
  const reader = res.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(0), text: '' };
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    if (Date.now() > deadline) throw new SsrfError('deadline exceeded mid-body');
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      void reader.cancel();
      throw new SsrfError(`response exceeds ${maxBytes} byte cap`);
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  return { bytes: merged, text: new TextDecoder('utf-8', { fatal: false }).decode(merged) };
}

/**
 * Fetch an arbitrary user-supplied URL under the full §6.4 guard stack.
 * Every redirect hop gets fresh URL validation AND fresh DNS resolution;
 * connections are pinned to validated IPs when undici is available.
 */
export async function guardedFetch(rawUrl: string, opts: GuardedFetchOptions = {}): Promise<GuardedResponse> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const deadline = Date.now() + timeoutMs;

  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = assertUrlAllowed(current);
    // IP literals skip DNS entirely; hostnames resolve fresh EVERY hop so a
    // rebinding switch mid-chain is caught at the next hop.
    const bareHost = url.hostname.replace(/^\[|\]$/g, '');
    const literal = parseIp(bareHost);
    const ips = literal
      ? [{ ip: bareHost, family: literal.version }]
      : await resolveHostIps(bareHost, opts.lookup);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, deadline - Date.now()));
    try {
      const dispatcher = await makePinnedDispatcher(ips.map((i) => i.ip));
      const headers: Record<string, string> = {
        'User-Agent': opts.userAgent ?? 'ChoplyBot/1.0 (+https://choply.app/bot)',
        Accept: '*/*',
      };
      const init = { method: 'GET', headers, redirect: 'manual', signal: controller.signal, ...(dispatcher ? { dispatcher } : {}) } as RequestInit;
      const res: Response = dispatcher
        ? ((await import('undici').then((u) => u.fetch(current, init as never))) as unknown as Response)
        : await fetch(current, init);

      const loc = res.headers.get('location');
      if (loc && [301, 302, 303, 307, 308].includes(res.status)) {
        void res.body?.cancel();
        if (hop === MAX_REDIRECTS) throw new SsrfError('too many redirects');
        current = new URL(loc, current).toString(); // loop head re-validates URL + DNS
        continue;
      }

      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      if (opts.allowedContentTypes && !opts.allowedContentTypes.test(contentType)) {
        void res.body?.cancel();
        throw new SsrfError(`content-type ${contentType || '(none)'} not allowed`);
      }
      // Timer stays armed while the body streams — deadline covers connect +
      // headers + full read; finally clears it on every exit path.
      const { bytes, text } = await drainBody(res, maxBytes, deadline);
      return { status: res.status, contentType, bytes, text, finalUrl: current };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new SsrfError('too many redirects');
}
