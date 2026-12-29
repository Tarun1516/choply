// Route domain: sharing, cook together & vault (API spec §2.9, F6).
// share_links stores only a SHA-256 token hash — the raw token travels in the
// link URL and is never persisted (05-Data-Model §13).
import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import { eq, and, gt, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@uneats/db';
import * as s from '@uneats/db';
import { validate } from '../middleware/validate';
import { err, ApiError } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import { mintInviteToken, rebuildInviteToken } from '../lib/inviteTokens';
import { trackEvent } from '../lib/metrics';
import {
  PLANS, createShareLinkSchema, cookTogetherSchema, joinCookTogetherSchema, coEditProposalSchema, resolveCoEditSchema, LIMITS, cookMessageSchema, ANALYTICS_EVENTS,
} from '@uneats/shared';
import { randomBytes, createHash } from 'node:crypto';

export const sharingRoutes = new Hono<{ Bindings: Env }>();
export const publicRoutes = new Hono<{ Bindings: Env }>();

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const LINK_STATE = (l: { revokedAt: Date | null; expiresAt: Date | null }): 'active' | 'revoked' | 'expired' =>
  l.revokedAt ? 'revoked' : l.expiresAt && l.expiresAt < new Date() ? 'expired' : 'active';

/** Legacy bytea values contain the ASCII base64 wire text on the write path. */
const wireText = (value: unknown): string | null =>
  typeof value === 'string' ? value : value instanceof Uint8Array ? new TextDecoder().decode(value) : null;

/** `token_hash` is bytea: written as the hex text, read back as bytes or `\x…`. */
const storedHash = (value: unknown): string | null => {
  const text = wireText(value);
  if (!text?.startsWith('\\x')) return text;
  return Buffer.from(text.slice(2), 'hex').toString('utf8');
};
/** The web viewer below: it opens in any browser, with or without the app. */
const recipeLinkUrl = (requestUrl: string, token: string) => `${new URL(requestUrl).origin}/v1/public/r/${token}/view`;

/** POST /recipes/:id/share-links */
sharingRoutes.post('/recipes/:id/share-links', validate(createShareLinkSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const recipe = await db.query.recipes.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, c.req.param('id')), eq(r.ownerId, user.id)),
  });
  if (!recipe) throw err.notFound('Recipe not found');

  const body = c.get('validated') as {
    permission: 'view' | 'cook_together';
    expiresAt?: string;
    recipientPublicKey?: string;
    previewBlob?: string;
    previewKeySalt?: string;
  };

  // Vault share grant (docs/10 §2.5): the RCK is re-wrapped to the RECIPIENT's
  // public key client-side and arrives pre-wrapped via the envelope table —
  // the link row itself never carries key material. When the caller is a
  // vault owner sharing WITHOUT a recipient key we still allow the link but
  // only the preview blob renders for non-app viewers (fragment-key path).
  if (recipe.vaultEncrypted && !body.previewBlob) {
    throw new ApiError('VAULT_PREVIEW_REQUIRED', 'Vault recipe shares need the client-encrypted previewBlob so accountless viewers can render it');
  }

  const tier = await resolveTier(db, user.id);
  const cap = PLANS[tier].shareLinksActiveMax;
  // FR-6.1 + PRD §9.6: the Free cap is GLOBAL per user (3 active links),
  // not per recipe. Active = not revoked and not expired.
  if (cap !== -1) {
    const active = await db.query.shareLinks.findMany({
      where: (l, { and, eq, isNull, or, gt }) =>
        and(
          eq(l.createdBy, user.id),
          isNull(l.revokedAt),
          or(isNull(l.expiresAt), gt(l.expiresAt, new Date())),
        ),
      columns: { id: true },
    });
    if (active.length >= cap) {
      throw err.entitlementLimit(`Active share links limit reached (${cap} on ${tier})`, { limit: cap, used: active.length });
    }
  }

  // Derived from the row id and a server secret (lib/inviteTokens.ts), so the
  // owner can copy the link again later; only its hash is stored.
  const linkId = crypto.randomUUID();
  const token = await mintInviteToken(c.env, 'recipe', linkId, LIMITS.shareLinkTokenBytes);

  const [link] = await db
    .insert(s.shareLinks)
    .values({
      id: linkId,
      recipeId: recipe.id,
      tokenHash: hashToken(token),
      permission: body.permission,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      createdBy: user.id,
      previewBlob: body.previewBlob ?? null,
      previewKeySalt: body.previewKeySalt ?? null,
    })
    .returning({ id: s.shareLinks.id });

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.shareLinkCreated, {
    recipe_id: c.req.param('id'),
    permission: body.permission,
  });

  return c.json(
    {
      token,
      url: recipeLinkUrl(c.req.url, token),
      linkId: link!.id,
      permission: body.permission,
      expiresAt: body.expiresAt ?? null,
    },
    201,
  );
});

/**
 * POST /recipes/:id/share-grants — wrap an existing link's access to a named
 * Uneats recipient (docs/10 §2.2): the CLIENT wraps the recipe RCK to the
 * recipient's public key and posts the opaque envelope; the server stores it
 * against (recipe, principal_type='user'). The server never sees plaintext
 * keys. Recipient removal = delete the envelope row (rotate on the client).
 */
