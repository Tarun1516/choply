import { describe, expect, it } from 'vitest';
import { PLANS } from '../plans';

describe('agent limits by plan', () => {
  it('never loses an agent by upgrading', () => {
    const order = ['free', 'pro', 'ai_pro_plus', 'team', 'enterprise'] as const;
    for (let i = 1; i < order.length; i++) {
      const lost = Object.keys(PLANS[order[i - 1]!].agentCaps).filter((a) => PLANS[order[i]!].agentCaps[a] === undefined);
      expect({ plan: order[i], lost }).toEqual({ plan: order[i], lost: [] });
    }
  });
});
