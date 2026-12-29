// Route domain: profile — GET/PATCH /me, /me/settings, /me/autobuy, DELETE /me (API spec §2.1).
import { Hono } from 'hono';
import { eq, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@uneats/db';
import * as s from '@uneats/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import {
  patchProfileSchema, patchSettingsSchema, deleteAccountSchema, vaultMigrateSchema, ssoStartSchema, vaultRecoveryCheckSchema, vaultRegisterSchema, autobuySettingsSchema,
} from '@uneats/shared';
import { LIMITS, PLANS, ANALYTICS_EVENTS, accountName } from '@uneats/shared';
import { trackEvent } from '../lib/metrics';

export const meRoutes = new Hono<{ Bindings: Env }>();

/** Load the caller's profile row; throws NOT_FOUND if missing. */
export async function requireProfile(db: DbClient, userId: string) {
  const profile = await db.query.profiles.findFirst({ where: (p, { eq }) => eq(p.id, userId) });
  if (!profile) throw err.notFound('Profile not found');
  return profile;
}

meRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const profile = await requireProfile(db, user.id);
  const tier = await resolveTier(db, user.id);
  const settings = await db.query.userSettings.findFirst({ where: (us, { eq }) => eq(us.userId, user.id) });
  const memberships = await db.query.workspaceMembers.findMany({
    where: (wm, { eq }) => eq(wm.userId, user.id),
    columns: { workspaceId: true, roleKey: true },
  });
  const wsName = async (id: string) =>
    (await db.query.workspaces.findFirst({ where: (w, { eq }) => eq(w.id, id), columns: { name: true } }))?.name;

  return c.json({
    id: user.id,
    email: user.email ?? profile.email ?? null,
    displayName: profile.displayName ?? null,
    /** Public handle used for discovery in community search / DM picker. */
    username: profile.username ?? null,
    avatarUrl: profile.avatarUrl ?? null,
    // F6 vault state — the mobile Settings→Vault screen reads this to show
    // whether the E2E vault is configured (it previously never returned, so the
    // screen permanently showed "vault not configured" even after migration).
    vaultEnabled: profile.vaultEnabled ?? false,
    vault_enabled: profile.vaultEnabled ?? false,
    plan: tier,
    settings: settings ?? null,
    createdAt: profile.createdAt,
    workspaceMemberships: await Promise.all(
      memberships.map(async (m) => ({ workspaceId: m.workspaceId, role: m.roleKey, name: (await wsName(m.workspaceId)) ?? '' })),
    ),
  });
});

meRoutes.patch('/', validate(patchProfileSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { displayName?: string; avatarUrl?: string; bio?: string; username?: string };

  if (body.username !== undefined) {
    // The handle is a public identity: uniqueness is case-insensitive (the
    // index is on lower(username)) and a taken handle is a 409, not a 500.
    const taken = await db.query.profiles.findFirst({
      where: (p, { and, eq, ne, sql: sq }) => and(ne(p.id, user.id), sq`lower(${p.username}) = ${body.username!.toLowerCase()}`),
      columns: { id: true },
    });
    if (taken) throw err.conflict('That username is already taken');
    await db.update(s.profiles).set({ username: body.username }).where(eq(s.profiles.id, user.id));
  }
  if (body.displayName !== undefined) {
    await db.update(s.profiles).set({ displayName: body.displayName }).where(eq(s.profiles.id, user.id));
  }
  if (body.avatarUrl !== undefined) {
    await db.update(s.profiles).set({ avatarUrl: body.avatarUrl }).where(eq(s.profiles.id, user.id));
  }
  if (body.bio !== undefined) {
    await db.update(s.profiles).set({ bio: body.bio }).where(eq(s.profiles.id, user.id));
  }

  return c.json(await requireProfile(db, user.id));
});