sharingRoutes.post('/recipes/:id/share-grants', validate(z.object({ linkToken: z.string().min(10), recipientUserId: z.string().uuid(), wrappedRckHex: z.string().min(32) })), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { linkToken: string; recipientUserId: string; wrappedRckHex: string };
  const link = await db.query.shareLinks.findFirst({
    where: (l, { and, eq }) => and(eq(l.tokenHash, hashToken(body.linkToken)), eq(l.createdBy, user.id)),
  });
  if (!link || LINK_STATE(link) !== 'active') throw err.notFound('Active share link not found');

  // The recipient must have published a public key to wrap to.
  const recipKey = await db.query.userPublicKeys.findFirst({ where: (k, { eq }) => eq(k.userId, body.recipientUserId), columns: { userId: true } });
  if (!recipKey) throw err.validation('Recipient has no published public key', { recipientUserId: ['no key'] });

  await db
    .insert(s.recipeKeyEnvelopes)
    .values({
      recipeId: link.recipeId,
      principalType: 'user',
      principalId: body.recipientUserId,
      wrappedRck: body.wrappedRckHex as never,
      algorithm: 'xchacha20poly1305+curve25519box',
      createdBy: user.id,
    } as never)
    .returning({ recipeId: s.recipeKeyEnvelopes.recipeId });

  return c.json({ ok: true, recipeId: link.recipeId, recipientUserId: body.recipientUserId }, 201);
});

/**
 * FR-6.3 vault activation helper: seal a recipe body with the caller's UMK
 * via the client and persist body_ciphertext + a self-envelope (principal=user).
 * The mobile editor calls this when the user toggles Vault ON; subsequent
 * reads fetch ciphertext and unseal locally.
 */
import { sealRecipeBodySchema, finalizeEncryptionSchema, finalizeArchiveSchema } from '@uneats/shared';
sharingRoutes.post('/recipes/:id/seal', validate(sealRecipeBodySchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const recipe = await db.query.recipes.findFirst({ where: (r, { and, eq }) => and(eq(r.id, c.req.param('id')), eq(r.ownerId, user.id)) });
  if (!recipe) throw err.notFound('Recipe not found');
  // FR-6.3 + PRD §9.6: the E2E Vault is a paid surface (Free has no vault).
  // Gate server-side so a Free client cannot seal despite the plan matrix.
  const tier = await resolveTier(db, user.id);
  if (!PLANS[tier].vaultEncryption) {
    throw err.entitlementPlan('Recipe encryption (Vault) requires Pro or higher');
  }
  const body = c.get('validated') as { bodyCiphertextB64: string; wrappedRckB64: string; titleCiphertextB64?: string; dekWrappedB64: string };
  await db
    .update(s.recipes)
    .set({
      vaultEncrypted: true,
      body: null,
      bodyCiphertext: body.bodyCiphertextB64 as never,
      titleCiphertext: (body.titleCiphertextB64 ?? null) as never,
    })
    .where(eq(s.recipes.id, recipe.id));
  await db
    .insert(s.recipeKeyEnvelopes)
    .values({
      recipeId: recipe.id,
      principalType: 'user',
      principalId: user.id,
      wrappedRck: body.wrappedRckB64 as never,
      algorithm: 'xchacha20poly1305+curve25519box',
      createdBy: user.id,
    } as never);
  return c.json({ recipeId: recipe.id, sealed: true }, 200);
});

/**
 * docs/10 §2.8 step 2 (client-only migration): the DEVICE seals a recipe body
 * locally and uploads ciphertext + wrapped RCK. The server never receives the
 * unwrapped DEK or RCK. Currently fail-closed: complete snapshot preservation
 * and concurrent-edit protection are not implemented. Do not clear plaintext
 * merely because an opaque current-body upload was supplied.
 */
sharingRoutes.post('/recipes/:id/finalize-encryption', validate(finalizeEncryptionSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const recipe = await db.query.recipes.findFirst({ where: (r, { and, eq }) => and(eq(r.id, c.req.param('id')), eq(r.ownerId, user.id)) });
  if (!recipe) throw err.notFound('Recipe not found');
  // Same paid gate as /seal (PRD §9.6): Free has no vault surface.
  const tier = await resolveTier(db, user.id);
  if (!PLANS[tier].vaultEncryption) {
    throw err.entitlementPlan('Recipe encryption (Vault) requires Pro or higher');
  }
  const payload = c.get('validated') as {
    bodyCiphertextB64: string; wrappedRckB64: string; dekWrappedB64: string; titleCiphertextB64?: string;
  };
  if (recipe.vaultEncrypted && !recipe.deletedAt && !recipe.workspaceId
    && recipe.body === null
    && wireText(recipe.bodyCiphertext) === payload.bodyCiphertextB64
    && wireText(recipe.titleCiphertext) === (payload.titleCiphertextB64 ?? null)) {
    const [envelope, backup] = await Promise.all([
      db.query.recipeKeyEnvelopes.findFirst({
        where: (e, { and, eq }) => and(eq(e.recipeId, recipe.id), eq(e.principalType, 'user'), eq(e.principalId, user.id)),
      }),
      db.query.userKeyBackups.findFirst({ where: (k, { eq }) => eq(k.userId, user.id) }),
    ]);
    if (envelope?.algorithm === 'aes-256-gcm'
      && wireText(envelope.wrappedRck) === payload.wrappedRckB64
      && backup?.dekWrappedB64 === payload.dekWrappedB64) {
      return c.json({ recipeId: recipe.id, finalized: true }, 200);
    }
  }
  // New finalization remains unavailable until the complete encrypted archive
  // and its key are preserved with atomic, whole-snapshot conflict protection.
  // Never wipe data based solely on an opaque upload or a timestamp token.
  throw err.conflict('Vault migration finalization is unavailable until complete snapshot preservation is supported');
});

