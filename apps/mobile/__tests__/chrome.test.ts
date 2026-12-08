// Every screen that renders the chrome must not also pad the status bar, and
// every settings page must offer a way back.
//
// This is a source-level contract because the bug it prevents is invisible to
// unit tests and obvious to a thumb: <Screen> adds the safe-area inset, the top
// bar adds it too, and the content ends up ~47pt lower than every other page —
// which reads as "this page is misaligned" and, on pages where a branch was
// missing the bar entirely, as "there is no back button".
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const appRoot = resolve(__dirname, '../app');
const read = (p: string) => readFileSync(resolve(appRoot, p), 'utf8');

/** Source with comments removed — the files discuss `<Screen>` in prose, and a
 *  comment is not a rendered tag. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

/** Routes that intentionally have no back affordance. */
const NO_BACK = new Set(['_layout.tsx', 'index.tsx', 'language.tsx', 'share-intent.tsx']);

/** Every `<Screen …>` opening tag, scanned with brace awareness: a naive
 *  /<Screen[^>]*>/ stops at the `>` inside `refreshControl={<RefreshControl/>}`
 *  and reports a tag that is in fact correct. Same trap that corrupted these
 *  files once already. */
function screenTags(source: string): string[] {
  const tags: string[] = [];
  let i = source.indexOf('<Screen');
  while (i !== -1) {
    let depth = 0;
    let j = i + '<Screen'.length;
    for (; j < source.length; j += 1) {
      const ch = source[j];
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      else if (ch === '>' && depth === 0) break;
    }
    tags.push(source.slice(i, j + 1));
    i = source.indexOf('<Screen', j);
  }
  return tags;
}

function screenFiles(dir = ''): string[] {
  return readdirSync(resolve(appRoot, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return entry.name === 'components' ? [] : screenFiles(rel);
    return entry.name.endsWith('.tsx') && !entry.name.startsWith('+') ? [rel] : [];
  });
}

describe('Screen chrome', () => {
  const files = screenFiles().filter((f) => !NO_BACK.has(f.split('/').pop()!));

  it('never doubles the status-bar inset on a screen that has the bar', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const source = code(file);
      if (!source.includes('<ChoplyTopBar')) continue;
      // Every <Screen> in such a file must opt out of the inset, because the
      // bar has already taken it.
      for (const tag of screenTags(source)) {
        if (!tag.includes('topInset={false}')) offenders.push(tag.includes('refreshControl') ? `${file} (multi-line tag)` : file);
      }
    }
    expect(offenders, 'each of these pads the status bar twice').toEqual([]);
  });

  it('gives every settings page a way back', () => {
    const settings = screenFiles('settings').filter((f) => !NO_BACK.has(f.split('/').pop()!));
    expect(settings.length).toBeGreaterThan(6);
    const missing = settings.filter((f) => !read(f).includes('<ChoplyTopBar'));
    expect(missing, 'settings page with no back affordance').toEqual([]);
  });

  it('renders the bar in every render branch, not just the loading one', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const source = code(file);
      const screens = (source.match(/<Screen\b/g) ?? []).length;
      const bars = (source.match(/<ChoplyTopBar\b/g) ?? []).length;
      if (screens > bars) offenders.push(`${file} (${screens} screens, ${bars} bars)`);
    }
    expect(offenders, 'a branch renders content without the bar').toEqual([]);
  });
});

describe('Pricing and usage are separate pages', () => {
  it('compares plans side by side in one grouped table', () => {
    const pricing = read('settings/billing.tsx');
    // A comparison is a row per feature and a column per plan.
    expect(pricing).toContain('PLAN_MATRIX');
    expect(pricing).toContain('planCol');
    // Every cell comes from the entitlement matrix in lib/plans.ts, never from
    // the API's `features: string[]` — that list is entitlement field names, and
    // ticking a plan whose list contains a key is how every column ended up with
    // a check on nearly every row.
    expect(pricing).toContain("@/lib/plans");
    expect(pricing).not.toContain('features.includes');
    // A tier without the capability gets the neutral mark, not a tick.
    expect(pricing).toContain('circle-minus');
    expect(pricing).toContain('settings.notIncluded');
  });

  it('keeps the meters on their own page', () => {
    const usage = read('settings/usage.tsx');
    expect(usage).toContain('counters');
    // And the pricing page no longer renders them.
    expect(read('settings/billing.tsx')).not.toContain('usage.counters');
  });

  it('offers a switch to notify the outside from both directions', () => {
    // Each page is reachable from the other, so neither is a dead end.
    expect(read('settings/billing.tsx')).toContain('/settings/usage');
    expect(read('settings/usage.tsx')).toContain('/settings/billing');
  });
});

describe('The AI screens offer a way back', () => {
  const AI_SCREENS = ['(tabs)/ai.tsx', 'ai/history.tsx', 'ai/chat/[id].tsx'];

  it('renders the shared bar on every AI screen', () => {
    const missing = AI_SCREENS.filter((f) => !read(f).includes('<ChoplyTopBar'));
    expect(missing, 'AI screen with no top bar').toEqual([]);
  });

  it('leaves the back plate visible', () => {
    // The AI tab used to pass `showBack={false}`, which — on the one screen a
    // cook reaches from the dock — left no way out of the page at all.
    const hidden = AI_SCREENS.filter((f) => /showBack=\{false\}/.test(code(f)));
    expect(hidden, 'AI screen that hides its back button').toEqual([]);
  });

  it('uses the new sparkle mark for the assistant, not the old robot', () => {
    const chat = read('ai/chat/[id].tsx');
    // The AI page's identity changed on the product owner's request. The
    // robot stays on the Agent hub, where "bot" is literal; the assistant is
    // the sparkle mark across both AI surfaces.
    expect(chat).not.toContain('Illustrations.stories');
    expect(chat).toMatch(/<Icon name="sparkles"/);
    expect(chat).not.toMatch(/<Icon name="bot"/);
    expect(read('(tabs)/ai.tsx')).toMatch(/<Icon name="sparkles"/);
    expect(read('(tabs)/ai.tsx')).not.toMatch(/<Icon name="bot"/);
  });
});

describe('The profile shows the signed-in account', () => {
  it('renders the real avatar and identity, not a stock glyph', () => {
    const profile = read('settings/profile.tsx');
    expect(profile).toContain('<ProfileAvatar');
    expect(profile).toContain('user?.email');
    expect(profile).toContain('user?.plan');
  });
});

describe('Notifications explain each switch', () => {
  it('gives every row its own description', () => {
    const screen = read('settings/notifications.tsx');
    // The old screen reused one key as both title and body on the device-only
    // row and borrowed unrelated keys for the rest.
    expect(screen).toContain('notifications.descMealReminders');
    expect(screen).toContain('notifications.descCommunity');
    expect(screen).toContain('notifications.descDeviceOnly');
    const descs = screen.match(/notifications\.desc[A-Za-z]+/g) ?? [];
    expect(new Set(descs).size, 'each description key is used once').toBe(descs.length);
  });
});