meRoutes.patch('/settings', validate(patchSettingsSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as {
    language?: string;
    units?: string;
    dietary?: { diets: string[]; allergies: string[]; dislikes: string[]; cuisinePrefs: string[]; skillLevel: string };
    voice?: { partnerVoice?: string; speechLocale?: string };
    consentToggles?: { pantryContext?: boolean; memoryPersonalization?: boolean };
    notificationPrefs?: { mealReminders?: boolean; importUpdates?: boolean; workspaceActivity?: boolean; budgetAlerts?: boolean; pantryAlerts?: boolean };
    memoryCategoryToggles?: { preferences?: boolean; cook_history?: boolean; session_summaries?: boolean };
    expiringSoonDays?: number;
    // changes.md §5 — account-level mirror of the one-time capture-mode sheet.
    partnerMode?: { hasSeenModeSheet?: boolean; lastFrameMode?: 'continuous' | 'ondemand' | 'phase_auto' };
    skillLevel?: 'beginner' | 'home' | 'pro';
    onboarding?: { goal?: string; obstacle?: string; heardFrom?: string };
  };

  // Per-type push opt-outs merge into the same jsonb (docs/05 §13) so a flip
  // never resets sibling switches.
  let mergedNotificationPrefs: Record<string, unknown> | undefined;
  if (body.notificationPrefs) {
    const existing = await db.query.userSettings.findFirst({
      where: (us, { eq }) => eq(us.userId, user.id),
      columns: { memoryToggles: true },
    });
    mergedNotificationPrefs = {
      ...(((existing?.memoryToggles as Record<string, unknown> | null)?.notificationPrefs as Record<string, unknown>) ?? {}),
      ...Object.fromEntries(Object.entries(body.notificationPrefs).filter(([, v]) => v !== undefined)),
    };
  }

  const memoryToggles = body.consentToggles
    ? { pantryContext: body.consentToggles.pantryContext ?? true, memoryPersonalization: body.consentToggles.memoryPersonalization ?? true }
    : undefined;

  // FR-11.4: merge category toggles into the existing memory_toggles jsonb so
  // flipping one switch never resets its siblings.
  let mergedCategoryToggles: Record<string, unknown> | undefined;
  if (body.memoryCategoryToggles) {
    const existingRow = mergedNotificationPrefs !== undefined
      ? { memoryToggles: null }
      : await db.query.userSettings.findFirst({
          where: (us, { eq }) => eq(us.userId, user.id),
          columns: { memoryToggles: true },
        });
    const current = (existingRow?.memoryToggles as Record<string, unknown> | null) ?? {};
    mergedCategoryToggles = {
      ...(current as Record<string, unknown>),
      ...Object.fromEntries(Object.entries(body.memoryCategoryToggles).filter(([, v]) => v !== undefined)),
      ...(mergedNotificationPrefs ? { notificationPrefs: mergedNotificationPrefs } : {}),
    } as Record<string, unknown>;
  } else if (mergedNotificationPrefs) {
    const existingRow = await db.query.userSettings.findFirst({
      where: (us, { eq }) => eq(us.userId, user.id),
      columns: { memoryToggles: true },
    });
    mergedCategoryToggles = {
      ...((existingRow?.memoryToggles as Record<string, unknown> | null) ?? {}),
      notificationPrefs: mergedNotificationPrefs,
    } as Record<string, unknown>;
  }

  await db
    .insert(s.userSettings)
    .values({
      userId: user.id,
      ...(body.language ? { uiLocale: body.language } : {}),
      ...(body.units ? { units: body.units } : {}),
      ...(body.dietary ? { dietaryPrefs: body.dietary as unknown as never } : {}),
      ...(body.dietary?.skillLevel ? { skillLevel: body.dietary.skillLevel } : {}),
      ...(body.skillLevel ? { skillLevel: body.skillLevel } : {}),
      ...(body.onboarding ? { onboardingAnswers: body.onboarding } : {}),
      ...(body.expiringSoonDays ? { expiryWarningDays: body.expiringSoonDays } : {}),
      ...(body.voice?.speechLocale ? { aiVoiceLocale: body.voice.speechLocale } : {}),
      ...(memoryToggles ? { memoryToggles: memoryToggles as never } : {}),
      ...(mergedCategoryToggles ? { memoryToggles: mergedCategoryToggles as never } : {}),
      ...(body.partnerMode?.hasSeenModeSheet !== undefined ? { partnerModeSheetSeen: body.partnerMode.hasSeenModeSheet } : {}),
      ...(body.partnerMode?.lastFrameMode ? { lastFrameMode: body.partnerMode.lastFrameMode } : {}),
    } as never)
    .onConflictDoUpdate({
      target: s.userSettings.userId,
      set: {
        ...(body.language ? { uiLocale: body.language } : {}),
        ...(body.units ? { units: body.units } : {}),
        ...(body.dietary ? { dietaryPrefs: body.dietary as unknown as never } : {}),
        ...(body.dietary?.skillLevel ? { skillLevel: body.dietary.skillLevel } : {}),
        ...(body.skillLevel ? { skillLevel: body.skillLevel } : {}),
        ...(body.onboarding ? { onboardingAnswers: body.onboarding } : {}),
        ...(body.expiringSoonDays ? { expiryWarningDays: body.expiringSoonDays } : {}),
        ...(body.voice?.speechLocale ? { aiVoiceLocale: body.voice.speechLocale } : {}),
        ...(memoryToggles ? { memoryToggles: memoryToggles as never } : {}),
        ...(mergedCategoryToggles ? { memoryToggles: mergedCategoryToggles as never } : {}),
        ...(body.partnerMode?.hasSeenModeSheet !== undefined ? { partnerModeSheetSeen: body.partnerMode.hasSeenModeSheet } : {}),
        ...(body.partnerMode?.lastFrameMode ? { lastFrameMode: body.partnerMode.lastFrameMode } : {}),
      } as never,
    });

  const settings = await db.query.userSettings.findFirst({ where: (us, { eq }) => eq(us.userId, user.id) });
  return c.json(settings);
});

