// Route domain: consent-gated connections to third-party grocery/food-delivery
// accounts (Zepto, Blinkit, Instamart, Swiggy, Zomato).
//
// The flow is deliberately three-step so a connection can never appear without
// a recorded, time-boxed user decision (DPDP/GDPR consent, docs/10 §5.2):
//
//   POST /connections/:provider/authorize  → asks; writes a provider_consents
//                                            row (granted = NULL) good for
//                                            10 minutes and returns the exact
//                                            sentence the user is agreeing to.
//   POST /connections/:provider/consent    → records the decision, and only on
//                                            `granted: true` seals a credential
//                                            and flips provider_connections.
//   POST /connections/:provider/sync       → adapter run; requires `connected`.
//   DELETE /connections/:provider          → revoke: wipes the sealed material,
//                                            keeps the consent audit trail, and
//                                            disables auto-buy.
//
// Credentials are ALWAYS sealed through lib/secrets (AES-256-GCM with
// LINKED_ACCOUNT_KEK); an unset KEK fails closed with PROVIDER_ERROR, exactly
// like the legacy /shopping/linked-accounts route.
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import type { Env } from '../env';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { providerConsentSchema } from '@choply/shared';

export const connectionsRoutes = new Hono<{ Bindings: Env }>();

/** Consent asks are short-lived: the user must answer the question they were
 *  actually shown, not one from an hour ago. */
const CONSENT_TTL_MS = 10 * 60_000;

export type ProviderId =
  | 'zepto' | 'blinkit' | 'instamart' | 'swiggy' | 'zomato'
  | 'bigbasket' | 'amazon' | 'flipkart';
export type ProviderCategory = 'quick_commerce' | 'food_delivery' | 'marketplace';

export interface ProviderScope {
  key: string;
  label: string;
  /** Optional scopes may be declined individually; required ones gate linking. */
  required: boolean;
}

export interface CatalogProvider {
  id: ProviderId;
  name: string;
  category: ProviderCategory;
  /** Brand hex, so the client never hardcodes a provider palette. */
  brandColor: string;
  monogram: string;
  /** Public site domain. The client uses it to fetch the provider's real
   *  logo (logo.dev); the monogram is the fallback when that is unavailable. */
  domain: string;
  scopes: readonly ProviderScope[];
}

/** The one scope set every provider asks for. Labels live server-side so a
 *  reworded label cannot retroactively change what a stored consent covered —
 *  the audit row keeps the scope KEYS the user saw. */
const CONNECTION_SCOPES: readonly ProviderScope[] = Object.freeze([
  Object.freeze({ key: 'catalog.read', label: 'Read your pantry-matched catalog', required: true }),
  Object.freeze({ key: 'orders.write', label: 'Send approved items to your cart', required: true }),
  Object.freeze({ key: 'history.read', label: 'Read past orders to learn your staples', required: false }),
]);

/** Server-authoritative provider catalog. The client may render this, never
 *  define it: an id that is not in here cannot be authorized. */
export const PROVIDER_CATALOG: readonly CatalogProvider[] = Object.freeze([
  Object.freeze({
    id: 'zepto',
    name: 'Zepto',
    category: 'quick_commerce',
    brandColor: '#5B2B8C',
    monogram: 'Z',
    domain: 'zeptonow.com',
    scopes: CONNECTION_SCOPES,
  }),
  Object.freeze({
    id: 'blinkit',
    name: 'Blinkit',
    category: 'quick_commerce',
    brandColor: '#F8CB46',
    monogram: 'B',
    domain: 'blinkit.com',
    scopes: CONNECTION_SCOPES,
  }),
  Object.freeze({
    id: 'instamart',
    name: 'Instamart',
    category: 'quick_commerce',
    brandColor: '#FC8019',
    monogram: 'I',
    domain: 'swiggy.com',
    scopes: CONNECTION_SCOPES,
  }),
  Object.freeze({
    id: 'swiggy',
    name: 'Swiggy',
    category: 'food_delivery',
    brandColor: '#FC8019',
    monogram: 'S',
    domain: 'swiggy.com',
    scopes: CONNECTION_SCOPES,
  }),
  Object.freeze({
    id: 'zomato',
    name: 'Zomato',
    category: 'food_delivery',
    brandColor: '#E23744',
    monogram: 'Z',
    domain: 'zomato.com',
    scopes: CONNECTION_SCOPES,
  }),
  // Full-basket grocery. BigBasket is grocery-first; Amazon and Flipkart are
  // marketplaces where groceries are one department, so their category says
  // `marketplace` and the client labels them as such rather than claiming
  // 10-minute delivery they do not offer.
  Object.freeze({
    id: 'bigbasket',
    name: 'BigBasket',
    category: 'quick_commerce',
    brandColor: '#84C225',
    monogram: 'B',
    domain: 'bigbasket.com',
    scopes: CONNECTION_SCOPES,
  }),
  Object.freeze({
    id: 'amazon',
    name: 'Amazon',
    category: 'marketplace',
    brandColor: '#FF9900',
    monogram: 'A',
    domain: 'amazon.in',
    scopes: CONNECTION_SCOPES,
  }),
  Object.freeze({
    id: 'flipkart',
    name: 'Flipkart',
    category: 'marketplace',
    brandColor: '#2874F0',
    monogram: 'F',
    domain: 'flipkart.com',
    scopes: CONNECTION_SCOPES,
  }),
]);

