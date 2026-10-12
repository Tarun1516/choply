// Technical limits — docs/06-API-Specification.md §1.1 and PRD F1 edge cases.
export const LIMITS = {
  maxJsonBodyBytes: 1_000_000, // 1 MB
  maxMultipartBytes: 100_000_000, // 100 MB (voice)
  maxVideoMinutes: 60, // FR-1 edge: reject >60-min videos
  maxAudioMinutes: 10, // voice notes
  maxCursorLimit: 100,
  defaultCursorLimit: 25,
  idempotencyKeyTtlHours: 24,
  inviteTtlDays: 7,
  shareLinkTokenBytes: 16, // 128-bit opaque token
  maxRedirects: 5,
  fetchTimeoutMs: 20_000,
  fetchMaxBytes: 100_000_000,
  partnerSessionHardCapHours: 4,
  geminiResumptionTokenTtlHours: 2,
  visionFps: 1,
  visionDiffIntervalMs: 30_000,
  contextCompressIntervalMs: 5 * 60_000,
  websocketRotationMs: 9 * 60_000,
  autoEndGraceMs: 30_000,
  maxAgentToolCalls: 25,
  maxAgentWallClockMs: 90_000,
  maxAgentCostInr: 8,
  autobuyMaxTxnMinor: 1_500_000, // ₹15,000 UPI Autopay cap
  autobuyDefaultTxnMinor: 200_000, // ₹2,000 default
  priceDriftReconfirmPct: 10,
  workspaceSearchRatePerDay: 30,
  joinRequestsPendingMax: 5,
  joinRequestsPerDay: 10, // anti-spam: max join requests a user may send per 24h
  invitesPerWorkspacePerDay: 20,
  invitesPerSenderPerHour: 5,
  // ── Full-completion constants (CONTEXT + docs/09) ──
  cookAlongInteractiveMin: 8, // CONTEXT §Community interactive room cap
  cookAlongInteractiveMax: 12,
  maxRecurrenceOccurrences: 180, // materialization bound for RRULE expansion
  sessionSummaryMaxSubstitutionsLogged: 50,
} as const;

/**
 * Named plan-tier and feature limits used across packages.
 * These names are stable contracts — do not rename without a migration.
 */
export const MAX_FREE_DAILY_MSGS = 15;
export const MAX_PRO_DAILY_MSGS = 100;
export const MAX_PRO_PLUS_DAILY_MSGS = -1; // -1 == unlimited
export const MAX_PRO_RECIPE_BOOKMARK_PER_MONTH = 50;
export const MAX_FREE_RECIPE_BOOKMARK_PER_MONTH = 10;
export const MAX_AUTOBUY_TXN_HARD_CAP_MINOR = 1_500_000; // ₹15,000
export const RATE_LIMIT_BURST = 30; // per minute
export const RATE_LIMIT_HOUR = 1000; // per hour
export const COOK_TOGETHER_MAX_PARTICIPANTS = 5;
export const WORKSPACE_DEFAULT_SEATS = 10; // Team plan
export const WORKSPACE_HOME_SEATS = 2; // Pro+
export const WORKSPACE_TEAM_PLUS_SEATS = 5;
export const INGESTION_P95_SECONDS = 60;
export const PARTNER_VOICE_P50_MS = 1200;
export const COLD_START_P50_MS = 2500;
export const LIBRARY_SEARCH_P95_MS = 300;
export const RECIPE_FINGERPRINT_LENGTH = 64;