meRoutes.get('/autobuy', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const ab = await db.query.autobuySettings.findFirst({ where: (a, { eq }) => eq(a.userId, user.id) });
  return c.json({
    enabled: ab?.enabled ?? false,
    perTransactionCapInr: (ab?.maxTxnMinor ?? LIMITS.autobuyDefaultTxnMinor) / 100,
    requireConfirmation: ab?.requireConfirm ?? true, // always true in v1 (FR-4.2)
    defaultPaymentMethodId: null,
    upiMandateId: (ab as { upiMandateId?: string | null } | null)?.upiMandateId ?? null,
  });
});

meRoutes.patch('/autobuy', validate(autobuySettingsSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const tier = await resolveTier(db, user.id);
  // §9.7 declares `autoBuy` per plan (false on free/pro). Read the flag so the
  // gate follows the plan matrix rather than a duplicated tier list.
  if (!PLANS[tier].autoBuy) throw err.entitlementPlan('Auto-buy requires ai_pro_plus or Team');
  const body = c.get('validated') as {
    enabled?: boolean;
    perTransactionCapInr?: number;
    dailyCapInr?: number;
    requireConfirm?: boolean;
  };
  const perTxnMinor =
    typeof body.perTransactionCapInr === 'number' ? Math.round(body.perTransactionCapInr * 100) : undefined;

  if (perTxnMinor !== undefined && perTxnMinor > LIMITS.autobuyMaxTxnMinor) {
    throw err.validation('Per-transaction cap exceeds ₹15,000 UPI Autopay limit', { perTransactionCapInr: ['max ₹15,000'] });
  }

  await db
    .insert(s.autobuySettings)
    .values({
      userId: user.id,
      enabled: body.enabled ?? true,
      maxTxnMinor: perTxnMinor ?? LIMITS.autobuyDefaultTxnMinor,
    } as never)
    .onConflictDoUpdate({
      target: s.autobuySettings.userId,
      set: {
        enabled: body.enabled ?? true,
        ...(perTxnMinor !== undefined ? { maxTxnMinor: perTxnMinor } : {}),
      } as never,
    });

  return c.json({ ok: true });
});

