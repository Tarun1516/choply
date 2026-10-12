import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * P0-4 regression guard.
 *
 * React Native has no `document` global. Optional chaining does NOT protect an
 * undeclared identifier — `document?.hidden` throws `ReferenceError` at runtime
 * on Hermes/JSC, exactly like bare `document.hidden`. TypeScript could not
 * catch it because `expo/tsconfig.base.json` includes `"lib": ["DOM", ...]`, so
 * `document` typechecks while being undefined at runtime.
 *
 * This shipped as a live crash in the flagship Cooking Partner screen: the 30 s
 * auto path-check interval threw on every tick, and the 1 FPS frame publish loop
 * threw OUTSIDE its try block, killing vision entirely.
 *
 * The only correct patterns are `typeof document !== 'undefined'` or the React
 * Native `AppState` API. This test enforces that repo-wide.
 */

const ROOT = join(process.cwd(), 'app');
const LIB = join(process.cwd(), 'lib');
const COMPONENTS = join(process.cwd(), 'components');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.tsx?$/.test(e)) out.push(p);
  }
  return out;
}

const files = [...sourceFiles(ROOT), ...sourceFiles(LIB), ...sourceFiles(COMPONENTS)];

/** `typeof document` is the only legitimate direct mention. */
const UNGUARDED = /(?:^|[^.\w$])document\s*(?:\?\.|\.)/;

describe('no unguarded DOM globals in React Native source (P0-4)', () => {
  it('scans a non-trivial number of files', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('no unguarded `document.*` / `document?.` access outside a typeof guard', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      const lines = src.split('\n');
      // A `typeof document !== 'undefined'` guard protects the enclosing block,
      // so track whether one is open rather than inspecting line-by-line.
      let guarded = false;
      let guardDepth = 0;
      let depth = 0;

      lines.forEach((line, i) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('*') || trimmed.startsWith('//') || trimmed.startsWith('/*')) return;

        const opens = (line.match(/\{/g) ?? []).length;
        const closes = (line.match(/\}/g) ?? []).length;

        if (/typeof\s+document\s*!==?\s*'undefined'/.test(line)) {
          guarded = true;
          guardDepth = depth + opens;
        } else if (!guarded && UNGUARDED.test(line)) {
          offenders.push(`${f.replace(process.cwd() + '/', '')}:${i + 1}  ${trimmed}`);
        }

        depth += opens - closes;
        if (guarded && depth < guardDepth) {
          guarded = false;
          guardDepth = 0;
        }
      });
    }
    expect(
      offenders,
      `Unguarded DOM access will throw ReferenceError on native:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it('the partner session screen uses AppState, not the DOM, for backgrounding', () => {
    const src = readFileSync(join(ROOT, 'partner', 'session', '[id].tsx'), 'utf8')
      .split('\n')
      .filter((l) => {
        const t = l.trim();
        return !t.startsWith('*') && !t.startsWith('//') && !t.startsWith('/*');
      })
      .join('\n');
    expect(src).not.toMatch(UNGUARDED);
    expect(src).toContain("from 'react-native'");
    expect(src).toMatch(/AppState/);
  });
});