/**
 * docs/10 §2.8 step 2 (client-only migration) — full-archive path. The DEVICE
 * sealed the complete snapshot (body + structured children + every historical
 * version) from /recipes/:id/migration-snapshot into one ciphertext and uploads
 * it with the snapshot's concurrency `token`. The server:
 *   1. rejects a token that doesn't match the CURRENT plaintext (atomic conflict
 *      protection — a concurrent edit invalidates it, so no data-loss overwrite);
 *   2. conditionally flips vault_encrypted inside db.transaction (re-checks the
 *      still-unsealed predicate atomically);
 *   3. durably stores the opaque archive in recipe_vault_archives + the wrapped
 *      archive key in recipe_key_envelopes;
 *   4. wipes plaintext (body, ingredient names, step text, version bodies/diffs)
 *      only after the encrypted copies are written — all in one transaction.
 * The server never receives an unwrapped key. An exact retry of an already
 * committed archive is a read-only 200 (no writes).
 */
sharingRoutes.post('/recipes/:id/finalize-archive', validate(finalizeArchiveSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const recipe = await db.query.recipes.findFirst({ where: (r, { and, eq }) => and(eq(r.id, c.req.param('id')), eq(r.ownerId, user.id)) });
  if (!recipe) throw err.notFound('Recipe not found');
  const tier = await resolveTier(db, user.id);
  if (!PLANS[tier].vaultEncryption) throw err.entitlementPlan('Recipe encryption (Vault) requires Pro or higher');
  if (recipe.workspaceId || recipe.deletedAt) throw err.forbidden('Workspace/deleted recipes use a different flow');

  const payload = c.get('validated') as {
    archiveCiphertextB64: string; wrappedArchiveKeyB64: string; dekWrappedB64: string; token: string; titleCiphertextB64?: string;
  };

  // ── Idempotent retry: already archived with identical ciphertext → 200, no writes.
  if (recipe.vaultEncrypted && recipe.body === null) {
    const [archive, envelope] = await Promise.all([
      db.query.recipeVaultArchives.findFirst({ where: (a, { eq }) => eq(a.recipeId, recipe.id) }),
      db.query.recipeKeyEnvelopes.findFirst({ where: (e, { and, eq }) => and(eq(e.recipeId, recipe.id), eq(e.principalType, 'user'), eq(e.principalId, user.id)) }),
    ]);
    if (archive?.archiveCiphertext === payload.archiveCiphertextB64
      && envelope && wireText(envelope.wrappedRck) === payload.wrappedArchiveKeyB64
      && envelope.algorithm === 'aes-256-gcm') {
      return c.json({ recipeId: recipe.id, finalized: true }, 200);
    }
  }
  if (recipe.vaultEncrypted) throw err.conflict('Recipe is already finalized with different content');

  // ── Atomic conflict check: recompute the current snapshot token and compare.
  const rows = await db.execute(sql`
    SELECT jsonb_build_object(
      'recipe', to_jsonb(r),
      'ingredients', COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.line_order) FROM recipe_ingredients i WHERE i.recipe_id = r.id), '[]'::jsonb),
      'steps', COALESCE((SELECT jsonb_agg(to_jsonb(st) ORDER BY st.step_order) FROM recipe_steps st WHERE st.recipe_id = r.id), '[]'::jsonb),
      'versions', COALESCE((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.version) FROM recipe_versions v WHERE v.recipe_id = r.id), '[]'::jsonb)
    ) AS snapshot FROM recipes r WHERE r.id = ${recipe.id}::uuid
  `);
  const snap = rows[0]?.snapshot as Record<string, unknown> | undefined;
  const content = snap ? { recipe: snap.recipe, ingredients: snap.ingredients, steps: snap.steps, versions: snap.versions } : null;
  const currentToken = content ? createHash('sha256').update(JSON.stringify(content)).digest('hex') : '';
  if (!content || currentToken !== payload.token) {
    throw err.conflict('Recipe changed since it was sealed — re-fetch the snapshot and re-seal');
  }

  // ── Transactional plaintext wipe, only after the encrypted archive is durable.
  const outcome = await db.transaction(async (tx) => {
    const updated = await tx
      .update(s.recipes)
      .set({
        vaultEncrypted: true,
        body: null,
        bodyCiphertext: payload.archiveCiphertextB64 as never,
        titleCiphertext: (payload.titleCiphertextB64 ?? null) as never,
        // changes.md §8 — the title is sealed inside the archive (and in
        // title_ciphertext when the client sent one), so the plaintext column
        // must go too. Leaving it would make "encrypted titles stay encrypted"
        // false: the vault read path decrypts the title from the archive.
        title: null,
      })
      .where(and(eq(s.recipes.id, recipe.id), eq(s.recipes.vaultEncrypted, false)))
      .returning({ id: s.recipes.id });
    if (updated.length === 0) return 'elsewhere' as const;
    await tx.insert(s.recipeVaultArchives).values({ recipeId: recipe.id, archiveCiphertext: payload.archiveCiphertextB64, createdBy: user.id });
    await tx.insert(s.recipeKeyEnvelopes).values({
      recipeId: recipe.id, principalType: 'user', principalId: user.id,
      wrappedRck: payload.wrappedArchiveKeyB64 as never, algorithm: 'aes-256-gcm', createdBy: user.id,
    } as never);
    // Wipe plaintext after encrypted copies were written (same transaction).
    await tx.update(s.recipeIngredients).set({ name: null }).where(eq(s.recipeIngredients.recipeId, recipe.id));
    await tx.update(s.recipeSteps).set({ text: '' }).where(eq(s.recipeSteps.recipeId, recipe.id));
    await tx.update(s.recipeVersions)
      .set({ body: null, bodyCiphertext: null, diffSummary: null, diff: null })
      .where(eq(s.recipeVersions.recipeId, recipe.id));
    return 'committed' as const;
  }) as 'committed' | 'elsewhere';

  if (outcome === 'elsewhere') {
    // Another device finalized between the token check and the write. The token
    // was still current at read time, so nothing was lost — report finalization.
    return c.json({ recipeId: recipe.id, finalized: true }, 200);
  }
  return c.json({ recipeId: recipe.id, finalized: true }, 200);
});

