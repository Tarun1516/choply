// Scaling golden suite self-consistency (FR-10.3): every golden case —
// hand-written AND generated — must score 100% through the REAL shared
// scaleQuantity() host math. If the math changes, the goldens (not the
// scorer) must be updated deliberately.
import { describe, it, expect } from 'vitest';
import { SCALING_GOLDEN, runScalingEval } from './scaling.eval';
import { scaleQuantity } from '@choply/shared';

describe('scaling golden suite is self-consistent', () => {
  it('all cases pass through the real host (hand + generated)', () => {
    const cases = SCALING_GOLDEN.map((g) => {
      const baseServings = g.recipe?.servings ?? g.input.servings ?? 1;
      const factor = g.to / Math.max(1, baseServings);
      return {
        id: g.id,
        scaled: (g.recipe?.ingredients ?? []).map((ing) => ({
          name: ing.name,
          quantity: scaleQuantity(ing.quantity, ing.unit ?? '', factor),
        })),
      };
    });
    const report = runScalingEval(cases);
    expect(report.failed).toBe(0);
    expect(report.fieldAccuracy).toBe(1);
  });

  it('suite has hand-written cultural coverage plus generated breadth', () => {
    const hand = SCALING_GOLDEN.filter((g) => g.id.startsWith('h-scale-'));
    expect(hand.length).toBeGreaterThanOrEqual(12);
    expect(SCALING_GOLDEN.length).toBeGreaterThanOrEqual(60);
  });
});