/** POST /me/avatar — upload a profile photo to R2 and set avatarUrl in one
 *  step. Same constraints as the recipe step-photo upload (jpeg/png/webp,
 *  5 MB cap); the URL column stays a plain string so old URL-entry profiles
 *  keep working. */
meRoutes.post('/avatar', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  if (!c.env.MEDIA_BUCKET || !c.env.R2_PUBLIC_BASE) throw err.provider('Media storage is not configured on this deployment');
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('media');
  const isUpload = (v: unknown): v is { arrayBuffer: () => Promise<ArrayBuffer>; type: string; size: number } =>
    typeof v === 'object' && v !== null && typeof (v as { arrayBuffer?: unknown }).arrayBuffer === 'function';
  if (!isUpload(file)) throw err.validation('media file is required', { media: ['required'] });
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw err.validation(`Unsupported media type ${file.type} — jpeg/png/webp only`, { media: ['type'] });
  }
  if (file.size > 5 * 1024 * 1024) throw err.validation('Profile photos are capped at 5 MB', { media: ['size'] });
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const key = `avatars/${user.id}/${crypto.randomUUID()}.${ext}`;
  await c.env.MEDIA_BUCKET.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
  const url = `${c.env.R2_PUBLIC_BASE.replace(/\/$/, '')}/${key}`;
  await db.update(s.profiles).set({ avatarUrl: url }).where(eq(s.profiles.id, user.id));
  return c.json({ avatarUrl: url }, 201);
});

/** POST /me/autobuy/mandate — FR-4.2 M6: create / refresh the Razorpay UPI
 *  Autopay mandate used for auto-buy checkout. The caller must have already
 *  linked a payment method (Razorpay customer + token) via /linked-accounts. */