// ── co-edit = propose-back (CONTEXT §Share Link): a co-editor edits their own
//    working copy and proposes changes; the owner's Recipe changes only when
//    the owner applies them. Never mutates the library recipe directly. ──

sharingRoutes.post('/recipes/:id/co-edit-proposals', validate(coEditProposalSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { note?: string; proposalBody: Record<string, unknown> };
  const linkToken = c.req.header('X-Share-Token') ?? '';
  const link = linkToken
    ? await db.query.shareLinks.findFirst({ where: (l, { and, eq }) => and(eq(l.tokenHash, hashToken(linkToken)), eq(l.recipeId, c.req.param('id'))) })
    : undefined;
  if (!link) throw err.notFound('Share link not found (send X-Share-Token)');
  if (LINK_STATE(link) !== 'active') throw new ApiError('LINK_REVOKED', 'This link is no longer active');
  // Only an explicit co-edit link may propose changes. `cook_together` (the
  // only other mintable permission) is a live-session capability, not write
  // access to the owner's recipe history.
  if (link.permission !== 'co_edit' && link.permission !== 'view_and_cook') {
    throw err.forbidden('This link does not allow co-editing');
  }

  const [row] = await db
    .insert(s.coEditProposals)
    .values({
      shareLinkId: link.id,
      recipeId: link.recipeId,
      proposedBy: user.id,
      proposalBody: body.proposalBody as never,
      note: body.note ?? null,
      status: 'pending',
    })
    .returning({ id: s.coEditProposals.id });

  // Notify the owner through the inbox → push fan-out.
  await db.insert(s.inboxItems).values({
    userId: link.createdBy,
    type: 'co_edit_proposal',
    payload: { proposalId: row!.id, recipeId: link.recipeId },
    actionState: 'pending',
  });
  return c.json({ proposalId: row!.id }, 201);
});

sharingRoutes.get('/recipes/:id/co-edit-proposals', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // Owner sees all proposals for their recipe.
  const owned = await db.query.recipes.findFirst({ where: (r, { and, eq }) => and(eq(r.id, c.req.param('id')), eq(r.ownerId, user.id)), columns: { id: true } });
  if (!owned) throw err.notFound('Recipe not found');
  const rows = await db.query.coEditProposals.findMany({
    where: (p, { and, eq }) => and(eq(p.recipeId, c.req.param('id')), eq(p.status, 'pending')),
    orderBy: (p, { desc }) => [desc(p.createdAt)],
    limit: 50,
  });
  return c.json({ data: rows.map((r) => ({ id: r.id, proposedBy: r.proposedBy, note: r.note, status: r.status, createdAt: r.createdAt })) });
});

sharingRoutes.post('/co-edit-proposals/:id/resolve', validate(resolveCoEditSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { action: 'apply' | 'reject' };
  const proposal = await db.query.coEditProposals.findFirst({ where: (p, { eq }) => eq(p.id, c.req.param('id')) });
  if (!proposal) throw err.notFound('Proposal not found');

  // Only the recipe OWNER resolves — explicit user action per doctrine.
  const owned = await db.query.recipes.findFirst({ where: (r, { and, eq }) => and(eq(r.id, proposal.recipeId), eq(r.ownerId, user.id)), columns: { id: true } });
  if (!owned) throw err.forbidden('Only the recipe owner can resolve proposals');
  if (proposal.status !== 'pending') throw err.conflict('Proposal already resolved');

  let appliedVersion: number | null = null;
  if (body.action === 'apply') {
    // Apply = a NEW recipe_version snapshot of the accepted draft (immutability
    // preserved: history keeps every version; nothing is edited in place).
    const latest = await db.query.recipeVersions.findFirst({
      where: (v, { eq }) => eq(v.recipeId, proposal.recipeId),
      orderBy: (v, { desc }) => [desc(v.version)],
      columns: { version: true },
    });
    appliedVersion = (latest?.version ?? 1) + 1;
    await db.insert(s.recipeVersions).values({
      recipeId: proposal.recipeId,
      version: appliedVersion,
      body: proposal.proposalBody as never,
      createdBy: user.id,
      diffSummary: proposal.note ?? 'Co-edit proposal applied',
    });
    await db.update(s.recipes).set({ updatedAt: new Date() }).where(eq(s.recipes.id, proposal.recipeId));
  }

  await db
    .update(s.coEditProposals)
    .set({ status: body.action === 'apply' ? 'applied' : 'rejected', resolvedAt: new Date(), appliedVersion })
    .where(eq(s.coEditProposals.id, proposal.id));
  await db.insert(s.inboxItems).values({
    userId: proposal.proposedBy,
    type: 'co_edit_resolved',
    payload: { proposalId: proposal.id, accepted: body.action === 'apply' },
    actionState: 'resolved',
  });
  return c.json({ ok: true, status: body.action === 'apply' ? 'applied' : 'rejected', appliedVersion });
});

