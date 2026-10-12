// Drizzle script: insert the 5 plan tier rows into `plans` so the entitlement
// matrix is reproducible. Idempotent — ON CONFLICT DO NOTHING. Run after
// `pnpm db:migrate`.
//
// Usage: pnpm --filter @choply/db exec tsx scripts/seed-plans.ts
import { plans } from '../packages/db/src/schema/billing';
import { db } from '../packages/db/src/client';

const ROWS = [
  {
    tier: 'free',
    monthlyMinor: 0,
    yearlyMinor: 0,
    entitlements: {
      socialImportsPerMonth: 10,
      voiceNotesPerMonth: 5,
      partnerMinutesPerMonth: 30,
      agentRunsPerMonth: 3,
      discoveryMsgsPerDay: 15,
      pantryItems: 40,
      shareLinks: 3,
      reminders: 3,
      visionMode: 'none',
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
      partnerMinutesPerMonth: 180,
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
    monthlyMinor: 69900,
    yearlyMinor: 599900,
    entitlements: {
      socialImportsPerMonth: -1,
      voiceNotesPerMonth: -1,
      partnerMinutesPerMonth: 1000,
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
      partnerMinutesPerMonth: 300,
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

const d = db();
let inserted = 0;
for (const r of ROWS) {
  await d.insert(plans).values(r as never).onConflictDoNothing({ target: plans.tier });
  inserted++;
}
console.log(`OK: ${inserted} plan rows upserted.`);
process.exit(0);