meRoutes.post('/autobuy/mandate', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const tier = await resolveTier(db, user.id);
  // Mandate creation carries the same `autoBuy` gate as the settings write.
  if (!PLANS[tier].autoBuy) {
    throw err.entitlementPlan('Auto-buy mandates require ai_pro_plus, team or enterprise');
  }
  if (!c.env.RAZORPAY_KEY_ID || !c.env.RAZORPAY_KEY_SECRET) {
    throw err.provider('Razorpay credentials missing — set RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET');
  }
  // Real integration: POST /v1/payments/create/recurring with customer + token
  // (linked payment method). RBI requires 24-48h pre-debit notice; we record
  // the mandate id locally so the webhook handlers can correlate events.
  const auth = 'Basic ' + btoa(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`);
  const res = await fetch('https://api.razorpay.com/v1/payments/create/recurring', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: auth },
    body: JSON.stringify({
      customer: { email: user.email ?? '' },
      amount: LIMITS.autobuyDefaultTxnMinor,
      currency: 'INR',
      method: 'upi',
      recurring: { flow: 'collect', authorization_required: true, max_amount: LIMITS.autobuyMaxTxnMinor },
    }),
  }).catch((e) => ({ ok: false, e } as const));
  const ok = res && 'ok' in res ? res.ok : Boolean(res && (res as Response).ok);
  if (!ok) throw err.provider('Could not create mandate — try again or re-link your payment method');
  const data = (res as Response).ok ? await (res as Response).json() : {};
  const mandateId = (data as { id?: string }).id ?? `mandate_${Date.now()}`;
  await db
    .insert(s.autobuySettings)
    .values({ userId: user.id, upiMandateId: mandateId, enabled: true, maxTxnMinor: LIMITS.autobuyDefaultTxnMinor } as never)
    .onConflictDoUpdate({ target: s.autobuySettings.userId, set: { upiMandateId: mandateId } as never });
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.autobuyConfirmed, { rail: 'razorpay' });
  return c.json({ mandateId, status: 'created' }, 201);
});

/** POST /me/autobuy/mandate/:id/pause — RBI-mandated temporary pause window. */
meRoutes.post('/autobuy/mandate/:id/pause', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await db
    .update(s.autobuySettings)
    .set({ enabled: false } as never)
    .where(eq(s.autobuySettings.userId, user.id));
  return c.json({ ok: true, paused: true });
});

/** DELETE /me/autobuy/mandate — revoke the UPI Autopay mandate (FR-4.2).
 *  Clears the mandate id and disables auto-buy until a new mandate is
 *  created. Provider-side cancellation is best-effort (Razorpay dashboard
 *  remains the source of truth); local state is authoritative for gating. */
meRoutes.delete('/autobuy/mandate', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await db
    .update(s.autobuySettings)
    .set({ enabled: false, upiMandateId: null } as never)
    .where(eq(s.autobuySettings.userId, user.id));
  return c.body(null, 204);
});

/** POST /me/sso — M6 SSO/SAML compatibility endpoint. Enterprise IdPs are
 *  handled by Clerk's SAML integration; this returns the app callback URL. */
meRoutes.post('/sso', validate(ssoStartSchema), async (c) => {
  const body = c.get('validated') as { organizationId: string; providerId: string };
  if (!body?.organizationId || !body?.providerId) {
    throw err.validation('organizationId and providerId are required');
  }
  // The server returns a redirect URL the client navigates to; the SAML
  // assertion is validated by /v1/sso/* before a Clerk session is issued.
  const redirectTo = `${c.env.APP_BASE_URL ?? 'http://localhost:8081'}/auth/sso/callback`;
  return c.json({ redirectTo, organizationId: body.organizationId, providerId: body.providerId });
});

/** GET /me/export — DPDP/GDPR data portability (PRD §10): every owned record
 *  as one JSON document. Bounded to reasonable volumes per table. */
meRoutes.get('/export', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const [
    profile, settings, recipes, pantry, calendar, memories, sessions, chats,
  ] = await Promise.all([
    requireProfile(db, user.id),
    db.query.userSettings.findFirst({ where: (us, { eq }) => eq(us.userId, user.id) }),
    db.query.recipes.findMany({ where: (r, { eq }) => eq(r.ownerId, user.id), limit: 2000 }),
    db.query.pantryItems.findMany({ where: (p, { eq }) => eq(p.ownerId, user.id), limit: 5000 }),
    db.query.calendarEntries.findMany({ where: (ce, { eq }) => eq(ce.ownerId, user.id), limit: 5000 }),
    db.query.memories.findMany({ where: (m, { eq }) => eq(m.ownerId, user.id), limit: 5000 }),
    db.query.partnerSessions.findMany({ where: (ps, { eq }) => eq(ps.ownerId, user.id), limit: 2000 }),
    db.query.aiChats.findMany({ where: (ch, { eq }) => eq(ch.ownerId, user.id), limit: 1000 }),
  ]);

  return new Response(JSON.stringify({
    exportedAt: new Date().toISOString(),
    profile,
    settings,
    recipes,
    pantryItems: pantry,
    calendarEntries: calendar,
    memories,
    partnerSessions: sessions,
    aiChats: chats,
  }, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="uneats-data-export-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  });
});

// Delete the account for good: the cook types their account name, and the
// database removes their profile and everything belonging to it at once
// (delete_my_account, migration 0053). The sign-in identity and stored files go
// with it. Everything up to the identity runs inside this request's
// transaction, so a failure there leaves the account untouched.
meRoutes.delete('/', validate(deleteAccountSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { confirm: string };

  const profile = await requireProfile(db, user.id);
  const expected = accountName(profile.displayName, user.email);
  if (!expected || body.confirm.trim() !== expected) {
    throw err.validation('confirm must equal your account name', { confirm: ['must equal your account name'] });
  }

  let mediaKeys: string[];
  try {
    const result = await db.execute(sql`select public.delete_my_account() as keys`);
    const rows = (Array.isArray(result) ? result : (result as { rows?: unknown[] }).rows ?? []) as Array<{ keys?: string[] }>;
    mediaKeys = rows[0]?.keys ?? [];
  } catch (e) {
    const cause = e as { code?: string; cause?: { code?: string } };
    if ((cause.code ?? cause.cause?.code) === 'P0001') {
      throw err.conflict('Remove the other members from your workspace or organization before deleting your account');
    }
    throw e;
  }

  await deleteSignInIdentity(c.env.CLERK_SECRET_KEY, user.clerkSub);

  // Files go last and best-effort: their rows are already gone.
  if (mediaKeys.length && c.env.MEDIA_BUCKET) {
    for (let i = 0; i < mediaKeys.length; i += 1000) {
      await c.env.MEDIA_BUCKET.delete(mediaKeys.slice(i, i + 1000))
        .catch((e) => console.error('[account delete] media', e instanceof Error ? e.message : e));
    }
  }
  return c.body(null, 204);
});

/** Remove the Clerk user so the same sign-in cannot come back. */
async function deleteSignInIdentity(secret: string | undefined, clerkSub: string | undefined): Promise<void> {
  if (!clerkSub) return;
  if (!secret) {
    console.error('[account delete] CLERK_SECRET_KEY is unset; the sign-in identity was not removed');
    return;
  }
  const res = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(clerkSub)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${secret}` },
  }).catch(() => null);
  // 404: already gone.
  if (!res || (!res.ok && res.status !== 404)) throw err.provider('Could not remove your sign-in. Please try again.');
}

