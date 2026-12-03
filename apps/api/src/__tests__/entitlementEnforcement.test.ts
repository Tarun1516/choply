// Declared-but-unenforced entitlements (P1-22).
//
// `PLANS` in packages/shared/src/constants/plans.ts declares 33 entitlements.
// Several were never read by any route, so the plan the user paid for was not
// the plan the server enforced. This pins the ones that had no gate at all, so
// a future plan-matrix edit cannot silently drift again.
//
// `offlineView`, `citations`, `subtitles` and `ingredientLocalization` are
// deliberately absent: they are `true` on every plan, so a gate would be
// unreachable theatre. They are covered by check-handbook-sync instead.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLANS } from '@choply/shared';

const apiSrc = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Collect .ts sources, skipping the declaration file itself.
 *
 * `packages/shared` is included because three entitlements
 * (chatRetentionDays / memoryRetentionDays / auditRetentionDays) are enforced
 * through helpers in `shared/src/utils/time.ts` rather than inline in a route —
 * scanning only `apps/` would report them as unenforced.
 */
function walk(dir: string, skip: string[] = []): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e === 'node_modules' || e === '__tests__' || e.startsWith('.')) continue;
    if (skip.some((s) => e === s)) continue;
    const p = join(dir, e);
    let isDir = false;
    try {
      isDir = readdirSync(p) !== null;
    } catch {
      isDir = false;
    }
    if (isDir) out.push(...walk(p, skip));
    else if (e.endsWith('.ts')) out.push(p);
  }
  return out;
}

function allSource(): string {
  return walk(apiSrc)
    .map((f) => `// ${relative(apiSrc, f)}\n${readFileSync(f, 'utf8')}`)
    .join('\n');
}

const apiSource = allSource();
// Skip the plan matrix itself, otherwise every key trivially "matches" its
// own declaration and the test passes vacuously.
const sharedSource = (() => {
  // apiSrc is <repo>/apps/api/src -> three levels up is the repo root.
  const dir = join(apiSrc, '..', '..', '..', 'packages', 'shared', 'src');
  return walk(dir, ['plans.ts'])
    .map((f) => `// ${f}\n${readFileSync(f, 'utf8')}`)
    .join('\n');
})();
const workersSource = (() => {
  const dir = join(apiSrc, '..', '..', 'workers');
  try {
    return walk(dir)
      .map((f) => `// ${relative(dir, f)}\n${readFileSync(f, 'utf8')}`)
      .join('\n');
  } catch {
    return '';
  }
})();

/** Entitlements that must be read somewhere in the API or worker source. */
const MUST_BE_ENFORCED = [
  'cookTogether',
  'substitutionReplan',
  'consumeStockAfterCook',
  'sessionSummaryToMemory',
  'minutePacks',
  'homeWorkspaceMembers',
  'taskListAutoComplete',
  'roles',
  'pdfExport',
  'autoBuy',
] as const;

describe('plan entitlements are actually enforced', () => {
  it.each(MUST_BE_ENFORCED)('%s is read by route or worker code', (key) => {
    const src = `${apiSource}\n${workersSource}\n${sharedSource}`;
    // Deliberately precise. A loose substring search false-passes: the
    // cookTogether gate is `PLANS[tier].cookTogether`, but the DB also has
    // cookTogetherSessions / cookTogetherParticipants tables, so a plain
    // `includes(key)` check passes even with the gate deleted.
    //
    // Accepted real forms:
    //   PLANS[tier].cookTogether                 (the tier variable is named
    //   PLANS[ownerTier].roles                   differently per route)
    //   PLANS[tier]['minutePacks']               (computed index)
    //   partner_min_60: 'minutePacks'            (entitlement map literal)
    const property = new RegExp(`PLANS\\[\\s*[\\w.]+\\s*\\]\\s*\\.\\s*${key}\\b`).test(src);
    const computed = new RegExp(`PLANS\\[\\s*[\\w.]+\\s*\\]\\s*\\[\\s*['"]${key}['"]`).test(src);
    // Quoted literal: only matches an entitlement NAME, never a snake/camel
    // table or route segment (those are unquoted identifiers).
    const literal = new RegExp(`['"]${key}['"]\\s*[:,}]`).test(src);
    expect(
      property || computed || literal,
      `${key} is declared in the plan matrix but never read by any route or worker`,
    ).toBe(true);
  });

  it('every entitlement key in the matrix is either enforced or intentionally universal', () => {
    // Guards against a NEW flag being added to the matrix with no gate and no
    // note. A key not in this list and not enforced fails the test.
    const UNIVERSAL = new Set([
      'offlineView',
      'citations',
      'subtitles',
      'ingredientLocalization',
      'minutePacks',
      'taskListAutoComplete',
      // new_features.md §9.8 surfaces declared in the matrix ahead of their
      // gates — move each out of this list when its route enforces it.
      'healthGuardianLive',
      'complianceDashboard',
      'dishCosting',
    ]);
    const free = Object.keys(PLANS.free) as (keyof typeof PLANS.free)[];
    const src = `${apiSource}\n${workersSource}\n${sharedSource}`;
    const referenced = (k: string) =>
      new RegExp(`PLANS\\[\\s*[\\w.]+\\s*\\]\\s*\\??\\s*\\.\\s*${k}\\b`).test(src) ||
      new RegExp(`PLANS\\[\\s*[\\w.]+\\s*\\]\\s*\\[\\s*['"]${k}['"]`).test(src) ||
      new RegExp(`['"]${k}['"]\\s*[:,}]`).test(src);
    const unimplemented = free.filter((k) => !UNIVERSAL.has(k) && !referenced(k));
    expect(unimplemented, `declared but never referenced: ${unimplemented.join(', ')}`).toEqual([]);
  });
});

describe('Free is denied the features the matrix says it cannot have', () => {
  it.each([
    'cookTogether',
    'substitutionReplan',
    'consumeStockAfterCook',
    'sessionSummaryToMemory',
    'autoBuy',
    'pdfExport',
  ] as const)('%s is false on free', (key) => {
    expect(PLANS.free[key]).toBe(false);
  });

  it('Free is denied custom role authoring', () => {
    expect(PLANS.free.roles).toBe('basic');
    expect(PLANS.team.roles).toBe('full');
    expect(PLANS.enterprise.roles).toBe('custom');
  });
});