/** GET /recipes/:id/share-links — owner's link list for the share manager. */
sharingRoutes.get('/recipes/:id/share-links', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const recipe = await db.query.recipes.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, c.req.param('id')), eq(r.ownerId, user.id)),
    columns: { id: true },
  });
  if (!recipe) throw err.notFound('Recipe not found');

  const links = await db.query.shareLinks.findMany({
    where: (l, { eq }) => eq(l.recipeId, recipe.id),
    orderBy: (l, { desc }) => [desc(l.createdAt)],
    limit: 50,
  });
  const data = await Promise.all(links.map(async (l) => {
    const state = LINK_STATE(l);
    // Raw tokens are never persisted. An active link's token is rebuilt from
    // the server secret; a link made before that has no url to give.
    const token = state === 'active'
      ? await rebuildInviteToken(c.env, 'recipe', l.id, storedHash(l.tokenHash), LIMITS.shareLinkTokenBytes)
      : null;
    return {
      id: l.id,
      permission: l.permission,
      state,
      expiresAt: l.expiresAt,
      revokedAt: l.revokedAt,
      viewCount: l.viewCount,
      createdAt: l.createdAt,
      url: token ? recipeLinkUrl(c.req.url, token) : null,
    };
  }));
  return c.json({ data });
});

/** GET /share-links/:token — owner's management view. */
sharingRoutes.get('/share-links/:token', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const link = await db.query.shareLinks.findFirst({
    where: (l, { and, eq }) => and(eq(l.tokenHash, hashToken(c.req.param('token'))), eq(l.createdBy, user.id)),
  });
  if (!link) throw err.notFound('Share link not found');
  return c.json({
    token: c.req.param('token'),
    recipeId: link.recipeId,
    permission: link.permission,
    state: LINK_STATE(link),
    createdAt: link.createdAt,
    expiresAt: link.expiresAt?.toISOString() ?? null,
  });
});

/** DELETE /share-links/:token — revoke (subsequent fetches → 410 LINK_REVOKED). */
sharingRoutes.delete('/share-links/:token', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const link = await db.query.shareLinks.findFirst({
    where: (l, { and, eq }) => and(eq(l.tokenHash, hashToken(c.req.param('token'))), eq(l.createdBy, user.id)),
  });
  if (!link) throw err.notFound('Share link not found');
  await db.update(s.shareLinks).set({ revokedAt: new Date() }).where(eq(s.shareLinks.id, link.id));
  return c.body(null, 204);
});

/** DELETE /recipes/:id/share-links/:linkId — revoke by row id (share manager
 *  list; raw tokens are never stored so ids are the only stable handle). */
sharingRoutes.delete('/recipes/:id/share-links/:linkId', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const recipe = await db.query.recipes.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, c.req.param('id')), eq(r.ownerId, user.id)),
    columns: { id: true },
  });
  if (!recipe) throw err.notFound('Recipe not found');

  const link = await db.query.shareLinks.findFirst({
    where: (l, { and, eq }) => and(eq(l.id, c.req.param('linkId')), eq(l.recipeId, recipe.id)),
  });
  if (!link) throw err.notFound('Share link not found');
  if (!link.revokedAt) {
    await db.update(s.shareLinks).set({ revokedAt: new Date() }).where(eq(s.shareLinks.id, link.id));
  }
  return c.body(null, 204);
});

/**
 * Anonymous per-IP limiter for the public viewer (spec §5.3: 60/min/IP).
 * Mounted outside the authed router, so it carries its own bucket; the KV
 * path mirrors middleware/rateLimit.ts (fail-open on missing binding is the
 * limiter's documented degradation).
 */
const PUBLIC_VIEWER_RPM = 60;
const publicRateLimit: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const kv = c.env.RATE_LIMIT_KV;
  if (!kv) { await next(); return; }
  const ip = c.req.header('CF-Connecting-IP') ?? 'anon';
  const window = 60;
  const now = Math.floor(Date.now() / 1000);
  const slot = Math.floor(now / window);
  const kvKey = `rl:public-viewer:pre:${ip}:${slot}`;
  const count = Number((await kv.get(kvKey)) ?? 0);
  if (count >= PUBLIC_VIEWER_RPM) {
    const retryAfter = Math.max(1, (slot + 1) * window - now);
    c.header('Retry-After', String(retryAfter));
    throw err.rateLimited(retryAfter);
  }
  await kv.put(kvKey, String(count + 1), { expirationTtl: 120 });
  await next();
};

