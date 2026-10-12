#!/usr/bin/env tsx
// Zod-coverage gate (docs/10-Security-RBAC-E2E.md §8.2).
//
// "No unvalidated `c.req.json()` in API routes." Required by the handbook but
// never wired into CI. An unvalidated body is a real risk: every field reaches
// Drizzle via an `as` cast, so a malformed payload becomes a runtime 500 (or,
// worse, a silently wrong write) instead of a 400 VALIDATION_FAILED.
//
// The API deliberately routes body parsing through middleware/validate.ts, so
// a compliant route either calls `validate(...)` or deliberately opts out with
// an explicit `// zod-exempt: <reason>` marker.
//
// Exit code 1 on any unaccounted-for parse.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiSrc = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'api', 'src');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) {
      if (e === '__tests__' || e === 'node_modules') continue;
      out.push(...walk(p));
    } else if (e.endsWith('.ts')) out.push(p);
  }
  return out;
}

interface Offence {
  file: string;
  line: number;
  text: string;
}

const offences: Offence[] = [];
let totalRoutes = 0;
let validated = 0;

for (const file of walk(apiSrc)) {
  const rel = relative(apiSrc, file);
  // Only route modules are in scope for request-body parsing.
  if (!rel.startsWith('routes')) continue;
  totalRoutes += 1;
  const src = readFileSync(file, 'utf8');
  const lines = src.split('\n');

  let fileHasValidate = /validate\(/.test(src);

  lines.forEach((text, i) => {
    if (!/c\.req\.json\(\)/.test(text)) return;
    // An exemption marker on the line or the line above is explicit and reviewed.
    const prev = lines[i - 1] ?? '';
    const exempt =
      /zod-exempt/.test(text) || /zod-exempt/.test(prev) || /zod-exempt/.test(lines[i + 1] ?? '');
    if (exempt) return;
    offences.push({ file: rel, line: i + 1, text: text.trim().slice(0, 100) });
  });

  if (fileHasValidate) validated += 1;
}

console.log(`route modules scanned : ${totalRoutes}`);
console.log(`using validate()     : ${validated}`);
console.log(`raw c.req.json()     : ${offences.length} unaccounted`);

if (offences.length > 0) {
  console.error(`\nZOD-COVERAGE FAILED (${offences.length} unvalidated request bodies):`);
  for (const o of offences) {
    console.error(`  ✗ ${o.file}:${o.line}  ${o.text}`);
    console.error(`      → wrap the route in validate(...) from middleware/validate,`);
    console.error(`        or mark it: // zod-exempt: <why raw parsing is safe here>`);
  }
  process.exit(1);
}
console.log('\nZOD-COVERAGE OK — every request body is validated or explicitly exempted.');