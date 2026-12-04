// The comparison table must be TRUE per tier — that is the whole point of it.
//
// The pricing page used to tick every plan on almost every row because it built
// its table from `GET /billing/plans`'s `features: string[]`, which is the list
// of *entitlement field names* (…Max / …PerMonth / …PerDay) rather than a
// feature list: nearly every key appears in every paid plan, so
// `plan.features.includes(row)` was true almost everywhere.
//
// These tests hold the replacement to account against `PLANS` — the same object
// apps/api/src checks in `resolveTier()` and in every `PLANS[tier].<flag>`
// guard, so a cell cannot claim something the API would refuse.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PLANS, PRICING, type PlanEntitlements } from '@choply/shared';
import {
  BEST_SAVINGS_PCT,
  IDENTICAL_ENTITLEMENTS,
  PLAN_MATRIX,
  PLAN_TIERS,
  ROW_SOURCES,
  cardLimits,
  isCustomPriced,
  isUniformRow,
  listPrice,
  matrixRow,
  savingsPct,
  type MatrixCell,
} from '../lib/plans';

const en = JSON.parse(
  readFileSync(resolve(__dirname, '../../../packages/shared/src/i18n/en.json'), 'utf8'),
) as Record<string, unknown>;

/** Resolves a dotted i18n key the way lib/i18n's t() does. */
function translation(key: string): string {
  let value: unknown = en;
  for (const part of key.split('.')) value = (value as Record<string, unknown> | undefined)?.[part];
  return typeof value === 'string' ? value : '';
}

const rows = PLAN_MATRIX.flatMap((group) => group.rows);

/** True when the tier's cell positively asserts the capability. */
const ticked = (cell: MatrixCell): boolean => cell.kind === 'yes';

describe('every cell is derived from the entitlement matrix', () => {
  it('covers all five tiers on every row', () => {
    expect(PLAN_TIERS).toHaveLength(5);
    expect(rows.length).toBeGreaterThan(20);
    for (const row of rows) {
      for (const tier of PLAN_TIERS) {
        expect(row.cells[tier], `${row.id} / ${tier}`).toBeDefined();
      }
    }
  });

  it('only ticks a row where the tier really has it', () => {
    for (const row of rows) {
      const sources = ROW_SOURCES[row.id];
      expect(sources.length, `${row.id} has no source entitlement`).toBeGreaterThan(0);
      for (const tier of PLAN_TIERS) {
        const cell = row.cells[tier];
        if (!ticked(cell)) continue;
        // A tick must be backed by every boolean the row is derived from being
        // true on that tier — no row may tick a plan that lacks it.
        for (const field of sources) {
          const value = PLANS[tier][field];
          if (typeof value === 'boolean') {
            expect(value, `${row.id} ticks ${tier} but PLANS.${tier}.${field} is false`).toBe(true);
          }
        }
        // …and at least one source must be a true boolean, so a purely numeric
        // row can never render a checkmark.
        const hasTrueBoolean = sources.some((field) => PLANS[tier][field] === true);
        expect(hasTrueBoolean, `${row.id} ticks ${tier} on a non-boolean`).toBe(true);
      }
    }
  });

  it('says nothing at all about a capability that is identical on every tier', () => {
    // Such a row could only ever agree with itself; it belongs in the
    // "included in every plan" line instead of padding the table.
    for (const row of rows) {
      expect(isUniformRow(row), `${row.id} reads the same in all five columns`).toBe(false);
      for (const field of ROW_SOURCES[row.id]) {
        expect(
          IDENTICAL_ENTITLEMENTS.includes(field as keyof PlanEntitlements),
          `${row.id} is derived from ${field}, which is the same on every tier`,
        ).toBe(false);
      }
    }
  });

  it('states the "included in every plan" set exactly, so the copy cannot drift', () => {
    // en.json: "Offline viewing of cached recipes, source citations, subtitles,
    // the cooking task list, minute packs, and ingredient names in your
    // language." Add a uniform capability to PLANS and this test fails until the
    // sentence is updated too.
    expect([...IDENTICAL_ENTITLEMENTS].sort()).toEqual([
      'citations',
      'ingredientLocalization',
      'minutePacks',
      'offlineView',
      'subtitles',
      'taskListAutoComplete',
    ]);
  });
});

