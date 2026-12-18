// Font and language coverage guard (item 3 of the app brief: whichever
// language the cook picks, its font and its words must reach every string).
//
// The app renders copy through AppText / Input because those two apply the
// locale font (Noto Sans Tamil for Tamizh) and run the literal table. A screen
// that imports react-native's Text instead renders Inter with English copy
// even in a Tamizh session, and nothing else would catch it.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const mobileRoot = resolve(__dirname, '..');
const SCAN_DIRS = ['app', 'components', 'lib'].
  map((d) => join(mobileRoot, d));

/** Files allowed to touch the raw primitive. */
const ALLOWED = new Set([
  'components/AppText.tsx',
  // Animated counters render digits only; no locale font is involved.
  'lib/motion/AnimatedNumber.tsx',
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

const files = SCAN_DIRS.flatMap((d) => walk(d));

describe('every string is rendered through the locale-aware primitive', () => {
  it('scans a real set of screens', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('imports react-native Text only where it is wrapped', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const rel = relative(mobileRoot, file).replace(/\\/g, '/');
      if (ALLOWED.has(rel)) continue;
      const src = readFileSync(file, 'utf8');
      const importsText = /import\s*(?:type\s*)?\{[^}]*\bText\b[^}]*\}\s*from\s*'react-native'/.test(src);
      if (importsText) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it('applies the Tamizh face wherever text is drawn', () => {
    const appText = readFileSync(join(mobileRoot, 'components/AppText.tsx'), 'utf8');
    const input = readFileSync(join(mobileRoot, 'components/Input.tsx'), 'utf8');
    for (const src of [appText, input]) {
      expect(src).toContain("locale === 'ta'");
      expect(src).toContain('fontFamily.tamil');
    }
  });
});