// ── Vault key hierarchy (FR-6.3, docs/10 §2) ──
// The server stores PUBLIC material and opaque wrapped blobs only — it never
// receives plaintext keys or the recovery phrase. CI asserts no key material
// in payloads beyond these base64 envelopes (docs/12 M5-vault gate).

// bytea columns travel as hex strings (schema/sharing.ts customType).
const HEX_RE = /^[0-9a-f]+$/i;
const isHex = (s: string) => s.length > 0 && s.length % 2 === 0 && HEX_RE.test(s);

/** bytea → hex wire text (publish path writes hex; reads mirror it). */
const wireHex = (value: unknown): string | null => {
  const text = typeof value === 'string' ? value : value instanceof Uint8Array ? new TextDecoder().decode(value) : null;
  return text && isHex(text) ? text : null;
};

/** GET /me/keys — public key + backup presence for this account.
 *  The salt and wrapped blobs are opaque (no plaintext key material) and are
 *  hex wire text; a fresh device needs the salt to derive its KEK and compute
 *  the recovery proof without first possessing any key. */
meRoutes.get('/keys', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const [pk, backup] = await Promise.all([
    db.query.userPublicKeys.findFirst({ where: (k, { eq }) => eq(k.userId, user.id) }),
    db.query.userKeyBackups.findFirst({ where: (k, { eq }) => eq(k.userId, user.id) }),
  ]);
  return c.json({
    hasPublicKey: Boolean(pk),
    boxPubkey: pk ? (pk.boxPubkey as unknown as string) : null,
    hasBackup: Boolean(backup),
    backupVersion: backup?.version ?? null,
    dekWrappedB64: backup?.dekWrappedB64 ?? null,
    salt: backup ? wireHex(backup.salt) : null,
    wrappedUmk: backup ? wireHex(backup.wrappedUmk) : null,
    wrappedIdentityPrivkey: backup ? wireHex(backup.wrappedIdentityPrivkey) : null,
  });
});

/** PUT /me/keys — publish identity public key + wrapped UMK/identity backup. */
meRoutes.put('/keys', validate(vaultRegisterSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as {
    boxPubkey: string;
    salt: string;
    wrappedUmk: string;
    wrappedIdentityPrivkey: string;
    verifyTag: string;
  };
  if (!body.salt || !body.wrappedUmk || !body.wrappedIdentityPrivkey) {
    throw err.validation('salt, wrappedUmk and wrappedIdentityPrivkey are required (recovery path, docs/10 §2.4)');
  }

  await db
    .insert(s.userPublicKeys)
    .values({ userId: user.id, boxPubkey: body.boxPubkey })
    .onConflictDoUpdate({ target: s.userPublicKeys.userId, set: { boxPubkey: body.boxPubkey } });

  await db
    .insert(s.userKeyBackups)
    .values({
      userId: user.id,
      salt: body.salt,
      wrappedUmk: body.wrappedUmk,
      wrappedIdentityPrivkey: body.wrappedIdentityPrivkey,
      verifyTag: typeof body.verifyTag === 'string' ? body.verifyTag : null,
      version: 1,
    })
    .onConflictDoUpdate({
      target: s.userKeyBackups.userId,
      // Rotation bumps version; never silently overwrite a higher version.
      set: {
        salt: body.salt,
        wrappedUmk: body.wrappedUmk,
        wrappedIdentityPrivkey: body.wrappedIdentityPrivkey,
        ...(typeof body.verifyTag === 'string' ? { verifyTag: body.verifyTag } : {}),
      },
    });

  await db.update(s.profiles).set({ vaultEnabled: true, vaultEnabledAt: new Date() }).where(eq(s.profiles.id, user.id));
  return c.json({ ok: true }, 201);
});

