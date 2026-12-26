// The plan matrix — derived, never transcribed.
//
// The pricing page used to build its comparison table out of `GET /billing/plans`
// `features: string[]`, which is not a feature list at all: the API returns the
// *names of entitlement fields* that end in `Max` / `PerMonth` / `PerDay`
// (apps/api/src/routes/billing.ts). The page then unioned those keys across
// plans and ticked every plan whose key list contained the key — which every
// paid plan does, for almost every key. So all five plans showed a check on
// nearly every row, and rows were camelCase field names like
// "socialImportsPerMonth".
//
// This module replaces that with the real thing: `PLANS` from
// packages/shared/src/constants/plans.ts — the exact object `resolveTier()` and
// every `PLANS[tier].<flag>` check in apps/api/src reads. A cell is a check only
// where the tier's boolean is true, a number where the entitlement is a limit
// (-1 = the matrix's "unlimited*" fair-use sentinel), and an absent mark
// everywhere else. Nothing here is typed by hand per tier, so the table cannot
// drift from what the API enforces: change PLANS and every cell, plus the
// plan cards' key limits, move with it.
//
// Pure by design (no React, no i18n runtime, no theme): labels are i18n *keys*
// and the view does the translating, so this can be unit-tested against PLANS.
import {
  ADDONS,
  FAIR_USE_CAPS,
  PLANS,
  PRICING,
  priceInrFor,
  type BillingTerm,
  yearlySavingsPct,
  type PlanEntitlements,
  type PlanTier,
} from '@choply/shared';
import type { I18nKey } from '@choply/shared/src/i18n/generated';

/** Cheapest first — the order a person compares in. */
export const PLAN_TIERS: readonly PlanTier[] = ['free', 'pro', 'ai_pro_plus', 'team', 'enterprise'];

/** Purchasable in-app; `free` needs no purchase and `enterprise` is a contract. */
export const SELF_SERVE_TIERS: readonly PlanTier[] = ['pro', 'ai_pro_plus', 'team'];

export type MatrixCell =
  /** The tier's entitlement actually includes it. The only mark a row may
   *  render as a tick. */
  | { kind: 'yes' }
  /** The tier does not include it — rendered as a neutral dash, never a tick. */
  | { kind: 'no' }
  /** `-1` in PLANS: "unlimited*" (`FAIR_USE_CAPS` applies, published in the T&C). */
  | { kind: 'unlimited' }
  /** A limit rather than a boolean: 40 pantry items, 30-day history, 2 seats. */
  | { kind: 'num'; n: number; unit?: 'days' | 'years'; perSeat?: boolean }
  /** A worded value where a number would lie: "Trial", "Full roles". */
  | { kind: 'text'; text: I18nKey };

const YES: MatrixCell = { kind: 'yes' };
const NO: MatrixCell = { kind: 'no' };
const UNLIMITED: MatrixCell = { kind: 'unlimited' };
const FULL: MatrixCell = { kind: 'text', text: 'billing.value.full' };

const yesNo = (value: boolean): MatrixCell => (value ? YES : NO);

/**
 * A per-period limit. `-1` means unlimited, `0` means "not on this plan" — the
 * two sentinels the entitlement matrix actually uses (`seatsPerWorkspace: 0` on
 * Free is an absent seat, not a zero-seat workspace).
 */
function limit(n: number, unit?: 'days' | 'years', perSeat?: boolean): MatrixCell {
  if (n < 0) return UNLIMITED;
  if (n === 0) return NO;
  // Whole years read better than a day count: 365 → 1 year, 730 → 2, 2555 → 7.
  if (unit === 'days' && n >= 365 && n % 365 === 0) return { kind: 'num', n: n / 365, unit: 'years' };
  if (perSeat) return { kind: 'num', n, perSeat: true };
  if (unit) return { kind: 'num', n, unit };
  return { kind: 'num', n };
}

export type PlanRowId =
  | 'socialImports' | 'voiceNotes' | 'pdfExport' | 'videoSync'
  | 'partnerMinutes' | 'vision' | 'substitutionReplan' | 'ownRecipe' | 'sessionSummary'
  | 'discoveryMsgs' | 'chatRetention' | 'agents' | 'nutritionRuns' | 'shoppingDrafts' | 'autoBuy'
  | 'pantryItems' | 'calendar' | 'reminders' | 'consumeStock' | 'dietaryProfiles'
  | 'healthGuardian' | 'substitutionLookups'
  | 'workspace' | 'seats' | 'roles' | 'auditLog' | 'compliance' | 'dishCosting'
  | 'shareLinks' | 'cookTogether' | 'vault' | 'memory' | 'aiVoices';

