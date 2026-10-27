#!/usr/bin/env node
// Preflight inotify budget check for Metro.
//
// Linux gives every user ONE shared inotify budget (`fs.inotify.max_user_watches`,
// 65536 by default). Metro's recursive FallbackWatcher — the backend used
// whenever Watchman is not installed — spends one watch per crawled directory,
// and every other daemon on the machine spends from the same pot. When the pot
// runs dry the bundler dies with a bare:
//
//   Error: ENOSPC: System limit for number of file watchers reached
//     at #watchdir (node_modules/@expo/metro-file-map/build/watchers/FallbackWatcher.js)
//
// …which names neither the cause nor the fix. This check runs before Expo and
// prints the actual numbers plus the remedy. It is advisory by default; the
// package scripts pass --strict so a shortfall exits non-zero and prints the
// remedy instead of letting Metro die with a bare stack trace.
//
// Usage:  node scripts/check-inotify-budget.mjs [dir ...]
//         (no args → the mobile app's Metro watch roots)
// Exit:   0 always (pass --strict to exit 1 when the budget is short).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(HERE, '..');

// Mirrors apps/mobile/metro.config.js — build output and native projects are
// blocked there, so they must not be counted here either.
const IGNORED_DIRS = new Set([
  'android', 'ios', 'dist', '.expo', '.turbo', '.git', '.local-stack', '__tests__',
]);

function countDirs(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue; // unreadable or vanished mid-walk — not a reason to fail
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
      if (!entry.isDirectory()) continue;
      total += 1;
      stack.push(join(current, entry.name));
    }
  }
  return total;
}

function readInt(path) {
  try {
    return Number.parseInt(readFileSync(path, 'utf8').trim(), 10);
  } catch {
    return null;
  }
}

/** Watches held right now by every process this user can see. */
function watchesInUse() {
  let total = 0;
  const holders = [];
  let pids = [];
  try {
    pids = readdirSync('/proc')
      .filter((name) => /^\d+$/.test(name))
      .map((name) => ({ pid: name, fdinfo: `/proc/${name}/fdinfo` }));
  } catch {
    return null;
  }
  for (const { pid, fdinfo } of pids) {
    let fds;
    try {
      fds = readdirSync(fdinfo);
    } catch {
      continue; // not ours, or the process exited
    }
    let held = 0;
    for (const fd of fds) {
      let info;
      try {
        info = readFileSync(join(fdinfo, fd), 'utf8');
      } catch {
        continue;
      }
      if (/^inotify wd:/m.test(info)) {
        // One `inotify wd:…` line per registered watch (after the fdinfo
        // header: pos/flags/mnt_id/ino).
        held += info.split('\n').filter((line) => line.startsWith('inotify wd:')).length;
      }
    }
    if (held > 0) {
      total += held;
      holders.push({ pid, watches: held });
    }
  }
  holders.sort((a, b) => b.watches - a.watches);
  return { total, holders };
}

/** Short label for a process holding watches (best effort, same user only). */
function processLabel(pid) {
  try {
    const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ').trim();
    if (!cmd) return `pid ${pid}`;
    return `${cmd.split(' ')[0].split('/').pop()} (pid ${pid})`;
  } catch {
    return `pid ${pid}`;
  }
}

const strict = process.argv.includes('--strict');
const roots = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const watchRoots = (roots.length > 0 ? roots : [
  'apps/mobile',
  'packages/shared',
  'packages/config',
]).map((dir) => resolve(ROOT, dir));

const maxWatches = readInt('/proc/sys/fs/inotify/max_user_watches');
const maxInstances = readInt('/proc/sys/fs/inotify/max_user_instances');

// Non-Linux (macOS/Windows) has no inotify budget; stay quiet.
if (maxWatches === null || process.platform !== 'linux') {
  process.exit(0);
}

let needed = 0;
const perRoot = [];
for (const dir of watchRoots) {
  try {
    if (!statSync(dir).isDirectory()) continue;
  } catch {
    continue;
  }
  const count = countDirs(dir);
  perRoot.push([dir, count]);
  needed += count;
}

const usage = watchesInUse();
const used = usage === null ? null : usage.total;
const free = used === null ? null : maxWatches - used;
const short = free !== null && free < needed;

if (!short) {
  // Only speak up when the margin is thin, so normal runs stay quiet.
  if (free !== null && free < needed * 1.5) {
    console.log(
      `[inotify] watching ${needed} dirs, ${free} of ${maxWatches} watches free — ` +
        'tight but OK. Raise the limit with: bash scripts/setup-inotify-limits.sh',
    );
  }
  process.exit(strict && short ? 1 : 0);
}

console.log(
  [
    '',
    '  ⚠️  Metro is about to run out of inotify file watchers.',
    '',
    `      Linux limit (fs.inotify.max_user_watches): ${maxWatches}`,
    `      Already used by other processes:       ${used}`,
    `      Free:                                    ${free}`,
    `      Metro needs (one watch per directory):  ${needed}`,
    '',
    '      Metro watch roots:',
    ...perRoot.map(([dir, count]) => `        ${String(count).padStart(6)}  ${dir.replace(ROOT + '/', '')}`),
    ...(usage && usage.holders.length > 0
      ? [
          '',
          '      Top watch holders (this user):',
          ...usage.holders
            .slice(0, 3)
            .map((h) => `        ${String(h.watches).padStart(6)}  ${processLabel(h.pid)}`),
        ]
      : []),
    '',
    '      Permanent fix (once, needs sudo):',
    '          bash scripts/setup-inotify-limits.sh',
    '',
    '      Or, without sudo, install Watchman so Metro stops spending one',
    '      inotify watch per directory:',
    '          sudo apt install watchman',
    '',
  ].join('\n'),
);

// Keep the headroom warning visible even though the command continues.
process.exit(strict ? 1 : 0);