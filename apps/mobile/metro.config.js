// Metro config for the pnpm monorepo: route CSS through NativeWind (v4 API —
// withNativeWind wrapper; there is no `nativewind/transformer` subpath in
// nativewind 4.x).
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const path = require('node:path');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// `watchFolders` comes from Expo's default, which is already precise: it names
// apps/* and packages/* explicitly (so every @choply/* resolves) plus the
// hoisted node_modules. Do NOT widen it to the monorepo root as this config
// used to — that makes Metro's file map crawl .git, docs/, scripts/ and .claude
// for no purpose. Metro's recursive FallbackWatcher spends one inotify watch
// per crawled directory, and every extra one eats into a budget that is often
// already nearly spent by desktop daemons, so a plain `expo start` dies with:
//   Error: ENOSPC: System limit for number of file watchers reached
// Resolution is unaffected either way: nodeModulesPaths below is what finds
// third-party packages in the hoisted root node_modules.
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
  // Version control and the transient local-stack database state.
  anchored(path.join(workspaceRoot, '.git')),
  anchored(path.join(workspaceRoot, '.local-stack')),
]);

module.exports = withNativeWind(config, { input: './global.css' });