interface RowSpec {
  id: PlanRowId;
  label: I18nKey;
  /** The entitlement fields this row is derived from. Used by the drift guard
   *  in `__tests__/planMatrix.test.ts`: a row may not be built from a field
   *  that is identical on every tier (such a row belongs in "included in every
   *  plan", not in a comparison table where it can only ever agree with itself). */
  source: (keyof PlanEntitlements)[];
  cell: (entitlements: PlanEntitlements, tier: PlanTier) => MatrixCell;
}

interface GroupSpec {
  id: string;
  label: I18nKey;
  rows: RowSpec[];
}

const GROUPS: GroupSpec[] = [
  {
    id: 'recipes',
    label: 'billing.group.recipes',
    rows: [
      { id: 'socialImports', label: 'billing.row.socialImports', source: ['socialImportsPerMonth'],
        cell: (e) => limit(e.socialImportsPerMonth) },
      { id: 'voiceNotes', label: 'billing.row.voiceNotes', source: ['voiceNotesPerMonth'],
        cell: (e) => limit(e.voiceNotesPerMonth) },
      { id: 'pdfExport', label: 'billing.row.pdfExport', source: ['pdfExport'],
        cell: (e) => yesNo(e.pdfExport) },
      { id: 'videoSync', label: 'billing.row.videoSync', source: ['videoSync'],
        cell: (e) => yesNo(e.videoSync) },
    ],
  },
  {
    id: 'partner',
    label: 'billing.group.partner',
    rows: [
      // Team's minutes are per *seat* and pooled across the workspace
      // (PLANS.team comments), so the cell says so rather than looking like a
      // flat 100 against AI Pro+'s 250.
      { id: 'partnerMinutes', label: 'billing.row.partnerMinutes', source: ['partnerMinutesPerMonth'],
        cell: (e, tier) => limit(e.partnerMinutesPerMonth, undefined, tier === 'team') },
      { id: 'vision', label: 'billing.row.vision', source: ['visionMode'],
        cell: (e) => {
          switch (e.visionMode) {
            case 'trial': return { kind: 'text', text: 'billing.vision.trial' };
            case 'limited': return { kind: 'text', text: 'billing.vision.limited' };
            case 'full': return { kind: 'text', text: 'billing.vision.full' };
            case 'none': return NO;
          }
        } },
      { id: 'substitutionReplan', label: 'billing.row.substitutionReplan', source: ['substitutionReplan'],
        cell: (e) => yesNo(e.substitutionReplan) },
      { id: 'ownRecipe', label: 'billing.row.ownRecipe', source: ['ownRecipeIntelligence'],
        cell: (e) => yesNo(e.ownRecipeIntelligence) },
      { id: 'sessionSummary', label: 'billing.row.sessionSummary', source: ['sessionSummaryToMemory'],
        cell: (e) => yesNo(e.sessionSummaryToMemory) },
    ],
  },
  {
    id: 'ai',
    label: 'billing.group.ai',
    rows: [
      { id: 'discoveryMsgs', label: 'billing.row.discoveryMsgs', source: ['discoveryMsgsPerDay'],
        cell: (e) => limit(e.discoveryMsgsPerDay) },
      { id: 'chatRetention', label: 'billing.row.chatRetention', source: ['chatRetentionDays'],
        cell: (e) => limit(e.chatRetentionDays, 'days') },
      // The agent roster *is* the entitlement: `agentCaps` carries one entry per
      // agent the tier may run, so its size is how many agents a plan includes.
      { id: 'agents', label: 'billing.row.agents', source: ['agentCaps'],
        cell: (e) => limit(Object.keys(e.agentCaps).length) },
      { id: 'nutritionRuns', label: 'billing.row.nutritionRuns', source: ['agentCaps'],
        cell: (e) => limit(e.agentCaps.nutrition ?? 0) },
      { id: 'shoppingDrafts', label: 'billing.row.shoppingDrafts', source: ['shoppingDraftsPerMonth'],
        cell: (e) => limit(e.shoppingDraftsPerMonth) },
      { id: 'autoBuy', label: 'billing.row.autoBuy', source: ['autoBuy'],
        cell: (e) => yesNo(e.autoBuy) },
    ],
  },
  {
    id: 'home',
    label: 'billing.group.home',
    rows: [
      { id: 'pantryItems', label: 'billing.row.pantryItems', source: ['pantryItemsMax'],
        cell: (e) => limit(e.pantryItemsMax) },
      // 3,650 days is the matrix's way of saying "no practical window"; a cell
      // reading "3650 days" would be noise, so it says Full.
      { id: 'calendar', label: 'billing.row.calendar', source: ['calendarWindowDays'],
        cell: (e) => (e.calendarWindowDays >= 3650 ? FULL : limit(e.calendarWindowDays, 'days')) },
      { id: 'reminders', label: 'billing.row.reminders', source: ['remindersActiveMax'],
        cell: (e) => limit(e.remindersActiveMax) },
      { id: 'consumeStock', label: 'billing.row.consumeStock', source: ['consumeStockAfterCook'],
        cell: (e) => yesNo(e.consumeStockAfterCook) },
      { id: 'dietaryProfiles', label: 'billing.row.dietaryProfiles', source: ['dietaryProfilesMax'],
        cell: (e) => limit(e.dietaryProfilesMax) },
      { id: 'healthGuardian', label: 'billing.row.healthGuardian', source: ['healthGuardianLive'],
        cell: (e) => yesNo(e.healthGuardianLive) },
      { id: 'substitutionLookups', label: 'billing.row.substitutionLookups', source: ['substitutionLookupsPerDay'],
        cell: (e) => limit(e.substitutionLookupsPerDay) },
    ],
  },
  {
    id: 'team',
    label: 'billing.group.team',
    rows: [
      { id: 'workspace', label: 'billing.row.workspace', source: ['canCreateWorkspace'],
        cell: (e) => yesNo(e.canCreateWorkspace) },
      { id: 'seats', label: 'billing.row.seats', source: ['seatsPerWorkspace'],
        cell: (e) => limit(e.seatsPerWorkspace) },
      { id: 'roles', label: 'billing.row.roles', source: ['roles'],
        cell: (e) => {
          // `roles: 'basic'` on a tier that cannot create a workspace is not
          // "basic roles" — there is no workspace for a role to live in.
          if (!e.canCreateWorkspace) return NO;
          if (e.roles === 'custom') return { kind: 'text', text: 'billing.roles.custom' };
          if (e.roles === 'full') return { kind: 'text', text: 'billing.roles.full' };
          return { kind: 'text', text: 'billing.roles.basic' };
        } },
      { id: 'auditLog', label: 'billing.row.auditLog', source: ['auditRetentionDays'],
        cell: (e) => limit(e.auditRetentionDays, 'days') },
      { id: 'compliance', label: 'billing.row.compliance', source: ['complianceDashboard'],
        cell: (e) => yesNo(e.complianceDashboard) },
      { id: 'dishCosting', label: 'billing.row.dishCosting', source: ['dishCosting'],
        cell: (e) => yesNo(e.dishCosting) },
    ],
  },
  {
    id: 'privacy',
    label: 'billing.group.privacy',
    rows: [
      { id: 'shareLinks', label: 'billing.row.shareLinks', source: ['shareLinksActiveMax'],
        cell: (e) => limit(e.shareLinksActiveMax) },
      { id: 'cookTogether', label: 'billing.row.cookTogether', source: ['cookTogether'],
        cell: (e) => yesNo(e.cookTogether) },
      { id: 'vault', label: 'billing.row.vault', source: ['vaultEncryption'],
        cell: (e) => yesNo(e.vaultEncryption) },
      { id: 'memory', label: 'billing.row.memory', source: ['memoryRetentionDays'],
        cell: (e) => limit(e.memoryRetentionDays, 'days') },
      { id: 'aiVoices', label: 'billing.row.aiVoices', source: ['aiVoiceLocales'],
        cell: (e) => limit(e.aiVoiceLocales.length) },
    ],
  },
];

