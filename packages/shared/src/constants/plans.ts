// ENTITLEMENT MATRIX AS TYPED CONSTANTS — PRD §9 EXACTLY.
// The single source of truth consumed by the API middleware, the mobile
// paywall renderer, and GET /billing/entitlements. Must never drift from
// docs/01-PRD.md §9 — CI guard scripts/check-handbook-sync.ts enforces this.
import type { PlanTier, VisionMode } from '../types/enums';

/** All 16 launch locales support AI voice on paid tiers (PRD §9.6
 *  "All supported"). Free stays EN+HI-only, enforced server-side. */
export const ALL_VOICE_LOCALES: readonly string[] = [
  'en', 'hi', 'ta', 'te', 'bn', 'mr', 'kn', 'ml', 'gu', 'pa',
  'ur', 'or', 'sa', 'as', 'doi', 'ks', 'kok', 'mai', 'mni', 'ne', 'sat', 'sd', 'brx',
  'es', 'fr', 'de', 'pt', 'ar', 'ja',
  'zh', 'ru', 'ko', 'id', 'tr', 'vi', 'it',
];

export interface PlanEntitlements {
  /** §9.1 Recipes & Library */
  socialImportsPerMonth: number; // -1 = unlimited*
  voiceNotesPerMonth: number;
  pdfExport: boolean;
  offlineView: boolean;
  /** §9.2 AI Discovery */
  discoveryMsgsPerDay: number;
  chatRetentionDays: number; // -1 = unlimited
  citations: boolean;
  /** §9.3 Cooking Partner */
  partnerMinutesPerMonth: number;
  visionMode: VisionMode;
  subtitles: boolean;
  taskListAutoComplete: boolean;
  substitutionReplan: boolean;
  ownRecipeIntelligence: boolean;
  sessionSummaryToMemory: boolean;
  minutePacks: boolean;
  /** §9.4 Agents */
  agentCaps: Record<string, number>; // per-agent runs per month, -1 = unlimited*
  shoppingDraftsPerMonth: number;
  autoBuy: boolean;
  /** §9.5 Calendar & Inventory */
  calendarWindowDays: number;
  remindersActiveMax: number;
  pantryItemsMax: number;
  consumeStockAfterCook: boolean;
  /** §9.6 Sharing, Memory & Language */
  shareLinksActiveMax: number;
  cookTogether: boolean;
  vaultEncryption: boolean;
  memoryRetentionDays: number; // -1 = full history
  aiVoiceLocales: string[];
  ingredientLocalization: boolean;
  /** §9.8 New Features (new_features.md NF1–NF8, B1–B2) */
  /** NF1 — synced "cook with the video" playback in partner sessions. */
  videoSync: boolean;
  /** NF2 — heirloom ("Grandma mode") recordings per month; -1 = unlimited*. */
  heirloomRecordingsPerMonth: number;
  /** NF3 — savings receipt PDF + >3-month history (card itself is free). */
  savingsPdfExport: boolean;
  /** NF4 — raw per-recipe technique stats from session history. */
  cookingIqStats: boolean;
  /** NF4 — AI-generated technique insights (Flash-Lite pass over stats). */
  cookingIqInsights: boolean;
  /** NF5 — community substitution graph lookups per day; -1 = unlimited*. */
  substitutionLookupsPerDay: number;
  /** NF5 — contribute substitutions back to the community graph. */
  substitutionContribute: boolean;
  /** NF7 — health-guardian household profiles cap; -1 = unlimited. */
  dietaryProfilesMax: number;
  /** NF7 — live voice enforcement of profiles inside partner sessions. */
  healthGuardianLive: boolean;
  /** B1 — cloud-kitchen consistency dashboard (per-cook/dish compliance). */
  complianceDashboard: boolean;
  /** B2 — dish costing + ops exports. */
  dishCosting: boolean;
  /** §9.7 Workspaces & Administration */
  canCreateWorkspace: boolean;
  homeWorkspaceMembers: number;
  seatsPerWorkspace: number;
  auditRetentionDays: number; // 0 = none
  roles: 'basic' | 'full' | 'custom';
}

