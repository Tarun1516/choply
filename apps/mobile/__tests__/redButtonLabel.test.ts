// Every control filled with the action/ember plate carries a white label.
//
// The rule is one sentence: on a red button the text is white. It is easy to
// break one screen at a time (a hand-rolled Pressable with `theme.error` and an
// ink label, or an AI-tinted button whose label stayed `onPrimary`), and a
// contrast test of tokens cannot see a screen's inline style. So this scans the
// source: any JSX line that paints `backgroundColor: theme.primary|error` must
// carry a light label, either `theme.onPrimary` / `theme.onFilled` or literal
// white on the same or a nearby line.
//
// `ink` plates are exempt on purpose: in the light theme ink is near-black with
// paper labels, and in the dark theme ink IS the light step with dark labels.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const mobileRoot = resolve(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

const files = ['app', 'components'].flatMap((d) => walk(join(mobileRoot, d)));

/** A label colour that is safe on a filled ember plate. `onFilled` is the
 *  semantic "label on any filled plate" token, whose value is white. */
const LIGHT_LABEL = /onPrimary|onFilled|#fff|#FFFFFF|'white'|"white"/i;

/** Text that can actually render under the colour: a label-bearing element.
 *  A bare decorative dot (`<View style={{backgroundColor: theme.primary}} />`)
 *  carries no type, so it has no label to check. */
const RENDERS_TEXT = /<AppText|<Text\b|label=|BtnText|buttonText/i;

describe('filled red plates get white labels', () => {
  it('scans a real set of screens', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('no ember-filled control renders a dark label', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!/backgroundColor:\s*theme\.(primary|error)\b/.test(line)) return;
        // Judge ONE element: from its opening tag to where its style closes.
        // A window of surrounding lines picks up the sibling dot's colour or
        // the next component's label, which is how a decorative bullet and a
        // correctly-labelled button got flagged. A label styled by a named
        // style (`styles.primaryBtnText`) is resolved against the file.
        const element = lines.slice(i, i + 4).join('\n');
        // A bare glyph/dot (self-closing, no text and no label prop) is
        // decoration, not a control: skip it.
        if (/\/>\s*$/.test(line.trim()) && !/label=|accessibilityLabel/.test(element)) return;
        if (!/style=/.test(element)) return;
        if (!RENDERS_TEXT.test(element)) return;
        const styleNames = [...element.matchAll(/(?:styles?)\.([A-Za-z0-9_]+)/g)].map((m) => m[1]!);
        const resolved = styleNames
          .map((name) => new RegExp(`\\b${name}:\\s*\\{[^}]*\\}`, 's').exec(lines.join('\n'))?.[0] ?? '')
          .join('\n');
        if (!LIGHT_LABEL.test(`${element}\n${resolved}`)) {
          offenders.push(`${relative(mobileRoot, file)}:${i + 1}: ${line.trim().slice(0, 100)}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
