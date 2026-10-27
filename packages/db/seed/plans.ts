// Seed: plans + add-ons — mirrors PRD §8 prices and §9 entitlements EXACTLY.
// The entitlements here are the DB mirror of packages/shared/constants/plans.ts;
// the CI guard scripts/check-handbook-sync.ts fails if they drift.
import type { PlanTier } from '@choply/shared';

export const PLANS_SEED: Array<{
  tier: PlanTier;
  monthlyMinor: number;
  yearlyMinor: number;
}> = [
  { tier: 'free', monthlyMinor: 0, yearlyMinor: 0 },
  { tier: 'pro', monthlyMinor: 34900, yearlyMinor: 299900 }, // ₹349 / ₹2,999
  { tier: 'ai_pro_plus', monthlyMinor: 89900, yearlyMinor: 799900 }, // ₹899 / ₹7,999
  { tier: 'team', monthlyMinor: 249900, yearlyMinor: 2299900 }, // ₹2,499 / ₹22,999
  { tier: 'enterprise', monthlyMinor: -1, yearlyMinor: -1 }, // custom
];

// Add-on catalog (PRD §8) — consumed by POST /billing/addons.
export const ADDONS_SEED = [
  { id: 'partner_min_60', name: 'Cooking Partner +60 min', priceMinor: 9900 }, // ₹99
  { id: 'partner_min_300', name: 'Cooking Partner +300 min', priceMinor: 39900 }, // ₹399
  { id: 'extra_seat', name: 'Extra Team seat', priceMinor: 14900 }, // ₹149/mo
  { id: 'extra_workspace', name: 'Extra workspace', priceMinor: 249900 }, // ₹2,499/mo
  { id: 'priority_voice', name: 'Priority voice pack / premium TTS', priceMinor: 7900 }, // ₹79/mo
] as const;

// Built-in workspace role templates (FR-7.2, permission vocabulary from docs/06 §2.10).
export const BUILTIN_ROLE_TEMPLATES: Record<string, string[]> = {
  owner: [
    'recipes.read', 'recipes.write', 'recipes.delete',
    'pantry.read', 'pantry.write',
    'calendar.read', 'calendar.write',
    'members.invite', 'members.approve', 'members.manage',
    'agents.run', 'agents.confirm',
    'billing.manage', 'audit.read',
  ],
  admin: [
    'recipes.read', 'recipes.write', 'recipes.delete',
    'pantry.read', 'pantry.write',
    'calendar.read', 'calendar.write',
    'members.invite', 'members.approve', 'members.manage',
    'agents.run', 'agents.confirm',
    'audit.read',
  ],
  editor: [
    'recipes.read', 'recipes.write',
    'pantry.read', 'pantry.write',
    'calendar.read', 'calendar.write',
    'members.invite', 'members.approve',
    'agents.run',
  ],
  member: [
    'recipes.read',
    'pantry.read',
    'calendar.read',
    'agents.run',
  ],
};
