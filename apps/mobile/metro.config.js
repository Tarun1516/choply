// Metro config for the pnpm monorepo: route CSS through NativeWind (v4 API —
// withNativeWind wrapper; there is no `nativewind/transformer` subpath in
// nativewind 4.x).
// Expo's default config plus the debug ids that let Sentry match a crash to
// its source map.
const { getSentryExpoConfig } = require('@sentry/react-native/metro');
const { withNativeWind } = require('nativewind/metro');
const path = require('node:path');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getSentryExpoConfig(projectRoot);

// ── Watch only what the app actually compiles ─────────────────────────────
// ENOSPC root cause. Linux gives every user ONE shared inotify budget
// (`fs.inotify.max_user_watches`, 65536 by default) and the recursive
// FallbackWatcher (used whenever Watchman is absent) burns one watch per
// crawled directory. On a normal desktop that budget is already mostly spent
// by other daemons before Expo starts — here: opencode 39,478 + VS Code's
// fileWatcher 21,990 = 62,905 of 65,536, leaving ~2,600. Expo's default
// watchFolders name the whole monorepo (node_modules, apps/api, apps/workers,
// packages/db, packages/ai) = 22,338 directories, so `expo start` died with:
//   Error: ENOSPC: System limit for number of file watchers reached
//     at #watchdir (FallbackWatcher.js) ... path: '/home/tarun/choply/apps/api'
//
// Metro's file map therefore watches ONLY first-party source: this app plus the
// two workspace packages it imports (@choply/shared, @choply/config). Measured:
// 80 directories (70 mobile + 8 shared + 2 config) instead of 22,338 — a 99.6%
// cut, which fits even in the ~2,600 leftover on a busy host. Observed inotify
// watches for a running `expo start`: 144 (was: ENOSPC before the file map was
// even built).
//
// node_modules is deliberately NOT a watch root, and resolution is unaffected:
// Metro 0.84 resolves imports from the filesystem (`nodeModulesPaths` below
// walks mobile/node_modules → workspaceRoot/node_modules), not from the haste
// map, and metro-file-map's DependencyPlugin skips node_modules files outright
// (`if (isNodeModules) return false`). Third-party upgrades are the one thing
// that now needs a restart (`r`) instead of a hot rebuild — a fair trade for
// starting at all. apps/api, apps/workers, packages/db and packages/ai are
// never imported by the app, so they are not watched either.
//
// Raising the host budget is still worth doing once; see
// `scripts/setup-inotify-limits.sh`.
config.watchFolders = [
  projectRoot,
  path.resolve(workspaceRoot, 'packages/shared'),
  path.resolve(workspaceRoot, 'packages/config'),
];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];
config.resolver.disableHierarchicalLookup = false;

// ── Exclude native build artifacts and VCS state ─────────────────────────
// Nothing under the prebuilt native projects is ever imported by JavaScript,
// so watching them is pure waste. Expo's own default blockList tries to do
// this but anchors its pattern (`^(?:android[\//]app[\//]build|…)$`), which
// only matches a top-level `android/app/build` and so never matches a nested
// `/…/apps/mobile/android/app/build/...` in a monorepo — which is why
// `expo start` was hitting ENOSPC on exactly that path.
//
// CRITICAL: these must be ABSOLUTE, anchored paths. A bare `\/android\/.*`
// matches ANY path containing an `android` directory, which silently hides
// real modules — `expo-symbols/build/android/index.js` (imported by
// materialImageSource.js) resolved that way and the whole bundle failed with
// `UnableToResolveError: Unable to resolve module ./android`. Anchor to the
// project root so only the actual native project is excluded.
//
// metro-config no longer exports `exclusionList` from a public subpath, so its
// implementation is reproduced here — including the `/__tests__/` exclusion it
// always applies, and its escape handling for the platform path separator.
const escapeRegExp = (pattern) => pattern.source.replace(/\/|\\\//g, '\\' + path.sep);

const exclusionList = (additionalExclusions) =>
  new RegExp(
    '(' +
      (additionalExclusions || []).concat([/\/__tests__\/.*/]).map(escapeRegExp).join('|') +
    ')$',
  );

// Anchored: `^` pins the start of the absolute path, so `…/expo-symbols/build/android`
// (a JS module) can never match while `…/apps/mobile/android/app/build` does.
const anchored = (dir) => new RegExp('^' + escapeRegExp(new RegExp(dir + '/.*')) + '$');

config.resolver.blockList = exclusionList([
  // Prebuilt native projects (the app ships as a dev client, not Expo Go).
  anchored(path.join(projectRoot, 'android')),
  anchored(path.join(projectRoot, 'ios')),
  // Build output — never imported by JS, and `dist/` holds a copy of every
  // bundled module (~8MB of duplicates) that Metro would otherwise watch.
  anchored(path.join(projectRoot, 'dist')),
  anchored(path.join(projectRoot, '.expo')),
  anchored(path.join(workspaceRoot, '.turbo')),
  anchored(path.join(workspaceRoot, '.artifacts')),
  // Version control and the transient local-stack database state.
  anchored(path.join(workspaceRoot, '.git')),
  anchored(path.join(workspaceRoot, '.local-stack')),
]);

module.exports = withNativeWind(config, { input: './global.css' });