function providerById(id: string): CatalogProvider | null {
  return PROVIDER_CATALOG.find((p) => p.id === id) ?? null;
}

/** Every path segment carries a provider id; an unknown one is a caller error
 *  (400), never a 500 or a silently-ignored write. */
function requireProvider(raw: string): CatalogProvider {
  const provider = providerById(raw);
  if (!provider) {
    throw err.validation(`Unknown provider "${raw}"`, {
      provider: [`must be one of: ${PROVIDER_CATALOG.map((p) => p.id).join(', ')}`],
    });
  }
  return provider;
}

const scopeKeys = (scopes: readonly ProviderScope[]): string[] => scopes.map((x) => x.key);

/** The sentence shown to the user at ask time. It names both parties, because
 *  "connect your account" is not informed consent if it does not say to whom. */
function consentStatement(provider: CatalogProvider): string {
  return `Choply would like to connect to your ${provider.name} account.`;
}

/**
 * Adapter seam. This backend ships WITHOUT real provider clients: grocery
 * platforms expose no public consumer OAuth/revocation API (docs/02 §5), so a
 * sync here produces a deterministic, documented item count and nothing else.
 *
 * A real integration plugs in HERE — replace the body with a call to the
 * provider client
 *
 *     const client = providerClients[provider.id](decryptLinkedSecret(sealed));
 *     const items = await client.readCatalog(scopeKeys);
 *
 * and keep the response shape (`items` + `status`) unchanged. The counts below
 * are stable per provider so a client cannot mistake mock data for live data
 * that changes every run.
 */
const SYNC_ITEM_COUNT: Record<ProviderId, number> = {
  zepto: 12,
  blinkit: 9,
  instamart: 7,
  swiggy: 5,
  zomato: 4,
  bigbasket: 14,
  amazon: 11,
  flipkart: 8,
};

/** ── GET /connections/providers ──
 *  The catalog the client renders on the "Connect accounts" screen, with the
 *  caller's own `connected` flag folded in so one fetch drives the whole view. */
connectionsRoutes.get('/providers', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const rows = await db.query.providerConnections.findMany({
    where: (t, { eq: eqCol }) => eqCol(t.ownerId, user.id),
    columns: { provider: true, status: true },
  });
  const connected = new Set(rows.filter((r) => r.status === 'connected').map((r) => r.provider));

  return c.json({
    data: PROVIDER_CATALOG.map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      brandColor: p.brandColor,
      monogram: p.monogram,
      // The client turns this into a real logo (lib/providerLogo.ts); the
      // monogram stays as the fallback.
      domain: p.domain,
      scopes: p.scopes,
      // Nothing is feature-flagged off today; the field exists so a provider
      // can be hidden server-side without a client release.
      available: true,
      connected: connected.has(p.id),
    })),
  });
});

/** ── GET /connections ──
 *  The caller's connections, newest first. Revoked rows stay listed (with
 *  status 'revoked') so the client can offer "reconnect" rather than pretending
 *  the provider was never linked. */
connectionsRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const rows = await db.query.providerConnections.findMany({
    where: (t, { eq: eqCol }) => eqCol(t.ownerId, user.id),
    orderBy: (t, { desc }) => [desc(t.createdAt)],
    limit: 100,
  });

  return c.json({
    data: rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      // Catalog name at read time — a stored provider id is not a display name.
      name: providerById(r.provider)?.name ?? r.provider,
      status: r.status,
      scopes: Array.isArray(r.scopes) ? r.scopes : [],
      accountLabel: r.accountLabel,
      connectedAt: r.consentedAt,
      lastSyncAt: r.lastSyncAt,
    })),
  });
});

/** ── POST /connections/:provider/authorize ──
 *  Opens a consent ask. Writes the ask (granted = NULL) with a 10-minute
 *  expiry and returns the consentId + the exact statement shown to the user.
 *  Nothing is connected by this call — that is the whole point. */
connectionsRoutes.post('/:provider/authorize', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const provider = requireProvider(c.req.param('provider'));

  const now = new Date();
  const expiresAt = new Date(now.getTime() + CONSENT_TTL_MS);
  const statement = consentStatement(provider);

  // Re-authorizing an already-connected provider means re-consent: park the
  // live row at 'pending' so the account does not read as connected while the
  // user has not yet re-approved, and so sync refuses until they do.
  await db
    .update(s.providerConnections)
    .set({ status: 'pending' } as never)
    .where(
      and(
        eq(s.providerConnections.ownerId, user.id),
        eq(s.providerConnections.provider, provider.id),
        eq(s.providerConnections.status, 'connected'),
      ),
    );

  const [row] = await db
    .insert(s.providerConsents)
    .values({
      ownerId: user.id,
      provider: provider.id,
      scopes: scopeKeys(provider.scopes),
      granted: null,
      statement,
      expiresAt,
    })
    .returning({ id: s.providerConsents.id });
  if (!row) throw err.internal('Consent request was not recorded');

  return c.json(
    {
      data: {
        consentId: row.id,
        provider: provider.id,
        name: provider.name,
        scopes: provider.scopes,
        expiresAt,
        statement,
      },
    },
    201,
  );
});

/** ── POST /connections/:provider/consent ──
 *  Records the user's answer. Only a `granted: true` decision produces a
 *  connection, and only then is a credential sealed. Denying records the
 *  decision and leaves no live connection behind. */
connectionsRoutes.post('/:provider/consent', validate(providerConsentSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const provider = requireProvider(c.req.param('provider'));
  const body = c.get('validated') as { consentId: string; granted: boolean };

  // Scoped to THIS user AND this provider: a consentId that belongs to someone
  // else simply does not resolve, so there is no cross-account path here.
  const consent = await db.query.providerConsents.findFirst({
    where: (t, { and: a, eq: eqCol }) =>
      a(
        eqCol(t.id, body.consentId),
        eqCol(t.ownerId, user.id),
        eqCol(t.provider, provider.id),
      ),
  });
  if (!consent) throw err.notFound('Consent request not found');
  // One decision per ask. Replaying a consentId (e.g. a double-tapped button)
  // must not silently re-grant after a later revoke.
  if (consent.granted !== null) throw err.conflict('Consent request has already been decided');
  const expiresAt = new Date(consent.expiresAt);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
    throw err.validation('Consent request has expired — start a new authorization', {
      consentId: ['expired'],
    });
  }

  const now = new Date();
  // The audit row keeps the decision; it is never deleted, including on revoke.
  await db
    .update(s.providerConsents)
    .set({ granted: body.granted, decidedAt: now } as never)
    .where(and(eq(s.providerConsents.id, consent.id), eq(s.providerConsents.ownerId, user.id)));

  if (!body.granted) {
    // Declining re-consent must not leave a half-open link: any pending or
    // connected row for this provider is parked at 'revoked' with the sealed
    // material dropped.
    await db
      .update(s.providerConnections)
      .set({ status: 'revoked', revokedAt: now, credentialCiphertext: null } as never)
      .where(
        and(
          eq(s.providerConnections.ownerId, user.id),
          eq(s.providerConnections.provider, provider.id),
        ),
      );
    return c.json({ data: { provider: provider.id, status: 'denied' as const } });
  }

  // Seal a synthetic grant. A real adapter would exchange the consentId for a
  // provider access token here and seal THAT instead — the storage contract
  // (ciphertext only, KEK required) does not change.
  let sealed: string;
  try {
    const { encryptLinkedSecret } = await import('../lib/secrets');
    sealed = encryptLinkedSecret(
      JSON.stringify({ provider: provider.id, grantId: consent.id }),
      c.env.LINKED_ACCOUNT_KEK,
    );
  } catch {
    throw err.provider('Credential vault is not configured — set LINKED_ACCOUNT_KEK');
  }

  const scopes = scopeKeys(provider.scopes);
  // Upsert on (owner_id, provider): re-consent updates the existing row rather
  // than stacking duplicate links, and a previously revoked row comes back to
  // life with a fresh credential and a cleared revokedAt.
  await db
    .insert(s.providerConnections)
    .values({
      ownerId: user.id,
      provider: provider.id,
      status: 'connected',
      scopes,
      // No provider API to read a real handle from yet; a stable, honest label
      // beats inventing an account name the user never saw.
      accountLabel: `${provider.name} account`,
      credentialCiphertext: sealed,
      consentedAt: now,
    })
    .onConflictDoUpdate({
      target: [s.providerConnections.ownerId, s.providerConnections.provider],
      set: {
        status: 'connected',
        scopes,
        accountLabel: `${provider.name} account`,
        credentialCiphertext: sealed,
        consentedAt: now,
        revokedAt: null,
      },
    })
    .returning({ id: s.providerConnections.id });

  return c.json({ data: { provider: provider.id, status: 'connected' as const } });
});