/** GET /public/r/:token — Public (no auth) web view (FR-6.1). */
publicRoutes.get('/r/:token', publicRateLimit, async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // The definer (0031) is the only read path that works under RLS: the
  // share_links SELECT policy is creator-scoped and this caller is anonymous.
  // Direct table queries here silently returned zero rows (every public
  // link 404'd — found by E2E on the local stack).
  const tokenHash = hashToken(c.req.param('token'));
  const result = await db.execute(sql`select * from public.get_shared_recipe(${tokenHash}::bytea)`);
  const rows = Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? []);
  const link = rows[0] as
    | { link_id: string; recipe_id: string; title: string | null; thumbnail_url: string | null; cuisine: string | null; permission: string; vault_encrypted: boolean; body: unknown; wrapped_rck: Buffer | string | null; preview_blob: string | null; preview_key_salt: Buffer | string | null; state: string }
    | undefined;
  if (!link) throw err.notFound('Share link not found');
  if (link.state === 'revoked') throw new ApiError('LINK_REVOKED', 'This link has been revoked');
  if (link.state === 'expired') throw new ApiError('LINK_EXPIRED', 'This link has expired');

  await db.execute(sql`select public.record_share_view(${link.link_id}::uuid)`);

  if (link.vault_encrypted) {
    const b64 = (v: Buffer | string | null) => (v instanceof Buffer ? v.toString('base64') : (v ?? null));
    // preview_blob (CONTEXT §Share Link): client-encrypted card — the key
    // lives in the URL fragment, never sent to server. Accountless viewers
    // decrypt locally; "Sign up to cook this" is the CTA (no Uneats account
    // needed to VIEW when permitted).
    return c.json({
      encrypted: true,
      envelope: { wrappedRck: b64(link.wrapped_rck) },
      previewBlob: link.preview_blob,
      previewKeySalt: b64(link.preview_key_salt),
      permission: link.permission,
      cookTogetherAvailable: link.permission === 'cook_together',
      signUpCta: true,
    });
  }

  const body = (link.body ?? {}) as { servings?: number | string; description?: string };
  return c.json({
    recipe: {
      id: link.recipe_id,
      title: link.title,
      servings: body.servings != null ? Number(body.servings) : null,
      cuisine: link.cuisine,
      coverUrl: link.thumbnail_url,
    },
    permission: link.permission,
    cookTogetherAvailable: link.permission === 'cook_together',
  });
});

/** GET /public/r/:token/view — CSP-hardened HTML viewer (docs/10 §6.7).
 *  Renders non-vault recipes server-side; vault links show a client-decrypt
 *  notice (the RCK travels only in the URL fragment, never to the server). */