export interface PlanMatrixRow {
  id: PlanRowId;
  label: I18nKey;
  cells: Record<PlanTier, MatrixCell>;
}

export interface PlanMatrixGroup {
  id: string;
  label: I18nKey;
  rows: PlanMatrixRow[];
}

/** The whole comparison table, one cell per (row, tier). */
export const PLAN_MATRIX: PlanMatrixGroup[] = GROUPS.map((group) => ({
  id: group.id,
  label: group.label,
  rows: group.rows.map((row) => {
    const cells = {} as Record<PlanTier, MatrixCell>;
    for (const tier of PLAN_TIERS) cells[tier] = row.cell(PLANS[tier], tier);
    return { id: row.id, label: row.label, cells };
  }),
}));

/** Row id → source entitlement fields (the drift guard reads this). */
export const ROW_SOURCES: Record<PlanRowId, (keyof PlanEntitlements)[]> = Object.fromEntries(
  GROUPS.flatMap((g) => g.rows.map((r) => [r.id, r.source] as const)),
) as Record<PlanRowId, (keyof PlanEntitlements)[]>;

const ROW_BY_ID = new Map<PlanRowId, PlanMatrixRow>(
  PLAN_MATRIX.flatMap((g) => g.rows.map((r) => [r.id, r] as const)),
);

export function matrixRow(id: PlanRowId): PlanMatrixRow {
  const row = ROW_BY_ID.get(id);
  if (!row) throw new Error(`Unknown plan matrix row: ${id}`);
  return row;
}

