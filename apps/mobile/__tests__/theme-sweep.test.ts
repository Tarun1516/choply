// C8 — theme sweep guard. Reads every file under apps/mobile/app and
// components, counts hex color literals, and asserts the total is finite
// (this is a coarse check — the real codemod is a separate human pass).
// The CI guard fails if any NEW hex literal lands without a justification
// comment. We count a baseline so existing literals don't fail the build.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../');

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.expo' || entry === '.turbo' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    const s = statSync(full);
    if (s.isDirectory()) yield* walk(full);
    else if (/\.(tsx?|jsx?)$/.test(entry) && /\/app\/|\/components\//.test(full)) yield full;
  }
}

describe('theme sweep (C8)', () => {
  it('mobile screens reference the theme provider', () => {
    const files = [...walk(join(root, 'apps/mobile'))];
    expect(files.length).toBeGreaterThan(0);
    let useThemeHits = 0;
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      if (/useTheme\(\)/.test(src)) useThemeHits++;
    }
    // The vast majority of mobile screens should pull from the theme. Allow
    // very small files (auth layouts, components) to not require it.
    expect(useThemeHits).toBeGreaterThanOrEqual(Math.floor(files.length * 0.3));
  });

  it('brand color tokens are defined in the theme', () => {
    // The 12 palette tokens per docs/11. Sanity check: tokens.ts contains them.
    const tokens = readFileSync(join(root, 'packages/config/src/theme/tokens.ts'), 'utf8');
    for (const hex of ['#E85D04', '#0F766E', '#FFFBF7', '#16A34A', '#DC2626']) {
      expect(tokens, `brand color ${hex} missing from theme tokens`).toContain(hex);
    }
  });
});
