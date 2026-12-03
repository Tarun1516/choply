// Cert-pin release gate (docs/CERT_PINS.md, docs/10 §6.1).
//
// Usage:  npx tsx scripts/check-cert-pins.ts --profile <production|staging|...>
//
// The app ships pinning disabled until an API host and its certificate exist.
// A disabled config is a valid local-development state. If pinning is enabled,
// production builds reject placeholder/malformed pins; staging may keep
// placeholders for local TLS.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PLACEHOLDER = /^(A{10,}|B{10,}|C{10,})=$/;
const VALID_PIN = /^sha256\/[A-Za-z0-9+/]{43}=$/;

const args = process.argv.slice(2);
const profileIdx = args.indexOf('--profile');
const profile = profileIdx >= 0 ? (args[profileIdx + 1] ?? 'production') : 'production';
const isProd = profile === 'production';

const appJsonPath = resolve(import.meta.dirname, '../apps/mobile/app.json');
const app = JSON.parse(readFileSync(appJsonPath, 'utf8')) as {
  expo?: {
    extra?: {
      certPinning?: { enabled?: boolean; hosts?: string[]; pins?: string[] };
      certPins?: Record<string, { domain?: string; pins?: string[] }>;
    };
  };
};
const extra = app.expo?.extra ?? {};
const cfg = extra.certPinning;

if (cfg && cfg.enabled !== true) {
  console.log(`check-cert-pins [${profile}]: pinning disabled in app.json — nothing to validate`);
  process.exit(0);
}

const problems: string[] = [];
let checked = 0;

if (cfg?.enabled === true) {
  const hosts = cfg.hosts ?? [];
  const pins = cfg.pins ?? [];
  if (hosts.length === 0) problems.push('certPinning: enabled but hosts is empty');
  if (pins.length === 0) problems.push('certPinning: enabled but pins is empty');
  for (const pin of pins) {
    checked++;
    const placeholder = PLACEHOLDER.test(pin.replace(/^sha256\//, ''));
    if (placeholder && isProd) {
      problems.push(`certPinning: placeholder pin ${pin} shipped to production build — extract real SPKI pins (scripts/extract-cert-pins.sh)`);
    } else if (!placeholder && !VALID_PIN.test(pin)) {
      problems.push(`certPinning: malformed pin ${pin} (expected sha256/<43 base64 chars> =)`);
    }
  }
} else {
  // Backward-compatible shape: no enabled flag, per-host pin map.
  for (const [name, entry] of Object.entries(extra.certPins ?? {})) {
    if (name === '_howTo' || typeof entry !== 'object' || entry === null) continue;
    const pins = entry.pins ?? [];
    if (pins.length === 0) {
      problems.push(`${name}: empty pins array`);
      continue;
    }
    for (const pin of pins) {
      checked++;
      const placeholder = PLACEHOLDER.test(pin.replace(/^sha256\//, ''));
      if (placeholder && isProd) {
        problems.push(`${name}: placeholder pin ${pin} shipped to production build — extract real SPKI pins (scripts/extract-cert-pins.sh)`);
      } else if (!placeholder && !VALID_PIN.test(pin)) {
        problems.push(`${name}: malformed pin ${pin} (expected sha256/<43 base64 chars> =)`);
      }
    }
    if (!entry.domain) problems.push(`${name}: missing domain`);
  }
  if (checked === 0) {
    console.error('check-cert-pins: no certPinning/certPins entries found in app.json — refusing to run (config drift)');
    process.exit(1);
  }
}

if (problems.length) {
  console.error(`check-cert-pins [${profile}]: FAILED\n  - ${problems.join('\n  - ')}`);
  process.exit(1);
}
console.log(`check-cert-pins [${profile}]: OK — ${checked} endpoint(s) validated${isProd ? ' (production)' : ' (placeholders allowed for this profile)'}`);
