#!/usr/bin/env node
// Compact translation generator. Reads EXTRA_DEFS from ingredients.ts,
// emits a translated-extras.json with per-locale names. Keys not in the
// curated set fall back to the English name (en) for every locale — safe,
// the user can override per-locale via PATCH /me/settings.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', 'ingredients.ts'), 'utf8');
const start = src.indexOf('const EXTRA_DEFS');
const end = src.indexOf('\n];', start);
const defs = [];
for (const m of src.slice(start, end).matchAll(/canonicalKey:\s*'([^']+)'/g)) defs.push(m[1]);
console.error(`[gen] ${defs.length} EXTRA_DEFS keys`);

// Translations table is loaded from a sibling JSON file. Missing keys
// fall back to the English name for every locale (safe — user overrides).
import { readFileSync as _r } from 'node:fs';
const tablePath = join(here, 'translations-table.json');
let TABLE = {};
try {
  TABLE = JSON.parse(_r(tablePath, 'utf8'));
  console.error(`[gen] loaded ${Object.keys(TABLE).length} entries from translations-table.json`);
} catch {
  console.error('[gen] translations-table.json missing or invalid; all names will fall back to English');
}

const out = {};
// Locale count derives from EXTRA_LOCALE_ORDER so the emitted arrays always
// match the loader's index mapping (was hardcoded 15 — broke silently when
// locales were added).
const orderMatch = src.match(/EXTRA_LOCALE_ORDER\s*=\s*\[([^\]]+)\]/);
const NL = orderMatch ? orderMatch[1].split(',').filter(s => s.trim()).length : 35;
for (const key of defs) {
  const row = TABLE[key] ?? Array(NL).fill(null);
  // Normalize short/long rows (old 15-cell rows get English-fallback tail).
  while (row.length < NL) row.push(null);
  out[key] = row.slice(0, NL);
}
writeFileSync(join(here, '..', 'translated-extras.json'), JSON.stringify(out, null, 2));
console.error(`[gen] wrote translated-extras.json with ${Object.keys(out).length} keys`);