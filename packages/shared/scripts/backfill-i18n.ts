// Backfill script: walks every non-English locale JSON, finds keys that exist
// in en.json but not in the locale, and writes the English string as the
// fallback. This is the standard pattern for shipping a project with
// English source-of-truth and per-locale translators filling in over time.
//
// Run: pnpm --filter @choply/shared tsx scripts/backfill-i18n.ts
// Idempotent: re-running on already-backfilled files is a no-op.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const i18nDir = join(here, '..', 'src', 'i18n');
const en = JSON.parse(readFileSync(join(i18nDir, 'en.json'), 'utf8')) as Record<string, unknown>;

function flatten(obj: Record<string, unknown>, prefix = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) out.push(...flatten(v as Record<string, unknown>, p));
    else out.push(p);
  }
  return out;
}

function setAt(obj: Record<string, unknown>, path: string, value: string): void {
  const parts = path.split('.');
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i]!;
    const next = cur[p];
    if (!next || typeof next !== 'object' || Array.isArray(next)) cur[p] = {};
    cur = cur[p] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]!] = value;
}

const enKeys = new Set(flatten(en));
const localeFiles = readdirSync(i18nDir).filter((f) => f.endsWith('.json') && f !== 'en.json');

let total = 0;
for (const f of localeFiles) {
  const path = join(i18nDir, f);
  const data = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  const have = new Set(flatten(data));
  const missing = [...enKeys].filter((k) => !have.has(k));
  for (const k of missing) {
    const parts = k.split('.');
    let v: unknown = en;
    for (const p of parts) v = (v as Record<string, unknown> | undefined)?.[p];
    if (typeof v === 'string') setAt(data, k, v);
  }
  if (missing.length) {
    writeFileSync(path, JSON.stringify(data, null, 2) + '\n', 'utf8');
    total += missing.length;
    console.log(`${f}  +${missing.length} keys`);
  } else {
    console.log(`${f}  (already complete)`);
  }
}
console.log(`\nTotal backfilled: ${total} keys across ${localeFiles.length} locales.`);
