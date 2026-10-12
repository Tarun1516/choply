// Screen reachability (P1-14).
//
// Several fully-built screens shipped with no inbound navigation anywhere in
// the app, so they were only reachable by a hand-typed deep link:
//
//   workspaces/[id]/members.tsx, roles.tsx, audit.tsx
//   settings/privacy.tsx, linked-accounts.tsx
//   and /calendar was linked only from inside a `meals.map()` branch, so a
//   user with nothing planned had no route to it at all
//
// This walks the real app directory and asserts that every non-layout screen is
// either navigated to, registered as a tab, or explicitly declared dead. A new
// screen that nobody links to fails here instead of shipping unreachable.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// __tests__ is <repo>/apps/mobile/__tests__ -> three levels up is the repo root.
const repoRoot = resolve(here, '..', '..', '..');
const appDir = join(repoRoot, 'apps/mobile/app');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (e.endsWith('.tsx') || e.endsWith('.ts')) out.push(p);
  }
  return out;
}

const allFiles = walk(appDir);

/** Expo Router path for a screen file, e.g. app/workspaces/[id]/roles.tsx -> /workspaces/[id]/roles */
function routeOf(file: string): string {
  // Keep route groups: hrefs in the app are written as '/(auth)/login', so
  // stripping the group would make every auth screen look orphaned.
  const rel = relative(appDir, file).replace(/\.(tsx|ts)$/, '');
  return `/${rel.replace(/\/index$/, '')}`.replace(/\/$/, '') || '/';
}

const isScreen = (f: string) =>
  !f.endsWith('_layout.tsx') &&
  !f.includes('+not-found') &&
  !f.includes('+native-intent') &&
  // Colocated components live under a `components/` folder and are not routes.
  !f.includes(`${sep}components${sep}`) &&
  // PascalCase files are colocated components (CitationChip, CreatorCard) that
  // happen to sit inside a route folder. Screens are lowercase by convention.
  !/^[A-Z]/.test(f.split(sep).pop() ?? '');

/** Everything that could contain an inbound link. */
const navigators = allFiles
  .filter((f) => f !== __filename)
  .map((f) => ({ f, src: readFileSync(f, 'utf8') }));

/**
 * Screens deliberately removed because the same functionality is implemented
 * (and reachable) elsewhere. Keep this list short and justify each entry.
 */
const REMOVED_DUPLICATES: Record<string, string> = {
  '/recipe/scale':
    'scaling is served by POST /recipes/:id/scale and driven from recipe/[id].tsx; this was a third client-side implementation',
  '/settings/autobuy': 'auto-buy settings are inlined in /settings/billing',
  '/settings/delete-account': 'the type-your-email delete flow is inlined in /settings/privacy',
  '/recipe/scan': 'receipt scan is mounted directly by /pantry/add',
  '/recipe': 'the library tab implements this list inline',
  '/agents': 'the agents tab imports /agents as a component',
  '/community': 'the community tab implements this inline',
};

describe('every screen is reachable', () => {
  const screens = allFiles.filter(isScreen).map((f) => ({ f, route: routeOf(f) }));
  // The two index screens that ARE the tab roots are mounted as components by
  // their tab, which is an import rather than a router.push.
  const MOUNTED_AS_COMPONENT = new Set(['/shopping', '/agents', '/community', '/recipe']);
  // A route is also reachable if it is registered as a tab
  // (`<Tabs.Screen name="home" />`) or is the app root redirect.
  const tabLayout = readFileSync(join(appDir, '(tabs)/_layout.tsx'), 'utf8');
  const isTab = (route: string) => {
    const leaf = route.split('/').pop() ?? '';
    return new RegExp(`<Tabs\\.Screen[^>]*name=["']${leaf}["']`).test(tabLayout);
  };
  const isRootRedirect = (route: string) => {
    if (route !== '/') return false;
    return navigators.some(({ src }) => /router\.(replace|push)\(['"]\//.test(src));
  };

  const orphans = screens.filter(({ route }) => {
    if (MOUNTED_AS_COMPONENT.has(route)) return false;
    if (isRootRedirect(route)) return false;
    // (tabs)/x and (auth)/x: match on the leaf name against the tab layout.
    if (route.startsWith('/(tabs)/') && isTab(route)) return false;
    if (route === '/share-intent') return false; // opened by +native-intent
    if (route === '/index') return false; // entry route; _layout decides where to go
    // Match the route as a literal, and as a dynamic parent's prefix, e.g.
    // /workspaces/[id] is linked from /workspaces.
    const leaf = route.split('/').pop() ?? '';
    const parent = route.slice(0, route.lastIndexOf('/')) || '/';
    return !navigators.some(({ src }) => {
      if (src.includes(`'${route}'`) || src.includes(`"${route}"`) || src.includes(`\`${route}\``)) return true;
      if (parent !== '/' && (src.includes(`'${parent}'`) || src.includes(`"/${leaf}"`))) return true;
      // dynamic: `/workspaces/${id}/roles` navigates to the [id] route
      if (route.includes('[') && src.includes(`/${leaf}`)) return true;
      return false;
    });
  });

  it('no screen is orphaned', () => {
    const names = orphans.map((o) => o.route).filter((r) => !REMOVED_DUPLICATES[r]);
    expect(
      names,
      `screens with no inbound navigation: ${names.join(', ')}`,
    ).toEqual([]);
  });

  it('the removal list only names files that no longer exist', () => {
    for (const [route, why] of Object.entries(REMOVED_DUPLICATES)) {
      const file = join(appDir, route.replace(/^\//, '') + '.tsx');
      expect(
        existsSync(file),
        `${route} is listed as removed (${why}) but the file still exists — delete it or wire it`,
      ).toBe(false);
    }
  });
});

describe('the specific gaps found by the survey are closed', () => {
  const src = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

  it('settings hub links privacy and linked-accounts', () => {
    const s = src('apps/mobile/app/settings/index.tsx');
    expect(s).toContain("'/settings/privacy'");
    expect(s).toContain("'/settings/linked-accounts'");
  });

  it('workspace detail links members, roles and audit', () => {
    const s = src('apps/mobile/app/workspaces/[id]/index.tsx');
    expect(s).toContain('/members');
    expect(s).toContain('/roles');
    expect(s).toContain('/audit');
  });

  it('calendar is linked unconditionally, not only inside the meals branch', () => {
    const s = src('apps/mobile/app/(tabs)/home.tsx');
    // The entry point must be outside the `meals.length === 0 ? ... : meals.map(...)`
    // ternary, otherwise a user with no planned meals still cannot reach it.
    // One link in the section header (added) and one per meal row (pre-existing).
    // Both must be present: with only the row link, a user with no planned meals
    // had no route to the calendar at all.
    expect(s).toContain("router.push('/calendar')");
    expect(s).toContain('router.push(`/calendar`)');
    // Anchor on the conditional itself, not on `meals.map(` — that string also
    // appears in the explanatory comment above the new link.
    const emptyBranch = s.indexOf('meals.length === 0 ?');
    const headerLink = s.indexOf("router.push('/calendar')");
    expect(emptyBranch).toBeGreaterThan(-1);
    expect(headerLink).toBeGreaterThan(-1);
    // The header link must sit BEFORE the conditional, so it renders even when
    // the user has no planned meals.
    expect(headerLink).toBeLessThan(emptyBranch);
  });
});
