#!/usr/bin/env tsx
// CI guard: plans + pricing + error codes must never drift from the handbook.
// Fails the build if docs/01-PRD.md §8/§9 diverge from packages/shared constants.
// Run: pnpm --filter @choply/shared typecheck && tsx scripts/check-handbook-sync.ts

import { PRICING as PRICING_CONST, ADDONS } from '../packages/shared/src/constants/pricing';
import { PLANS } from '../packages/shared/src/constants/plans';
import { ERROR_CODES, ERROR_HTTP_STATUS } from '../packages/shared/src/constants/errorCodes';

// PRD §8 table (INR, yearly effective discount ~= 28% Pro, 28% AI Pro+, 23% Team)
const PRD_PRICING: Record<string, { monthlyInr: number; yearlyInr: number }> = {
  free: { monthlyInr: 0, yearlyInr: 0 },
  pro: { monthlyInr: 349, yearlyInr: 2999 },
  ai_pro_plus: { monthlyInr: 699, yearlyInr: 5999 },
  team: { monthlyInr: 2499, yearlyInr: 22999 },
  enterprise: { monthlyInr: -1, yearlyInr: -1 },
};

// PRD §8 add-on catalog (indicative INR).
const PRD_ADDONS: Record<string, number> = {
  partner_min_60: 99,
  partner_min_300: 399,
  extra_seat: 149,
  extra_workspace: 2499,
  priority_voice: 79,
};

// PRD §9 entitlement matrix — FULL coverage (was 7 spot-check cells).
// -1 = unlimited*/pooled/custom per the matrix footnotes.
const PRD_ENTITLEMENTS: Array<{ tier: keyof typeof PLANS; field: string; expected: unknown }> = [
  // §9.1 Recipes & Library
  { tier: 'free', field: 'socialImportsPerMonth', expected: 10 },
  { tier: 'pro', field: 'socialImportsPerMonth', expected: -1 },
  { tier: 'free', field: 'voiceNotesPerMonth', expected: 5 },
  { tier: 'pro', field: 'voiceNotesPerMonth', expected: 60 },
  // §9.2 AI Discovery
  { tier: 'free', field: 'discoveryMsgsPerDay', expected: 15 },
  { tier: 'pro', field: 'discoveryMsgsPerDay', expected: 100 },
  { tier: 'free', field: 'chatRetentionDays', expected: 7 },
  { tier: 'pro', field: 'chatRetentionDays', expected: 365 },
  // §9.3 Cooking Partner
  { tier: 'free', field: 'partnerMinutesPerMonth', expected: 30 },
  { tier: 'pro', field: 'partnerMinutesPerMonth', expected: 180 },
  { tier: 'ai_pro_plus', field: 'partnerMinutesPerMonth', expected: 1000 },
  { tier: 'team', field: 'partnerMinutesPerMonth', expected: 300 },
  // §9.4 Agents (caps; -1 = unlimited* fair-use)
  { tier: 'free', field: 'agentCaps', expected: { nutrition: 3 } },
  { tier: 'pro', field: 'shoppingDraftsPerMonth', expected: 5 },
  // §9.5 Calendar & Inventory
  { tier: 'free', field: 'remindersActiveMax', expected: 3 },
  { tier: 'free', field: 'pantryItemsMax', expected: 40 },
  { tier: 'pro', field: 'pantryItemsMax', expected: 300 },
  { tier: 'ai_pro_plus', field: 'pantryItemsMax', expected: 1000 },
  { tier: 'free', field: 'calendarWindowDays', expected: 7 },
  // §9.6 Sharing, Memory & Language
  { tier: 'free', field: 'shareLinksActiveMax', expected: 3 },
  { tier: 'free', field: 'memoryRetentionDays', expected: 30 },
  { tier: 'pro', field: 'memoryRetentionDays', expected: 730 },
  { tier: 'free', field: 'vaultEncryption', expected: false },
  { tier: 'pro', field: 'vaultEncryption', expected: true },
  { tier: 'pro', field: 'cookTogether', expected: true },
  { tier: 'free', field: 'cookTogether', expected: false },
  // §9.7 Workspaces & Administration
  { tier: 'pro', field: 'seatsPerWorkspace', expected: 2 },
  { tier: 'ai_pro_plus', field: 'seatsPerWorkspace', expected: 5 },
  { tier: 'team', field: 'seatsPerWorkspace', expected: 10 },
  { tier: 'team', field: 'auditRetentionDays', expected: 30 },
  { tier: 'enterprise', field: 'auditRetentionDays', expected: 2555 },
];

