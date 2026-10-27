// Quota-burn accounting constants (changes.md §6) — the ONE place cost per
// capture mode may live, and the helpers that consume it.
//
// §11 "one test that matters more than the rest" is the single-definition
// guard at the bottom: if a second copy of these numbers appears anywhere in
// the repo, tier margins stop being auditable.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PARTNER_COST,
  GEMINI_LIVE_USD_PER_MIN,
  FREE_VISION_TRIAL_MINUTES,
  PHASE_HYSTERESIS_MS,
  WAITING_PHASE_MIN_TIMER_MS,
  WAITING_FRAME_INTERVAL_MS,
  FRAME_INTERVAL_MS,
  quotaBurnFor,
  realMinutesFromQuota,
  quotaUnitsFor,
} from '../../constants/partnerCost';

describe('PARTNER_COST — the pricing source of truth (changes.md §6)', () => {
  it('carries the exact ₹/min and burn rates from the 2026-10-23 derivation', () => {
    expect(PARTNER_COST.continuous).toEqual({ inrPerMin: 2.46, quotaBurn: 1.6 });
    expect(PARTNER_COST.phase_auto).toEqual({ inrPerMin: 1.58, quotaBurn: 1.0 });
    expect(PARTNER_COST.ondemand).toEqual({ inrPerMin: 1.14, quotaBurn: 0.7 });
  });

  it('cost at full burn of 250 units is ~₹400 in all three modes', () => {
    for (const mode of ['continuous', 'phase_auto', 'ondemand'] as const) {
      const spend = 250 * PARTNER_COST[mode].inrPerMin / PARTNER_COST[mode].quotaBurn;
      expect(spend).toBeGreaterThan(340);
      expect(spend).toBeLessThan(460);
    }
  });

  it('Gemini Live USD rates match docs/03 §2.3 (audio-dominant, video $1/1M)', () => {
    expect(GEMINI_LIVE_USD_PER_MIN.audioIn).toBe(0.005);
    expect(GEMINI_LIVE_USD_PER_MIN.audioOut).toBe(0.018);
  });
});

describe('quota-burn helpers', () => {
  it('burn rates are exactly 1.6 / 1.0 / 0.7 and never 0 or negative', () => {
    expect(quotaBurnFor('continuous')).toBe(1.6);
    expect(quotaBurnFor('phase_auto')).toBe(1.0);
    expect(quotaBurnFor('ondemand')).toBe(0.7);
    for (const mode of ['continuous', 'phase_auto', 'ondemand'] as const) {
      expect(quotaBurnFor(mode)).toBeGreaterThan(0);
    }
  });

  it('250 quota units buy ~156 / ~250 / ~357 real minutes (changes.md §6 table)', () => {
    expect(realMinutesFromQuota(250, 'continuous')).toBe(156);
    expect(realMinutesFromQuota(250, 'phase_auto')).toBe(250);
    expect(realMinutesFromQuota(250, 'ondemand')).toBe(357);
  });

  it('charges quota as realMinutes × burnRate (not wall-clock)', () => {
    expect(quotaUnitsFor(10, 'continuous')).toBe(16);
    expect(quotaUnitsFor(10, 'phase_auto')).toBe(10);
    expect(quotaUnitsFor(10, 'ondemand')).toBe(7);
  });

  it('Free vision trial is the first 2 of the 5 minutes — one cap (changes.md §2)', () => {
    expect(FREE_VISION_TRIAL_MINUTES).toBe(2);
  });

  it('phase cadence constants match changes.md §10', () => {
    expect(PHASE_HYSTERESIS_MS).toBe(5_000);
    expect(WAITING_PHASE_MIN_TIMER_MS).toBe(60_000);
    expect(WAITING_FRAME_INTERVAL_MS).toBe(10_000);
    expect(FRAME_INTERVAL_MS.continuous).toBe(1_000);
    expect(FRAME_INTERVAL_MS.ondemand).toBeNull();
  });
});

describe('single-definition guard (changes.md §11)', () => {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');

  function walk(dir: string, out: string[] = []): string[] {
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      return out;
    }
    for (const entry of entries) {
      const p = join(dir, entry);
      const st = statSync(p, { throwIfNoEntry: false });
      if (!st) continue;
      if (st.isDirectory()) {
        if (['node_modules', '.turbo', 'dist', '.expo', '.git', 'drizzle', 'coverage'].includes(entry)) continue;
        walk(p, out);
      } else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) {
        out.push(p);
      }
    }
    return out;
  }

  const sources = [
    ...walk(join(repoRoot, 'packages', 'shared', 'src')),
    ...walk(join(repoRoot, 'packages', 'ai', 'src')),
    ...walk(join(repoRoot, 'apps', 'api', 'src')),
    ...walk(join(repoRoot, 'apps', 'workers')),
    ...walk(join(repoRoot, 'apps', 'mobile', 'lib')),
    ...walk(join(repoRoot, 'apps', 'mobile', 'app')),
  ].filter((f) => !f.endsWith('partnerCost.ts'));

  it('`inrPerMin` is defined in exactly one place (constants/partnerCost.ts)', () => {
    const offenders = sources.filter((f) => /inrPerMin\s*:/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('GEMINI_LIVE_USD_PER_MIN is defined in exactly one place', () => {
    const offenders = sources.filter((f) => /GEMINI_LIVE_USD_PER_MIN\s*=/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('consumers import the constants rather than re-deriving them', () => {
    // Any file that references the burn decision must import it from shared —
    // the mobile HUD receives burn rates in server responses instead.
    const consumers = sources.filter((f) => /quotaBurnFor\(|PARTNER_COST\b/.test(readFileSync(f, 'utf8')));
    expect(consumers.length).toBeGreaterThan(0);
    for (const f of consumers) {
      const importsShared = /@choply\/shared/.test(readFileSync(f, 'utf8')) || /constants\/partnerCost/.test(f);
      expect(importsShared).toBe(true);
    }
  });
});