describe('the cells a person actually reads', () => {
  it('gives Free absent marks where it really has nothing', () => {
    // The complaint that started this: a tick on every column.
    for (const id of ['pdfExport', 'vault', 'cookTogether', 'autoBuy', 'ownRecipe', 'dishCosting', 'compliance'] as const) {
      expect(matrixRow(id).cells.free, `Free should not tick ${id}`).toEqual({ kind: 'no' });
    }
    // …and ticks where it genuinely does.
    expect(matrixRow('pdfExport').cells.pro).toEqual({ kind: 'yes' });
    expect(matrixRow('vault').cells.pro).toEqual({ kind: 'yes' });
  });

  it('shows the limit, not a tick, wherever the tier has a number', () => {
    expect(matrixRow('pantryItems').cells).toEqual({
      free: { kind: 'num', n: 40, unit: undefined, perSeat: undefined },
      pro: { kind: 'num', n: 300, unit: undefined, perSeat: undefined },
      ai_pro_plus: { kind: 'num', n: 1000, unit: undefined, perSeat: undefined },
      team: { kind: 'unlimited' },
      enterprise: { kind: 'unlimited' },
    });
    expect(matrixRow('socialImports').cells.free).toEqual({ kind: 'num', n: 10, unit: undefined, perSeat: undefined });
    expect(matrixRow('socialImports').cells.pro).toEqual({ kind: 'unlimited' });
    expect(matrixRow('shareLinks').cells.free).toEqual({ kind: 'num', n: 3, unit: undefined, perSeat: undefined });
  });

  it('reads whole years as years and marks per-seat minutes as per seat', () => {
    expect(matrixRow('chatRetention').cells.free).toEqual({ kind: 'num', n: 7, unit: 'days', perSeat: undefined });
    expect(matrixRow('chatRetention').cells.pro).toEqual({ kind: 'num', n: 1, unit: 'years', perSeat: undefined });
    expect(matrixRow('memory').cells.pro).toEqual({ kind: 'num', n: 2, unit: 'years', perSeat: undefined });
    expect(matrixRow('auditLog').cells.team).toEqual({ kind: 'num', n: 30, unit: 'days', perSeat: undefined });
    // Team's partner minutes are pooled per seat (PLANS.team, §9.3).
    expect(matrixRow('partnerMinutes').cells.team).toEqual({
      kind: 'num', n: PLANS.team.partnerMinutesPerMonth, unit: undefined, perSeat: true,
    });
    expect(matrixRow('partnerMinutes').cells.ai_pro_plus).toEqual({
      kind: 'num', n: PLANS.ai_pro_plus.partnerMinutesPerMonth, unit: undefined, perSeat: undefined,
    });
  });

  it('keeps the agent roster honest', () => {
    for (const tier of PLAN_TIERS) {
      expect(matrixRow('agents').cells[tier]).toEqual({
        kind: 'num', n: Object.keys(PLANS[tier].agentCaps).length, unit: undefined, perSeat: undefined,
      });
    }
    // Free has the Nutrition Coach and nothing else.
    expect(matrixRow('agents').cells.free).toEqual({ kind: 'num', n: 1, unit: undefined, perSeat: undefined });
  });

  it('never puts a dash on a card, where there is no column to compare against', () => {
    for (const tier of PLAN_TIERS) {
      const limits = cardLimits(tier);
      expect(limits.length, `${tier} card has no limits`).toBeGreaterThan(0);
      for (const { cell } of limits) expect(cell.kind).not.toBe('no');
    }
  });

  it('labels every row and every worded cell in en.json', () => {
    const keys = [
      ...PLAN_MATRIX.map((group) => group.label),
      ...rows.map((row) => row.label),
      ...rows.flatMap((row) => PLAN_TIERS
        .map((tier) => row.cells[tier])
        .flatMap((cell) => (cell.kind === 'text' ? [cell.text] : []))),
    ];
    const missing = [...new Set(keys)].filter((key) => translation(key) === '');
    expect(missing, 'these i18n keys would render as raw keys').toEqual([]);
  });
});

describe('prices come from the same constants the API serves', () => {
  it('matches PRICING for both terms', () => {
    for (const tier of PLAN_TIERS) {
      expect(listPrice(tier, 'monthly')).toBe(PRICING[tier].monthlyInr);
      expect(listPrice(tier, 'yearly')).toBe(PRICING[tier].yearlyInr);
    }
  });

  it('treats -1 as a contract price, not as free', () => {
    expect(isCustomPriced(PRICING.enterprise.monthlyInr)).toBe(true);
    expect(isCustomPriced(PRICING.free.monthlyInr)).toBe(false);
    expect(isCustomPriced(PRICING.pro.monthlyInr)).toBe(false);
  });

  it('advertises a real yearly saving', () => {
    // 12 × ₹349 = ₹4,188 against ₹2,999 a year.
    expect(savingsPct('pro')).toBe(28);
    expect(BEST_SAVINGS_PCT).toBe(Math.max(...PLAN_TIERS.map(savingsPct)));
    expect(BEST_SAVINGS_PCT).toBeGreaterThan(20);
  });
});