let ok = true;

for (const [tier, exp] of Object.entries(PRD_PRICING)) {
  const got = (PRICING_CONST as Record<string, { monthlyInr: number; yearlyInr: number }>)[tier];
  if (!got) { console.error(`✗ PRICING missing tier ${tier}`); ok = false; continue; }
  if (got.monthlyInr !== exp.monthlyInr || got.yearlyInr !== exp.yearlyInr) {
    console.error(`✗ PRICING drift tier=${tier} expected ${exp.monthlyInr}/${exp.yearlyInr} got ${got.monthlyInr}/${got.yearlyInr}`);
    ok = false;
  }
}

for (const [id, price] of Object.entries(PRD_ADDONS)) {
  const got = (ADDONS as Array<{ id: string; priceInr: number }>).find((a) => a.id === id)?.priceInr;
  if (got === undefined) { console.error(`✗ ADDON missing id=${id}`); ok = false; continue; }
  if (got !== price) {
    console.error(`✗ ADDON drift id=${id} expected=${price} got=${got}`);
    ok = false;
  }
}

const eqDeep = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
for (const { tier, field, expected } of PRD_ENTITLEMENTS) {
  const got = (PLANS[tier] as Record<string, unknown>)[field];
  if (!eqDeep(got, expected)) {
    console.error(`✗ PLANS drift tier=${tier} field=${field} expected=${JSON.stringify(expected)} got=${JSON.stringify(got)}`);
    ok = false;
  }
}

// Error codes must match docs/06 §1.9 — BOTH directions, parsed live from the
// handbook table itself (code + HTTP status), so the doc is the source of
// truth and drift is structurally impossible.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const docSrc = readFileSync(resolve(__dirname, '../docs/06-API-Specification.md'), 'utf8');
const sec = docSrc.split('### 1.9')[1]?.split('\n## ')[0] ?? '';
const DOC_ERROR_CODES: string[] = [];
const DOC_HTTP: Record<string, number> = {};
for (const line of sec.split('\n')) {
  // Rows look like: | `CODE` | 400 | meaning … |  or  | `A` / `B` | 410 | …
  const m = line.match(/^\|\s*`([A-Z_]+)`(?:\s*\/\s*`([A-Z_]+)`)?\s*\|\s*(\d{3})\s*\|/);
  if (!m) continue;
  const status = Number(m[3]);
  for (const code of [m[1], m[2]].filter(Boolean) as string[]) {
    DOC_ERROR_CODES.push(code);
    DOC_HTTP[code] = status;
  }
}
if (DOC_ERROR_CODES.length < 25) {
  console.error(`✗ could not parse §1.9 table from docs/06 (got ${DOC_ERROR_CODES.length} codes) — guard is broken`);
  process.exit(1);
}
for (const code of DOC_ERROR_CODES) {
  if (!(code in ERROR_CODES)) { console.error(`✗ ERROR_CODES missing ${code}`); ok = false; }
}
for (const code of Object.keys(ERROR_CODES)) {
  if (!DOC_ERROR_CODES.includes(code)) { console.error(`✗ docs/06 §1.9 missing documented code ${code}`); ok = false; }
}
for (const [code, status] of Object.entries(DOC_HTTP)) {
  if (ERROR_HTTP_STATUS[code as keyof typeof ERROR_HTTP_STATUS] !== status) {
    console.error(`✗ ERROR_HTTP_STATUS drift ${code}: docs=${status} constants=${ERROR_HTTP_STATUS[code as keyof typeof ERROR_HTTP_STATUS]}`);
    ok = false;
  }
}

if (ok) console.log('✓ handbook-sync: PRD §8/§9 (+add-ons) and API §1.9 match constants in both directions');
else { console.error('✗ handbook-sync failed — fix packages/shared/constants/* to match docs/'); process.exit(1); }
