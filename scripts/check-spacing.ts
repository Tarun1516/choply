#!/usr/bin/env tsx
// 4-pt spacing grid gate (docs/11-Design-System.md §4.1, design_changes.md §15).
//
// "All margins, paddings, and gaps are multiples of 4 pt. No odd values."
// The audit found roughly half the literal values off-grid; they were snapped
// by hand, and this gate keeps them from drifting back.
//
// Policy:
//   1. Every numeric literal assigned to padding*/margin*/gap/top/right/
//      bottom/left in apps/mobile (app + components) must be a multiple of 4.
//   2. Negative values pass if their magnitude is on-grid (FAB offsets).
//   3. Percentages, 'auto' and token expressions (spacing[3]) are not
//      literals and are ignored.
//
// Exit code 1 on any violation.

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'mobile');
const SCAN_DIRS = ['app', 'components'].map((d) => join(mobileRoot, d));

// padding*, margin*, gap, and the four positional offsets the audit's badge
// finding pulled into scope.
const PROP = /(padding(?:Top|Bottom|Left|Right|Horizontal|Vertical)?|margin(?:Top|Bottom|Left|Right|Horizontal|Vertical)?|gap|top|right|bottom|left|start|end):\s*(-?\d+(?:\.\d+)?)(?![\w.%])/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.tsx') || e.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

const violations: string[] = [];
for (const dir of SCAN_DIRS) {
  for (const file of walk(dir)) {
    const src = readFileSync(file, 'utf8');
    const rel = file.slice(mobileRoot.length + 1);
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i++) {
      // Strip line comments so prose like "padding: 2 px idea" cannot trip it.
      const line = lines[i]!.replace(/\/\/.*$/, '');
      for (const m of line.matchAll(PROP)) {
        const value = Number(m[2]);
        if (!Number.isInteger(value * 4) || Math.abs(value) % 4 !== 0) {
          violations.push(`${rel}:${i + 1}: ${m[1]}: ${m[2]} — not a multiple of 4 (§4.1)`);
        }
      }
    }
  }
}

if (violations.length > 0) {
  console.error(`spacing grid violations (${violations.length}):`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('spacing grid: OK — every padding/margin/gap/offset literal is a multiple of 4');