/** ── POST /connections/:provider/sync ──
 *  Runs the (stub) adapter for a connected provider and records the run in
 *  provider_syncs. The row is written with status 'ok'; a real adapter would
 *  also record 'partial'/'failed' runs, which is why `status` exists rather
 *  than the run being implied by the connection's last_sync_at alone. */
connectionsRoutes.post('/:provider/sync', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const provider = requireProvider(c.req.param('provider'));

  const connection = await db.query.providerConnections.findFirst({
    where: (t, { and: a, eq: eqCol }) =>
      a(
        eqCol(t.ownerId, user.id),
        eqCol(t.provider, provider.id),
        eqCol(t.status, 'connected'),
      ),
  });
  if (!connection) {
    throw err.notFound(`No connected ${provider.name} account — authorize and consent first`);
  }

  const now = new Date();
  // Adapter seam above: a real client would return live items here.
  const items = SYNC_ITEM_COUNT[provider.id];

  await db.insert(s.providerSyncs).values({
    connectionId: connection.id,
    ownerId: user.id,
    provider: provider.id,
    status: 'ok',
    items,
    startedAt: now,
    finishedAt: new Date(),
  });

  await db
    .update(s.providerConnections)
    .set({ lastSyncAt: now } as never)
    .where(
      and(
        eq(s.providerConnections.id, connection.id),
        eq(s.providerConnections.ownerId, user.id),
      ),
    );

  return c.json({ data: { provider: provider.id, items, lastSyncAt: now } });
});

/** ── DELETE /connections/:provider ──
 *  Revocation. Provider platforms expose no public revocation API (docs/02
 *  §5), so the local wipe IS the revocation: the sealed credential is nulled
 *  (not merely flagged), the consent audit row survives, and auto-buy is
 *  disabled exactly like the legacy /shopping/linked-accounts delete, until the
 *  user re-links (FR-4.2). */
connectionsRoutes.delete('/:provider', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const provider = requireProvider(c.req.param('provider'));

  const now = new Date();
  await db
    .update(s.providerConnections)
    .set({ status: 'revoked', revokedAt: now, credentialCiphertext: null } as never)
    .where(
      and(
        eq(s.providerConnections.ownerId, user.id),
        eq(s.providerConnections.provider, provider.id),
      ),
    );

  await db
    .update(s.autobuySettings)
    .set({ enabled: false } as never)
    .where(eq(s.autobuySettings.userId, user.id));

  return c.json({ data: { provider: provider.id, status: 'revoked' as const } });
});