export const PLANS: Record<PlanTier, PlanEntitlements> = {
  free: {
    socialImportsPerMonth: 10,
    voiceNotesPerMonth: 5,
    pdfExport: false,
    offlineView: true,
    discoveryMsgsPerDay: 15,
    chatRetentionDays: 7,
    citations: true,
    // 2026-10-23 tier ladder. Free drops 30 → 5: at ~₹1.30/min, 30 free
    // minutes was ₹39/month/user of pure cost; five still lets a cook SEE the
    // partner work. The vision trial is not a second allowance — it is the
    // first FREE_VISION_TRIAL_MINUTES of these five (see partnerCost.ts).
    partnerMinutesPerMonth: 5,
    visionMode: 'trial',
    subtitles: true,
    taskListAutoComplete: true,
    substitutionReplan: false,
    ownRecipeIntelligence: false,
    sessionSummaryToMemory: false,
    minutePacks: true,
    agentCaps: { nutrition: 3 },
    shoppingDraftsPerMonth: 0,
    autoBuy: false,
    calendarWindowDays: 7,
    remindersActiveMax: 3,
    pantryItemsMax: 40,
    consumeStockAfterCook: false,
    shareLinksActiveMax: 3,
    cookTogether: false,
    vaultEncryption: false,
    memoryRetentionDays: 30,
    aiVoiceLocales: ['en', 'hi'],
    ingredientLocalization: true,
    // §9.8 — new_features.md gates
    videoSync: false,
    heirloomRecordingsPerMonth: 1,
    savingsPdfExport: false,
    cookingIqStats: false,
    cookingIqInsights: false,
    substitutionLookupsPerDay: 10,
    substitutionContribute: false,
    dietaryProfilesMax: 1,
    healthGuardianLive: false,
    complianceDashboard: false,
    dishCosting: false,
    canCreateWorkspace: false,
    homeWorkspaceMembers: 0,
    seatsPerWorkspace: 0,
    auditRetentionDays: 0,
    roles: 'basic',
  },
  pro: {
    socialImportsPerMonth: -1,
    voiceNotesPerMonth: 60,
    pdfExport: true,
    offlineView: true,
    discoveryMsgsPerDay: 100,
    chatRetentionDays: 365,
    citations: true,
    partnerMinutesPerMonth: 60,
    visionMode: 'limited',
    subtitles: true,
    taskListAutoComplete: true,
    substitutionReplan: true,
    ownRecipeIntelligence: false,
    sessionSummaryToMemory: true,
    minutePacks: true,
    agentCaps: { nutrition: 30, budget: -1, learning: -1, recipe_improvement: -1, shopping: 5, meal_plan_optimizer: 4 },
    shoppingDraftsPerMonth: 5,
    autoBuy: false,
    calendarWindowDays: 3650,
    remindersActiveMax: -1,
    pantryItemsMax: 300,
    consumeStockAfterCook: true,
    shareLinksActiveMax: -1,
    cookTogether: true,
    vaultEncryption: true,
    memoryRetentionDays: 730,
    aiVoiceLocales: [...ALL_VOICE_LOCALES],
    ingredientLocalization: true,
    // §9.8
    videoSync: true,
    heirloomRecordingsPerMonth: 5,
    savingsPdfExport: true,
    cookingIqStats: true,
    cookingIqInsights: false,
    substitutionLookupsPerDay: -1,
    substitutionContribute: true,
    dietaryProfilesMax: 5,
    healthGuardianLive: false,
    complianceDashboard: false,
    dishCosting: false,
    canCreateWorkspace: true,
    homeWorkspaceMembers: 2,
    seatsPerWorkspace: 2,
    auditRetentionDays: 0,
    roles: 'basic',
  },
  ai_pro_plus: {
    socialImportsPerMonth: -1,
    voiceNotesPerMonth: -1,
    pdfExport: true,
    offlineView: true,
    discoveryMsgsPerDay: -1,
    chatRetentionDays: -1,
    citations: true,
    partnerMinutesPerMonth: 250,
    visionMode: 'full',
    subtitles: true,
    taskListAutoComplete: true,
    substitutionReplan: true,
    ownRecipeIntelligence: true,
    sessionSummaryToMemory: true,
    minutePacks: true,
    agentCaps: {
      nutrition: -1,
      budget: -1,
      learning: -1,
      recipe_improvement: -1,
      event_planning: -1,
      shopping: -1,
      kitchen_management: -1,
      meal_plan_optimizer: -1,
    },
    shoppingDraftsPerMonth: -1,
    autoBuy: true,
    calendarWindowDays: 3650,
    remindersActiveMax: -1,
    pantryItemsMax: 1000,
    consumeStockAfterCook: true,
    shareLinksActiveMax: -1,
    cookTogether: true,
    vaultEncryption: true,
    memoryRetentionDays: -1,
    aiVoiceLocales: [...ALL_VOICE_LOCALES],
    ingredientLocalization: true,
    // §9.8
    videoSync: true,
    heirloomRecordingsPerMonth: -1,
    savingsPdfExport: true,
    cookingIqStats: true,
    cookingIqInsights: true,
    substitutionLookupsPerDay: -1,
    substitutionContribute: true,
    dietaryProfilesMax: 20,
    healthGuardianLive: true,
    complianceDashboard: false,
    dishCosting: false,
    canCreateWorkspace: true,
    homeWorkspaceMembers: 5,
    seatsPerWorkspace: 5,
    auditRetentionDays: 0,
    roles: 'basic',
  },
  team: {
    socialImportsPerMonth: -1,
    voiceNotesPerMonth: -1,
    pdfExport: true,
    offlineView: true,
    discoveryMsgsPerDay: -1,
    chatRetentionDays: -1,
    citations: true,
    // Per SEAT, pooled across the workspace (100/seat — was 300).
    partnerMinutesPerMonth: 100,
    visionMode: 'full',
    subtitles: true,
    taskListAutoComplete: true,
    substitutionReplan: true,
    ownRecipeIntelligence: true,
    sessionSummaryToMemory: true,
    minutePacks: true,
    agentCaps: {
      nutrition: -1,
      budget: -1,
      learning: -1,
      recipe_improvement: -1,
      event_planning: -1,
      shopping: -1,
      kitchen_management: -1,
      meal_plan_optimizer: -1,
    },
    shoppingDraftsPerMonth: -1,
    autoBuy: true,
    calendarWindowDays: 3650,
    remindersActiveMax: -1,
    pantryItemsMax: -1,
    consumeStockAfterCook: true,
    shareLinksActiveMax: -1,
    cookTogether: true,
    vaultEncryption: true,
    memoryRetentionDays: -1,
    aiVoiceLocales: [...ALL_VOICE_LOCALES],
    ingredientLocalization: true,
    // §9.8
    videoSync: true,
    heirloomRecordingsPerMonth: -1,
    savingsPdfExport: true,
    cookingIqStats: true,
    cookingIqInsights: true,
    substitutionLookupsPerDay: -1,
    substitutionContribute: true,
    dietaryProfilesMax: 50,
    healthGuardianLive: true,
    complianceDashboard: true,
    dishCosting: true,
    canCreateWorkspace: true,
    homeWorkspaceMembers: -1,
    seatsPerWorkspace: 10,
    auditRetentionDays: 30,
    roles: 'full',
  },
  enterprise: {
    socialImportsPerMonth: -1,
    voiceNotesPerMonth: -1,
    pdfExport: true,
    offlineView: true,
    discoveryMsgsPerDay: -1,
    chatRetentionDays: -1,
    citations: true,
    partnerMinutesPerMonth: -1,
    visionMode: 'full',
    subtitles: true,
    taskListAutoComplete: true,
    substitutionReplan: true,
    ownRecipeIntelligence: true,
    sessionSummaryToMemory: true,
    minutePacks: true,
    agentCaps: {
      nutrition: -1,
      budget: -1,
      learning: -1,
      recipe_improvement: -1,
      event_planning: -1,
      shopping: -1,
      kitchen_management: -1,
      meal_plan_optimizer: -1,
    },
    shoppingDraftsPerMonth: -1,
    autoBuy: true,
    calendarWindowDays: 3650,
    remindersActiveMax: -1,
    pantryItemsMax: -1,
    consumeStockAfterCook: true,
    shareLinksActiveMax: -1,
    cookTogether: true,
    vaultEncryption: true,
    memoryRetentionDays: -1,
    aiVoiceLocales: [...ALL_VOICE_LOCALES],
    ingredientLocalization: true,
    // §9.8
    videoSync: true,
    heirloomRecordingsPerMonth: -1,
    savingsPdfExport: true,
    cookingIqStats: true,
    cookingIqInsights: true,
    substitutionLookupsPerDay: -1,
    substitutionContribute: true,
    dietaryProfilesMax: -1,
    healthGuardianLive: true,
    complianceDashboard: true,
    dishCosting: true,
    canCreateWorkspace: true,
    homeWorkspaceMembers: -1,
    seatsPerWorkspace: -1,
    auditRetentionDays: 2555,
    roles: 'custom',
  },
};

/** PRD §9 "Unlimited*" fair-use soft caps (published in T&C). */
export const FAIR_USE_CAPS = {
  proSocialImportsPerMonth: 300,
  aiProPlusChatMsgsPerDay: 1000,
  aiProPlusVoiceNotesPerMonth: 300,
  teamPantryItemsPerWorkspace: 10000,
} as const;