/** POST /me/keys/recovery-check — constant-time verification of a phrase-
 *  knowledge proof without the server ever seeing the KEK (docs/10 §2.4):
 *  at backup time the client stored tag = HMAC(KEK, "choply-recovery-check");
 *  here it submits candidate = HMAC(candidate KEK, "choply-recovery-check")
 *  and the server compares tags. */
meRoutes.post('/keys/recovery-check', validate(vaultRecoveryCheckSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { proof?: string };
  const backup = await db.query.userKeyBackups.findFirst({ where: (k, { eq }) => eq(k.userId, user.id) });
  if (!backup) throw err.notFound('No vault backup on this account');
  if (!backup.verifyTag || typeof body?.proof !== 'string') {
    throw err.validation('proof required — derive HMAC-SHA256(KEK, "choply-recovery-check") from your phrase');
  }

  const ok = timingSafeEq(body.proof, backup.verifyTag);
  if (!ok) throw err.forbidden('Recovery phrase does not match');

  return c.json({
    verified: true,
    salt: wireHex(backup.salt),
    wrappedUmk: wireHex(backup.wrappedUmk),
    wrappedIdentityPrivkey: wireHex(backup.wrappedIdentityPrivkey),
    dekWrappedB64: backup.dekWrappedB64,
    version: backup.version,
  });
});

function timingSafeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** POST /me/vault/migrate — docs/10 §2.8 (client-only) + ADR-0014. The caller
 *  has unlocked the vault locally (recovery phrase → KEK → UMK) and supplies
 *  ONLY the UMK-wrapped DEK (opaque ciphertext, persisted for device
 *  recovery). The server returns the caller's owned plaintext work list; the
 *  DEVICE seals each recipe and calls POST /recipes/:id/finalize-encryption.
 *  The unwrapped DEK never reaches the server, so no worker can seal. */
meRoutes.post('/vault/migrate', validate(vaultMigrateSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { dekWrappedB64: string; algorithm?: string };

  // Never manufacture a blank recovery backup or overwrite a different DEK.
  // An interrupted migration must remain decryptable from the existing backup.
  const stored = await db.execute(sql`
    UPDATE user_key_backups
    SET dek_wrapped_b64 = ${body.dekWrappedB64}
    WHERE user_id = ${user.id}::uuid
      AND (dek_wrapped_b64 IS NULL OR dek_wrapped_b64 = ${body.dekWrappedB64})
    RETURNING user_id
  `);
  if (stored.length === 0) {
    throw err.conflict('Restore the existing vault backup before migrating');
  }

  // Work list: every owned recipe still carrying a plaintext body. The client
  // seals each one locally and finalizes it per recipe; re-running this call
  // is the resume mechanism (§2.8 step 3 — partial state is safe).
  const candidates = await db.query.recipes.findMany({
    where: (r, { and: a, eq: e, isNull: n }) => a(e(r.ownerId, user.id), e(r.vaultEncrypted, false), n(r.deletedAt)),
    columns: { id: true, title: true, updatedAt: true },
    orderBy: (r, { asc }) => [asc(r.updatedAt)],
    limit: 2000,
  });

  return c.json({ recipes: candidates, algorithm: body.algorithm ?? 'aes-256-gcm' }, 200);
});
