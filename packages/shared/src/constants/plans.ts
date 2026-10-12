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
    partnerMinutesPerMonth: 30,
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
    partnerMinutesPerMonth: 180,
    visionMode: 'limited',
    subtitles: true,
    taskListAutoComplete: true,
    substitutionReplan: true,
    ownRecipeIntelligence: false,
    sessionSummaryToMemory: true,
    minutePacks: true,
    agentCaps: { nutrition: 30, budget: -1, learning: -1, recipe_improvement: -1, shopping: 5 },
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
    partnerMinutesPerMonth: 1000,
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
    partnerMinutesPerMonth: 300,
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