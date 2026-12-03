// Drizzle script: insert the 5 plan tier rows into `plans` so the entitlement
// matrix is reproducible. Idempotent — ON CONFLICT DO NOTHING. Run after
// `pnpm db:migrate`.
//
// Usage: pnpm --filter @choply/db exec tsx scripts/seed-plans.ts
import { plans } from '../packages/db/src/schema/billing';
import { createDbClient } from '../packages/db/src/client';
import { parseEnv } from './parse-env';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROWS = [
  {
    tier: 'free',
    monthlyMinor: 0,
    yearlyMinor: 0,
    entitlements: {
      socialImportsPerMonth: 10,
      voiceNotesPerMonth: 5,
      partnerMinutesPerMonth: 5,
      agentRunsPerMonth: 3,
      discoveryMsgsPerDay: 15,
      pantryItems: 40,
      shareLinks: 3,
      reminders: 3,
      visionMode: 'trial',
      ownRecipeIntelligence: false,
      cookTogether: false,
      aiVoiceLocales: ['en', 'hi'],
    },
  },
  {
    tier: 'pro',
    monthlyMinor: 34900,
    yearlyMinor: 299900,
    entitlements: {
      socialImportsPerMonth: -1,
      voiceNotesPerMonth: 60,
      partnerMinutesPerMonth: 60,
      agentRunsPerMonth: 30,
      discoveryMsgsPerDay: 100,
      pantryItems: 300,
      shareLinks: -1,
      reminders: -1,
      visionMode: 'limited',
      ownRecipeIntelligence: false,
      cookTogether: true,
      aiVoiceLocales: ['en', 'hi', 'ta', 'te', 'bn', 'mr', 'kn', 'ml', 'gu', 'pa', 'es', 'fr', 'de', 'pt', 'ar', 'ja'],
    },
  },
  {
    tier: 'ai_pro_plus',
    monthlyMinor: 89900,
    yearlyMinor: 799900,
    entitlements: {
      socialImportsPerMonth: -1,
      voiceNotesPerMonth: -1,
      partnerMinutesPerMonth: 250,
      agentRunsPerMonth: -1,
      discoveryMsgsPerDay: -1,
      pantryItems: 1000,
      shareLinks: -1,
      reminders: -1,
      visionMode: 'full',
      ownRecipeIntelligence: true,
      cookTogether: true,
      aiVoiceLocales: ['en', 'hi', 'ta', 'te', 'bn', 'mr', 'kn', 'ml', 'gu', 'pa', 'es', 'fr', 'de', 'pt', 'ar', 'ja'],
    },
  },
  {
    tier: 'team',
    monthlyMinor: 249900,
    yearlyMinor: 2299900,
    entitlements: {
      socialImportsPerMonth: -1,
      voiceNotesPerMonth: -1,
      partnerMinutesPerMonth: 100,
      agentRunsPerMonth: -1,
      discoveryMsgsPerDay: -1,
      pantryItems: -1,
      shareLinks: -1,
      reminders: -1,
      visionMode: 'full',
      ownRecipeIntelligence: true,
      cookTogether: true,
      aiVoiceLocales: ['en', 'hi', 'ta', 'te', 'bn', 'mr', 'kn', 'ml', 'gu', 'pa', 'es', 'fr', 'de', 'pt', 'ar', 'ja'],
      seatsIncluded: 10,
    },
  },
  {
    tier: 'enterprise',
    monthlyMinor: 0,
    yearlyMinor: 0,
    entitlements: {
      custom: true,
      socialImportsPerMonth: -1,
      voiceNotesPerMonth: -1,
      partnerMinutesPerMonth: -1,
      agentRunsPerMonth: -1,
      discoveryMsgsPerDay: -1,
      pantryItems: -1,
      shareLinks: -1,
      reminders: -1,
      visionMode: 'full',
      ownRecipeIntelligence: true,
      cookTogether: true,
      aiVoiceLocales: ['en', 'hi', 'ta', 'te', 'bn', 'mr', 'kn', 'ml', 'gu', 'pa', 'es', 'fr', 'de', 'pt', 'ar', 'ja'],
      seatsIncluded: -1,
      auditRetentionDays: 2555,
    },
  },
];

// Scripts do not inherit the repo-root .env; read it the same way the local
// stack does, so `pnpm tsx scripts/seed-plans.ts` works from a clean shell.
const fromFile = (() => {
  try {
    return parseEnv(readFileSync(resolve(process.cwd(), '.env'), 'utf8')).DATABASE_URL ?? '';
  } catch {
    return '';
  }
})();
// Seeding writes rows the runtime role is not allowed to write (RLS denies
// INSERT on `plans` to everyone but the owner), so prefer the owner credential.
const ownerFile = (() => {
  try {
    return parseEnv(readFileSync(resolve(process.cwd(), '.env'), 'utf8')).DATABASE_URL_OWNER ?? '';
  } catch {
    return '';
  }
})();
const url = process.env.DATABASE_URL_OWNER?.trim() || ownerFile.trim() || process.env.DATABASE_URL?.trim() || fromFile.trim();
if (!url) {
  console.error('DATABASE_URL is empty: set it in the repo-root .env before seeding plans.');
  process.exit(1);
}
async function main(): Promise<void> {
  const d = createDbClient(url);
  let inserted = 0;
  for (const r of ROWS) {
    await d.insert(plans).values(r as never).onConflictDoNothing({ target: plans.tier });
    inserted++;
  }
  console.log(`OK: ${inserted} plan rows upserted.`);
}
main().then(
  () => process.exit(0),
  (e) => {
    console.error(`FAILED: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  },
);
