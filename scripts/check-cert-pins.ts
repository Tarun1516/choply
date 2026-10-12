// Cert-pin release gate (docs/CERT_PINS.md, docs/10 §6.1).
//
// Usage:  npx tsx scripts/check-cert-pins.ts --profile <production|staging|...>
//
// Rules:
//   • production: placeholder pins (AAAA…/BBBB…/CCCC…, empty, or missing
//     `sha256/` prefix) FAIL the build. Real SPKI hashes must be extracted
//     with scripts/extract-cert-pins.sh after TLS is live.
//   • staging/development: placeholders are ALLOWED (documented — local TLS
//     would otherwise fail closed), but a malformed non-placeholder pin is
//     still an error so typos don't ride to prod.
// Exit 0 = pass, 1 = fail (prints the offending entries).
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
  expo?: { extra?: { certPins?: Record<string, { domain?: string; pins?: string[] }> } };
};
const pins = app.expo?.extra?.certPins ?? {};

const problems: string[] = [];
let checked = 0;

for (const [name, entry] of Object.entries(pins)) {
  if (name === '_howTo' || typeof entry !== 'object' || entry === null) continue;
  checked++;
  const list = entry.pins ?? [];
  if (list.length === 0) {
    problems.push(`${name}: empty pins array`);
    continue;
  }
  for (const pin of list) {
    const placeholder = PLACEHOLDER.test(pin.replace(/^sha256\//, ''));
    const valid = VALID_PIN.test(pin);
    if (placeholder && isProd) {
      problems.push(`${name}: placeholder pin ${pin} shipped to production build — extract real SPKI pins (scripts/extract-cert-pins.sh)`);
    } else if (!placeholder && !valid) {
      problems.push(`${name}: malformed pin ${pin} (expected sha256/<43 base64 chars> =)`);
    }
  }
  if (!entry.domain) problems.push(`${name}: missing domain`);
}

if (checked === 0) {
  console.error('check-cert-pins: no certPins entries found in app.json — refusing to run (config drift)');
  process.exit(1);
}

if (problems.length) {
  console.error(`check-cert-pins [${profile}]: FAILED\n  - ${problems.join('\n  - ')}`);
  process.exit(1);
}
console.log(`check-cert-pins [${profile}]: OK — ${checked} endpoints validated${isProd ? ' (production)' : ' (placeholders allowed for this profile)'}`);