publicRoutes.get('/r/:token/view', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // Same definer read path as /r/:token — direct queries were RLS-blocked.
  const tokenHash = hashToken(c.req.param('token'));
  const result = await db.execute(sql`select * from public.get_shared_recipe(${tokenHash}::bytea)`);
  const rows = Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? []);
  const link = rows[0] as
    | { title: string | null; permission: string; vault_encrypted: boolean; body: { servings?: number | string; ingredients?: Array<{ name?: string; qty?: number; unit?: string }>; steps?: Array<{ text?: string }> } | null; state: string }
    | undefined;
  if (!link || link.state !== 'active') {
    return c.html('<!doctype html><meta charset="utf-8"><title>Uneats</title><p>This link is not available.</p>', 404);
  }

  const esc = (s: unknown) =>
    String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const body = link.body ?? {};
  const bodyHtml = link.vault_encrypted
    ? '<p>This recipe is end-to-end encrypted. Open the Uneats app to decrypt and view it.</p>'
    : `
      ${body.servings ? `<p><strong>Servings:</strong> ${esc(body.servings)}</p>` : ''}
      <h2>Ingredients</h2>
      <ul>${body.ingredients?.map((i) => `<li>${esc([i.qty, i.unit].filter(Boolean).join(' ') + ' ' + (i.name ?? ''))}</li>`).join('') ?? '<li>(none listed)</li>'}</ul>
      <h2>Steps</h2>
      <ol>${body.steps?.map((st) => `<li>${esc(st.text)}</li>`).join('') ?? '<li>(none listed)</li>'}</ol>`;

  // Hardened CSP per docs/10 §6.7 — no inline scripts, no framing.
  c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'; frame-ancestors 'none'");
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  return c.html(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(link.title ?? 'Shared recipe')} · Uneats</title>
<style>
:root{color-scheme:light dark;--bg:#FFFFFF;--fg:#0D0D0D;--card:#DCDBDB;--border:#191919;--red:#9C1616;--shadow:3px 3px 0 0 rgba(0,0,0,1)}
@media (prefers-color-scheme:dark){:root{--bg:#050505;--fg:#EBEBEB;--card:#0D0D0D;--border:#404040;--red:#F4453C;--shadow:5px 5px 0 1px rgba(0,0,0,1)}}
body{font-family:"JetBrains Mono",ui-monospace,Menlo,monospace;letter-spacing:-0.01em;line-height:1.6;max-width:640px;margin:0 auto;padding:24px 16px;background:var(--bg);color:var(--fg)}
main{background:var(--card);border:1px solid var(--border);box-shadow:var(--shadow);padding:20px}
h1{color:var(--red);line-height:1.25}a{color:var(--red)}footer{margin-top:24px}
</style>
</head>
<body>
<main>
<h1>${esc(link.title ?? 'Shared recipe')}</h1>
${bodyHtml}
</main>
<footer>Made with <strong>Uneats — Cooking Partner</strong></footer>
</body></html>`);
});

/** POST /cook-together — host a shared session (FR-6.2). */
sharingRoutes.post('/cook-together', validate(cookTogetherSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // §9.4 declares `cookTogether: false` on Free, but the route never read the
  // flag, so Free could host a session. Gate on the declared entitlement
  // rather than a hardcoded tier list so a plan-matrix edit takes effect.
  const tier = await resolveTier(db, user.id);
  if (!PLANS[tier].cookTogether) {
    throw err.entitlementPlan('Cook Together requires Pro or higher (FR-6.2)');
  }

  const body = c.get('validated') as { sessionId: string; shareToken?: string };
  const session = await db.query.partnerSessions.findFirst({
    where: (p, { and, eq }) => and(eq(p.id, body.sessionId), eq(p.ownerId, user.id)),
  });
  if (!session) throw err.notFound('Session not found');

  const [row] = await db
    .insert(s.cookTogetherSessions)
    .values({
      recipeId: session.recipeId,
      hostUserId: user.id,
      partnerSessionId: session.id,
      state: 'lobby',
      joinCode: randomBytes(16).toString('hex'),
    })
    .returning();

  return c.json({ id: row!.id, sessionId: session.id, joinCode: row!.joinCode, realtimeChannel: `cook:${row!.id}` }, 201);
});

/** POST /cook-together/:id/join — FR-6.2 + CONTEXT session state model:
 *  the link grants VIEW; JOINING requires a participants[] row granted here.
 *  The link never bypasses the participant list. Viewers poll the state
 *  endpoint with their Clerk bearer token; no third-party realtime auth. */
sharingRoutes.post('/cook-together/:id/join', validate(joinCookTogetherSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { joinCode: string };

  // The session id is visible to every link viewer, so the join code is the
  // only secret. Throttle guesses per (caller, session) before the lookup: a
  // 128-bit code cannot be brute-forced, but a lockout keeps a leaked-narrow
  // code or a buggy client from hammering the endpoint.
  const kv = c.env.RATE_LIMIT_KV;
  const attemptKey = `ct-join:${c.req.param('id')}:${user.id}`;
  if (kv) {
    const attempts = Number((await kv.get(attemptKey)) ?? 0);
    if (attempts >= 10) throw err.rateLimited(300);
  }

  const ct = await db.query.cookTogetherSessions.findFirst({
    where: (ct, { and, eq }) => and(eq(ct.id, c.req.param('id')), eq(ct.joinCode, body.joinCode)),
  });
  if (!ct) {
    if (kv) await kv.put(attemptKey, String(Number((await kv.get(attemptKey)) ?? 0) + 1), { expirationTtl: 900 });
    throw err.notFound('Cook-together session not found');
  }
  if (kv) await kv.delete(attemptKey);
  if (ct.state === 'ended') throw err.conflict('This cook-together session has ended');

  // participants[] grant — host row exists from create; everyone else joins here.
  await db.insert(s.cookTogetherParticipants)
    .values({ sessionId: ct.id, userId: user.id, role: 'viewer' })
    .onConflictDoNothing();

  const tasks = await db.query.sessionTasks.findMany({
    where: (t, { eq }) => eq(t.sessionId, ct.partnerSessionId!),
    orderBy: (t, { asc }) => [asc(t.taskOrder)],
  });
  const timers = await db.query.sessionTimers.findMany({
    where: (t, { eq }) => eq(t.sessionId, ct.partnerSessionId!),
  });
  const active = tasks.find((t) => t.status === 'active');

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.cookTogetherJoined, { role: ct.hostUserId === user.id ? 'host' : 'participant' });
  return c.json({
    realtimeChannel: `cook:${ct.id}`,
    // Clients poll GET /cook-together/:id/state with their Clerk token.
    role: ct.hostUserId === user.id ? 'host' : 'participant',
    state: {
      hostUserId: ct.hostUserId,
      recipeId: ct.recipeId,
      currentPosition: active?.taskOrder ?? 0,
      tasks: tasks.map((t) => ({ id: `${t.sessionId}:${t.taskOrder}`, position: t.taskOrder, label: t.label, status: t.status })),
      timers: timers.map((t) => ({ id: t.id, label: t.label, endsAt: t.firesAt, status: t.state })),
    },
  });
});

/** POST /cook-together/:id/end — host-only end right (CONTEXT §Share Link:
 *  "End the session" is the actual eviction of everyone; revoking the link
 *  stops new joins only, which DELETE /share-links/:token already covers). */
sharingRoutes.post('/cook-together/:id/end', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const ct = await db.query.cookTogetherSessions.findFirst({ where: (row, { eq }) => eq(row.id, c.req.param('id')) });
  if (!ct) throw err.notFound('Cook-together session not found');
  if (ct.hostUserId !== user.id) throw err.forbidden('Only the host can end this session');

  await db.update(s.cookTogetherSessions).set({ state: 'ended', updatedAt: new Date() }).where(eq(s.cookTogetherSessions.id, ct.id));
  // Participants keep their fork rights; the canonical record belongs to the
  // host's partner session (ended via /partner/sessions/:id/end).
  return c.json({ ok: true, state: 'ended' });
});

/** GET /cook-together/:id/state — live task/timer/step snapshot for viewers
 *  (the only realtime path; there is no third-party realtime provider). */
sharingRoutes.get('/cook-together/:id/state', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // P0-9: this route previously did NOT call assertCookTogetherMember (unlike
  // /messages), so any authenticated user could read a stranger's live cooking
  // state — tasks, timers, current step — by guessing the session id.
  const ct = await assertCookTogetherMember(db, c.req.param('id'), user.id);

  const tasks = await db.query.sessionTasks.findMany({
    where: (t, { eq }) => eq(t.sessionId, ct.partnerSessionId!),
    orderBy: (t, { asc }) => [asc(t.taskOrder)],
  });
  const timers = await db.query.sessionTimers.findMany({
    where: (t, { eq }) => eq(t.sessionId, ct.partnerSessionId!),
  });
  const active = tasks.find((t) => t.status === 'active');
  return c.json({
    state: ct.state,
    currentPosition: active?.taskOrder ?? 0,
    tasks: tasks.map((t) => ({ id: `${t.sessionId}:${t.taskOrder}`, position: t.taskOrder, label: t.label, status: t.status })),
    timers: timers.map((t) => ({ id: t.id, label: t.label, endsAt: t.firesAt, status: t.state })),
  });
});

/** GET /cook-together/:id/events — SSE stream of the shared session state
 *  (v1.5 multi-user co-presence). Emits one `state` event per second while
 *  the session is live and stays open until the client disconnects or a
 *  5-minute transport cap forces a reconnect. Participants no longer rely
 *  solely on the 5 s REST poll. */
sharingRoutes.get('/cook-together/:id/events', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const sessionId = c.req.param('id');
  // P0-9: same hole as /state — the SSE stream leaked live task/timer state to
  // any authenticated caller. Authorize once, up front, before opening the
  // stream (re-checking inside the loop would be redundant for a stream whose
  // lifetime is bounded to 5 minutes and whose membership can only be revoked).
  await assertCookTogetherMember(db, sessionId, user.id);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const deadline = Date.now() + 5 * 60 * 1000;
      const send = (obj: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      send({ type: 'hello', sessionId });
      while (Date.now() < deadline) {
        try {
          const ct = await db.query.cookTogetherSessions.findFirst({ where: (row, { eq }) => eq(row.id, sessionId) });
          if (!ct || ct.state === 'ended') {
            send({ type: 'ended' });
            break;
          }
          const tasks = await db.query.sessionTasks.findMany({
            where: (t, { eq }) => eq(t.sessionId, ct.partnerSessionId!),
            orderBy: (t, { asc }) => [asc(t.taskOrder)],
          });
          const timers = await db.query.sessionTimers.findMany({
            where: (t, { eq }) => eq(t.sessionId, ct.partnerSessionId!),
          });
          const active = tasks.find((t) => t.status === 'active');
          send({
            type: 'state',
            state: ct.state,
            currentPosition: active?.taskOrder ?? 0,
            tasks: tasks.map((t) => ({ id: `${t.sessionId}:${t.taskOrder}`, position: t.taskOrder, label: t.label, status: t.status })),
            timers: timers.map((t) => ({ id: t.id, label: t.label, endsAt: t.firesAt, status: t.state })),
          });
        } catch (e) {
          send({ type: 'error', message: e instanceof Error ? e.message : 'state poll failed' });
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      try { controller.close(); } catch { /* closed */ }
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
});

/** Helper: assert the caller is host or participant of the given cook-together
 *  session. Throws 403 otherwise. Returns the session row. */
async function assertCookTogetherMember(db: DbClient, id: string, userId: string) {
  const ct = await db.query.cookTogetherSessions.findFirst({ where: (row, { eq }) => eq(row.id, id) });
  if (!ct || ct.state === 'ended') throw err.notFound('Cook-together session not available');
  if (ct.hostUserId === userId) return ct;
  const part = await db.query.cookTogetherParticipants.findFirst({
    where: (p, { and, eq }) => and(eq(p.sessionId, id), eq(p.userId, userId)),
  });
  if (!part) throw err.forbidden('Not a member of this cook-together session');
  return ct;
}

/** GET /cook-together/:id/messages?since=<iso> — paginated chat history.
 *  Sorted oldest → newest; the `since` cursor gives poll-for-new behavior. */
sharingRoutes.get('/cook-together/:id/messages', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  await assertCookTogetherMember(db, c.req.param('id'), user.id);

  const sinceRaw = c.req.query('since');
  const since = sinceRaw ? new Date(sinceRaw) : null;
  const limitRaw = Number(c.req.query('limit') ?? 100);
  const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, Math.floor(limitRaw))) : 100;
  const where = since
    ? and(eq(s.cookTogetherMessages.sessionId, c.req.param('id')), gt(s.cookTogetherMessages.createdAt, since))
    : eq(s.cookTogetherMessages.sessionId, c.req.param('id'));

  const rows = await db.query.cookTogetherMessages.findMany({
    where,
    orderBy: (m, { asc: a }) => [a(m.createdAt)],
    limit,
  });

  return c.json({
    data: rows.map((m) => ({
      id: m.id,
      senderId: m.senderId,
      senderName: m.senderName,
      body: m.body,
      kind: m.kind,
      createdAt: m.createdAt,
    })),
    realtimeChannel: `cook:${c.req.param('id')}`,
  });
});

/** POST /cook-together/:id/messages — append a chat message.
 *  The companion mobile session screen polls `cook:{id}` state
 *  Realtime for low-latency delivery; this endpoint is the durable backing
 *  store so chat history survives across reconnects.
 *  Server-side plaintext by design (CONTEXT §Sharing Agent: cook-together is
 *  a group activity with an explicit invite). */
sharingRoutes.post('/cook-together/:id/messages', validate(cookMessageSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  await assertCookTogetherMember(db, c.req.param('id'), user.id);

  const parsed = { data: c.get('validated') as { body: string; kind: 'text' | 'system' }, success: true };

  const profile = await db.query.profiles.findFirst({
    where: (p, { eq }) => eq(p.id, user.id),
    columns: { displayName: true },
  });
  const senderName = profile?.displayName ?? 'Cook';

  const [row] = await db
    .insert(s.cookTogetherMessages)
    .values({
      sessionId: c.req.param('id')!,
      senderId: user.id,
      senderName,
      body: parsed.data.body.trim(),
      kind: parsed.data.kind,
    })
    .returning({ id: s.cookTogetherMessages.id, createdAt: s.cookTogetherMessages.createdAt });

  return c.json({
    id: row!.id,
    senderId: user.id,
    senderName,
    body: parsed.data.body.trim(),
    kind: parsed.data.kind,
    createdAt: row!.createdAt,
  }, 201);
});