/**
 * Capabilities that are identical on every tier. They are deliberately kept out
 * of the table — a row that reads the same in all five columns teaches nothing
 * and is exactly how a comparison stops being read — and stated once instead.
 */
export const IDENTICAL_ENTITLEMENTS: (keyof PlanEntitlements)[] = (() => {
  const keys = Object.keys(PLANS.free) as (keyof PlanEntitlements)[];
  return keys.filter((key) => PLAN_TIERS.every(
    (tier) => JSON.stringify(PLANS[tier][key]) === JSON.stringify(PLANS.free[key]),
  ));
})();

/** True when the row says the same thing on every tier. */
export function isUniformRow(row: PlanMatrixRow): boolean {
  const first = JSON.stringify(row.cells.free);
  return PLAN_TIERS.every((tier) => JSON.stringify(row.cells[tier]) === first);
}

/**
 * The three limits that actually separate the tiers, for the plan cards — the
 * cards answer "what does it cost", so they carry the headline numbers and the
 * table carries the full story. Cells the tier lacks are dropped rather than
 * rendered as a dash on a card, where there is no column to compare against.
 */
const CARD_LIMIT_ROWS: readonly PlanRowId[] = ['partnerMinutes', 'pantryItems', 'seats'];

export function cardLimits(tier: PlanTier): { label: I18nKey; cell: MatrixCell }[] {
  return CARD_LIMIT_ROWS
    .map((id) => matrixRow(id))
    .filter((row) => row.cells[tier].kind !== 'no')
    .map((row) => ({ label: row.label, cell: row.cells[tier] }));
}

// ── Prices ───────────────────────────────────────────────────────────────
// PRICING is what `GET /billing/plans` mirrors; the screen prefers the values
// the server sends and falls back to these, so a failed fetch cannot blank the
// page and a reprice cannot leave a stale number behind in one place only.
export type Term = BillingTerm;

export function listPrice(tier: PlanTier, term: Term): number {
  if (term === 'monthly') return PRICING[tier].monthlyInr;
  if (term === 'yearly') return PRICING[tier].yearlyInr;
  return tier === 'free' ? 0 : (priceInrFor(tier, term) ?? Number.NaN);
}

/** Whether a tier appears under a term. Free is always listed. */
export function isSoldFor(tier: PlanTier, term: Term): boolean {
  if (tier === 'free' || term === 'monthly' || term === 'yearly') return true;
  return priceInrFor(tier, term) !== undefined;
}

/** `-1` in PRICING means "custom" (Enterprise), not "free". */
export const isCustomPriced = (inr: number): boolean => inr < 0;

export function savingsPct(tier: PlanTier): number {
  return yearlySavingsPct(tier);
}

/** Best yearly discount on offer — the figure the term switch advertises. */
export const BEST_SAVINGS_PCT = Math.max(...PLAN_TIERS.map(savingsPct));

/** One-line positioning per tier (PRICING's `audience`, keyed for translation). */
export const AUDIENCE_KEY: Record<PlanTier, I18nKey> = {
  free: 'billing.audience.free',
  pro: 'billing.audience.pro',
  ai_pro_plus: 'billing.audience.aiProPlus',
  team: 'billing.audience.team',
  enterprise: 'billing.audience.enterprise',
};

export const TIER_NAME_KEY: Record<PlanTier, I18nKey> = {
  free: 'billing.free',
  pro: 'billing.pro',
  ai_pro_plus: 'billing.aiProPlus',
  team: 'billing.team',
  enterprise: 'billing.enterprise',
};

/** Add-on catalog, labelled by i18n key; prices come from the plans endpoint. */
export const ADDON_LABEL_KEY: Record<string, I18nKey> = {
  partner_min_60: 'billing.minutes60',
  partner_min_300: 'billing.minutes300',
  extra_seat: 'billing.extraSeat',
  extra_workspace: 'billing.extraWorkspace',
  priority_voice: 'billing.priorityVoice',
};

/** The same catalog as a local fallback, for when the plans fetch fails. */
export const ADDON_CATALOG: { id: string; priceInr: number }[] = ADDONS.map(({ id, priceInr }) => ({ id, priceInr }));

/**
 * The fair-use caps behind every "Unlimited*" in the table, as one line of
 * prose so the asterisk is never unexplained.
 */
export const FAIR_USE = FAIR_USE_CAPS;

/** Subscription state that changes what the page leads with. */
export type PlanStanding = 'none' | 'active' | 'cancelling';

export function standingOf(
  subscription: { cancelAtPeriodEnd: boolean; status: string } | null,
): PlanStanding {
  if (!subscription) return 'none';
  return subscription.cancelAtPeriodEnd ? 'cancelling' : 'active';
}
