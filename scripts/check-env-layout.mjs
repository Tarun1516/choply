#!/usr/bin/env node
// Fail fast when backend/provider secrets are placed in the Expo env file.
// Expo compiles every EXPO_PUBLIC_* value into the app bundle, and a non-public
// key in apps/mobile/.env is both unused by the app and exposed to anyone with
// the binary. This guard prints key NAMES only, never values.
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const file = resolve(process.argv[2] ?? 'apps/mobile/.env');
if (!existsSync(file)) {
  console.log(`[env] ${file} not present; nothing to check`);
  process.exit(0);
}

const offenders = [];
const duplicates = [];
const seen = new Set();
for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith('#') || !line.includes('=')) continue;
  const key = line.slice(0, line.indexOf('=')).trim();
  const value = line.slice(line.indexOf('=') + 1).trim().replace(/^['"]|['"]$/g, '');
  if (seen.has(key)) duplicates.push(key);
  seen.add(key);
  if (value && !key.startsWith('EXPO_PUBLIC_')) offenders.push(key);
}

if (duplicates.length) {
  console.error(`[env] duplicate keys in ${file}: ${[...new Set(duplicates)].join(', ')}`);
  process.exitCode = 1;
}
if (offenders.length) {
  console.error(`[env] backend/provider keys must not live in ${file}:`);
  for (const key of offenders) console.error(`  - ${key}`);
  console.error(
    'Move them to the repo-root .env for local development, or to Cloudflare ' +
      'Worker secrets in production. See docs/ENVIRONMENT.md. Values were not printed.',
  );
  process.exitCode = 1;
}
if (!process.exitCode) console.log(`[env] ${file} contains only public EXPO_PUBLIC_* values`);
