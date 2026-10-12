// PRD §8 prices + add-on catalog — mirrors docs/01-PRD.md §8 exactly.
import type { PlanTier, AddonType } from '../types/enums';

export interface PlanPricing {
  tier: PlanTier;
  monthlyInr: number;
  yearlyInr: number;
  audience: string;
}

export const PRICING: Record<PlanTier, PlanPricing> = {
  free: { tier: 'free', monthlyInr: 0, yearlyInr: 0, audience: 'Try, save, habit' },
  pro: { tier: 'pro', monthlyInr: 349, yearlyInr: 2999, audience: 'Home cooks who save a lot + light AI' },
  ai_pro_plus: { tier: 'ai_pro_plus', monthlyInr: 699, yearlyInr: 5999, audience: 'Daily cooks: live partner + all agents' },
  team: { tier: 'team', monthlyInr: 2499, yearlyInr: 22999, audience: 'Families++ / cloud kitchens / small hotels / restaurants' },
  enterprise: { tier: 'enterprise', monthlyInr: -1, yearlyInr: -1, audience: 'Hotel groups, multi-outlet — not self-serve' },
};

export interface AddonPricing {
  id: AddonType;
  priceInr: number;
  description: string;
}

export const ADDONS: AddonPricing[] = [
  { id: 'partner_min_60', priceInr: 99, description: 'Cooking Partner +60 min' },
  { id: 'partner_min_300', priceInr: 399, description: 'Cooking Partner +300 min' },
  { id: 'extra_seat', priceInr: 149, description: 'Extra Team seat / mo' },
  { id: 'extra_workspace', priceInr: 2499, description: 'Extra workspace / mo' },
  { id: 'priority_voice', priceInr: 79, description: 'Priority voice pack / premium TTS / mo' },
];

/** Yearly discount % vs 12× monthly (for "save X%" badges). */
export function yearlySavingsPct(tier: PlanTier): number {
  const p = PRICING[tier];
  if (p.monthlyInr <= 0 || p.yearlyInr <= 0) return 0;
  return Math.round((1 - p.yearlyInr / (p.monthlyInr * 12)) * 100);
}