// Agreed seam: real API routes + PostgreSQL + client crypto. No DB doubles.
// Setup failures fail the test; a missing binary is not a successful test.
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { Hono } from 'hono';
import * as schema from '@choply/db';
import { meRoutes } from '../routes/me';
import { sharingRoutes } from '../routes/sharing';
import { recipeRoutes } from '../routes/recipes';
import { ApiError, sendError, err } from '../middleware/errors';
// Load the real browser module at runtime without applying Workers' incompatible
// WebCrypto ambient declarations to the mobile compilation unit.
const { createVaultMaterial, toHex, b64ToBytes, generateDek, wrapDekWithUmk, unwrapDek, sealRecipeBody, openRecipeBody, deriveKek, hmacSha256, generateRecoveryPhrase, restoreFromPhrase } = await vi.importActual<{
  createVaultMaterial(phrase: string[]): Promise<{ umkB64: string; publicKeyB64: string; saltB64: string; wrappedUmkB64: string; wrappedIdentityPrivkeyB64: string; verifyTagHex: string }>;
  toHex(bytes: Uint8Array): string;
  b64ToBytes(value: string): Uint8Array;
  generateDek(): string;
  wrapDekWithUmk(dek: string, umk: string): Promise<string>;
  unwrapDek(wrapped: string, umk: string): Promise<string>;
  sealRecipeBody(body: string, dek: string): Promise<{ bodyCiphertextB64: string; wrappedRckB64: string }>;
  openRecipeBody(body: string, wrapped: string, dek: string): Promise<string>;
  deriveKek(secret: string, saltB64: string): Promise<Uint8Array>;
  hmacSha256(keyBytes: Uint8Array, message: string): Promise<Uint8Array>;
  generateRecoveryPhrase(): string[];
  restoreFromPhrase(phrase: string[], backup: { salt: string; wrappedUmk: string; wrappedIdentityPrivkey: string; version: number }): Promise<{ umkB64: string; identityPrivkeyPkcs8B64: string }>;
}>('../../../mobile/lib/crypto');
import type { Env } from '../env';

const USER = '00000000-0000-4000-8000-aaaaaaaaaaaa';
const RECIPE = '00000000-0000-4000-8000-bbbbbbbbbbbb';
const root = resolve(process.cwd(), '../..');
const PORT = Number(process.env.VAULT_TEST_PG_PORT ?? 55000 + Math.floor(Math.random() * 900));
const directory = mkdtempSync(resolve(tmpdir(), 'choply-vault-recovery-'));
let STARTED = false;
const pg = new EmbeddedPostgres({ databaseDir: directory, user: 'postgres', password: 'postgres', port: PORT, persistent: false });
const connection = postgres(`postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`, { max: 1, prepare: false });
const db = drizzle(connection, { schema });
const app = new Hono<{ Bindings: Env }>();
app.use('*', async (c, next) => {
  c.set('user', { id: USER, role: 'authenticated', email: 'test@example.com' });
  // Match the authenticated route transaction: an error rolls back all writes.
  await db.transaction(async (tx) => {
    c.set('db', tx);
    await next();
    if (c.error) throw c.error;
  });
});
app.route('/me', meRoutes);
app.route('/', sharingRoutes);
app.route('/recipes', recipeRoutes);
app.onError((e, c) => sendError(c, e instanceof ApiError ? e : err.internal(String(e))));
const post = (path: string, body: unknown) => app.request(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

beforeAll(async () => {
  await pg.initialise();
  await pg.start();
  STARTED = true;
  await connection.unsafe(`CREATE EXTENSION citext; CREATE EXTENSION pg_trgm;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE app_user;`);
  const files = [
    'drizzle/0007_neon_rls_session_var.sql',
    'drizzle/0000_fluffy_vertigo.sql', 'drizzle/0001_vault_rotation_ingredient_idx.sql',
    'drizzle/0002_enterprise_m6.sql', 'drizzle/0003_cook_together_messages.sql',
    'drizzle/0004_user_blocks.sql', 'drizzle/0005_minutes_budget.sql',
    'drizzle/0008_profiles_clerk_id.sql', 'drizzle/0009_verified_identity_provisioning.sql',
    'drizzle/0010_recipes_current_version.sql', 'drizzle/0011_recipe_children_write_policies.sql',
    'drizzle/0012_schema_drift_columns.sql', 'drizzle/0013_vault_dek_backup.sql', 'drizzle/0014_vault_archives.sql',
    // 0022 adds recipes.tags, which the recipes read mapper now selects.
    // 0029 adds profiles.vault_enabled_at, stamped by /me/vault/enable (§9.2 nag).
    'drizzle/0022_recipe_tags.sql', 'drizzle/0029_profile_vault_enabled_at.sql', 'sql/hardening.sql',
  ];
  for (const file of files) {
    // Embedded PG lacks pgvector. This suite does not exercise vector search.
    const sql = readFileSync(resolve(root, 'packages/db', file), 'utf8')
      .replace(/vector\(3072\)/g, 'text')
      .replace(/create extension if not exists vector;/gi, '')
      .replace(/create index if not exists memories_embedding_hnsw[\s\S]*?with \([^\n]*\n?\);/gi, '');
    await connection.unsafe(sql);
  }
  await connection`INSERT INTO profiles (id, display_name) VALUES (${USER}, 'Vault test')`;
  await db.insert(schema.subscriptions).values({ userId: USER, planTier: 'pro', status: 'active', rail: 'razorpay', term: 'monthly' });
  await connection`INSERT INTO recipes (id, owner_id, created_by, title, body)
    VALUES (${RECIPE}, ${USER}, ${USER}, 'Dal', '{"steps":["Simmer lentils"]}')`;
}, 120000);

afterAll(async () => {
  // Best-effort: a beforeAll that failed (port taken) never started the server,
  // and calling stop() then throws and leaves the postgres child running,
  // squatting the port for every later run.
  try { await connection.end(); } catch { /* already closed */ }
  if (STARTED) {
    try { await pg.stop(); } catch (e) { console.error("embedded postgres did not stop cleanly:", e); }
  }
  rmSync(directory, { recursive: true, force: true });
}, 30000);

it('recovers after losing the device DEK between envelope upload and finalization', async () => {
  // A recovered UMK models unlocking with the recovery phrase on a new device.
  const material = await createVaultMaterial(['12345678', '23456789', '34567890', '45678901', '56789012', '67890123', '78901234', '89012345']);
  const recoveredUmk = material.umkB64;
  const setup = await app.request('/me/keys', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      boxPubkey: toHex(b64ToBytes(material.publicKeyB64)),
      salt: toHex(b64ToBytes(material.saltB64)),
      wrappedUmk: toHex(b64ToBytes(material.wrappedUmkB64)),
      wrappedIdentityPrivkey: toHex(b64ToBytes(material.wrappedIdentityPrivkeyB64)),
      verifyTag: material.verifyTagHex,
    }),
  });
  expect(setup.status, await setup.clone().text()).toBe(201);
  // Child + history rows carrying plaintext that finalization must wipe.
  await connection`INSERT INTO recipe_ingredients (recipe_id, line_order, name, quantity, unit)
    VALUES (${RECIPE}, 1, 'lentils', 200, 'g')`;
  await connection`INSERT INTO recipe_steps (recipe_id, step_order, text) VALUES (${RECIPE}, 1, 'Simmer lentils')`;
  await connection`INSERT INTO recipe_versions (recipe_id, version, body, diff_summary, created_by)
    VALUES (${RECIPE}, 1, '{"steps":["v1"]}', 'initial', ${USER})`;
  const plaintext = '{"steps":["Simmer lentils"]}';
  let upload: { bodyCiphertextB64: string; wrappedRckB64: string; dekWrappedB64: string };
  const crash = new Error('simulated process death');
  await expect((async () => {
    const deviceDek = generateDek();
    const wrapped = await wrapDekWithUmk(deviceDek, recoveredUmk);
    const sealed = await sealRecipeBody(plaintext, deviceDek);
    upload = { bodyCiphertextB64: sealed.bodyCiphertextB64, wrappedRckB64: sealed.wrappedRckB64, dekWrappedB64: wrapped };
    const response = await post('/me/vault/migrate', { dekWrappedB64: wrapped, algorithm: 'aes-256-gcm' });
    expect(response.status, await response.clone().text()).toBe(200);
    // deviceDek is scoped to this process: subsequent recovery cannot reuse it.
    throw crash;
  })()).rejects.toBe(crash);

  // Recovery must fetch persisted opaque material, not a cached local DEK.
  const recovered = await app.request('/me/keys');
  expect(recovered.status).toBe(200);
  const backup = await recovered.json() as { dekWrappedB64?: string };
  expect(backup.dekWrappedB64, 'uploaded DEK envelope must survive device loss').toBeTruthy();
  const newDeviceDek = await unwrapDek(backup.dekWrappedB64!, recoveredUmk);
  expect(await openRecipeBody(upload!.bodyCiphertextB64, upload!.wrappedRckB64, newDeviceDek)).toBe(plaintext);
  const finalized = await post(`/recipes/${RECIPE}/finalize-encryption`, upload!);
  // This upload omits the distinct historical version and ingredients. It
  // must NOT be allowed to erase them merely because ciphertext was supplied.
  expect(finalized.status).toBe(409);
  const [stored] = await connection`SELECT body, body_ciphertext, vault_encrypted FROM recipes WHERE id = ${RECIPE}`;
  expect(stored?.body).toEqual({ steps: ['Simmer lentils'] });
  expect(stored?.body_ciphertext).toBeNull();
  expect(stored?.vault_encrypted).toBe(false);
  const detail = await app.request(`/recipes/${RECIPE}`);
  expect(detail.status).toBe(200);
  const view = await detail.json() as { ingredients: unknown[]; steps: Array<{ text: string }> };
  expect(view.ingredients).toContainEqual({ name: 'lentils', quantity: 200, unit: 'g' });
  expect(view.steps[0]?.text).toBe('Simmer lentils');
  const [history] = await connection`SELECT body, diff_summary FROM recipe_versions WHERE recipe_id = ${RECIPE} AND version = 1`;
  expect(history?.body).toEqual({ steps: ['v1'] });
  expect(history?.diff_summary).toBe('initial');
  const [count] = await connection`SELECT count(*) FROM recipe_key_envelopes WHERE recipe_id = ${RECIPE}`;
  expect(count?.count).toBe('0');
});

it('rejects a complete-looking draft upload that would lose children and historical diffs', async () => {
  const id = '00000000-0000-4000-8000-eeeeeeeeeeee';
  const umk = generateDek();
  const dek = generateDek();
  const wrapped = await wrapDekWithUmk(dek, umk);
  await connection`UPDATE user_key_backups SET dek_wrapped_b64 = ${wrapped} WHERE user_id = ${USER}`;
  await connection`INSERT INTO recipes (id, owner_id, created_by, title, body, servings)
    VALUES (${id}, ${USER}, ${USER}, 'Stew', '{"steps":["current"]}', 2)`;
  await connection`INSERT INTO recipe_ingredients (recipe_id, line_order, name, quantity, unit)
    VALUES (${id}, 1, 'carrots', 3, 'pcs')`;
  await connection`INSERT INTO recipe_steps (recipe_id, step_order, text) VALUES (${id}, 1, 'Brown meat')`;
  await connection`INSERT INTO recipe_versions (recipe_id, version, body, diff_summary, created_by)
    VALUES (${id}, 1, '{"steps":["v1"]}', 'initial', ${USER})`;
  const sealedCurrent = await sealRecipeBody('{"steps":["current"]}', dek);
  const sealedHistory = await sealRecipeBody('{"steps":["v1"]}', dek);
  const [before] = await connection`SELECT updated_at FROM recipes WHERE id = ${id}`;
  // The removed draft accepted this timestamp plus version coverage, although
  // the ciphertext omits carrots, Brown meat, and the historical diff summary.
  const payload = {
    bodyCiphertextB64: sealedCurrent.bodyCiphertextB64,
    wrappedRckB64: sealedCurrent.wrappedRckB64,
    dekWrappedB64: wrapped,
    concurrencyTokenB64: Buffer.from(`${id}:${new Date(before!.updated_at).toISOString()}`).toString('base64'),
    versionSnapshots: [{ version: 1, ...sealedHistory }],
  };
  const response = await post(`/recipes/${id}/finalize-encryption`, payload);
  expect(response.status, await response.clone().text()).toBe(400); // unsupported draft fields
  const [row] = await connection`SELECT body, body_ciphertext, vault_encrypted FROM recipes WHERE id = ${id}`;
  expect(row?.body).toEqual({ steps: ['current'] });
  expect(row?.body_ciphertext).toBeNull();
  expect(row?.vault_encrypted).toBe(false);
  const [ingredient] = await connection`SELECT name, quantity, unit FROM recipe_ingredients WHERE recipe_id = ${id}`;
  expect(ingredient).toMatchObject({ name: 'carrots', quantity: '3', unit: 'pcs' });
  const [step] = await connection`SELECT text FROM recipe_steps WHERE recipe_id = ${id}`;
  expect(step?.text).toBe('Brown meat');
  const [version] = await connection`SELECT body, body_ciphertext, diff_summary FROM recipe_versions WHERE recipe_id = ${id} AND version = 1`;
  expect(version?.body).toEqual({ steps: ['v1'] });
  expect(version?.body_ciphertext).toBeNull();
  expect(version?.diff_summary).toBe('initial');
  const [envCount] = await connection`SELECT count(*) FROM recipe_key_envelopes WHERE recipe_id = ${id}`;
  expect(envCount?.count).toBe('0');
});

it('keeps a newer edit intact while new finalization remains guarded', async () => {
  const id = '00000000-0000-4000-8000-ffffffffff0f';
  const umk = generateDek();
  const dek = generateDek();
  const wrapped = await wrapDekWithUmk(dek, umk);
  await connection`UPDATE user_key_backups SET dek_wrapped_b64 = ${wrapped} WHERE user_id = ${USER}`;
  await connection`INSERT INTO recipes (id, owner_id, created_by, title, body, updated_at)
    VALUES (${id}, ${USER}, ${USER}, 'Curry', '{"steps":["original"]}', now() - interval '1 hour')`;
  const stale = await sealRecipeBody('{"steps":["older edit"]}', dek);
  // This exercises the blanket safety guard, not atomic concurrency handling.
  await connection`UPDATE recipes SET body = '{"steps":["newer edit"]}', updated_at = now() WHERE id = ${id}`;
  const payload = {
    bodyCiphertextB64: stale.bodyCiphertextB64,
    wrappedRckB64: stale.wrappedRckB64,
    dekWrappedB64: wrapped,
  };
  const response = await post(`/recipes/${id}/finalize-encryption`, payload);
  expect(response.status).toBe(409);
  const [row] = await connection`SELECT body, body_ciphertext, vault_encrypted FROM recipes WHERE id = ${id}`;
  expect(row?.body).toEqual({ steps: ['newer edit'] });
  expect(row?.vault_encrypted).toBe(false);
});


it('restores the persisted DEK and backup on a fresh device after phrase recovery', async () => {
  // Seed the account exactly as a real setup did (no in-test material reuse):
  // a phrase-derived KEK wraps the UMK; identity key + DEK envelope follow.
  const phrase = generateRecoveryPhrase();
  const material = await createVaultMaterial(phrase);
  const setup = await app.request('/me/keys', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      boxPubkey: toHex(b64ToBytes(material.publicKeyB64)),
      salt: toHex(b64ToBytes(material.saltB64)),
      wrappedUmk: toHex(b64ToBytes(material.wrappedUmkB64)),
      wrappedIdentityPrivkey: toHex(b64ToBytes(material.wrappedIdentityPrivkeyB64)),
      verifyTag: material.verifyTagHex,
    }),
  });
  expect(setup.status, await setup.clone().text()).toBe(201);
  const recoveryDek = generateDek();
  const recoveryWrapped = await wrapDekWithUmk(recoveryDek, material.umkB64);
  await connection`UPDATE user_key_backups SET dek_wrapped_b64 = ${recoveryWrapped} WHERE user_id = ${USER}`;
  // A wrong phrase must be rejected by the server's timing-safe tag check.
  const wrong = await post('/me/keys/recovery-check', { proof: 'f'.repeat(64) });
  expect(wrong.status).toBe(403);
  const kek = await deriveKek(phrase.join(''), material.saltB64);
  const proof = toHex(await hmacSha256(kek, 'choply-recovery-check'));
  const response = await post('/me/keys/recovery-check', { proof });
  expect(response.status, await response.clone().text()).toBe(200);
  const backup = await response.json() as {
    salt: string; wrappedUmk: string; wrappedIdentityPrivkey: string; dekWrappedB64: string | null; version: number;
  };
  expect(backup.version).toBe(1);
  // Client-side restore: phrase → KEK → unwrap UMK + identity key.
  const restored = await restoreFromPhrase(phrase, {
    salt: backup.salt, wrappedUmk: backup.wrappedUmk, wrappedIdentityPrivkey: backup.wrappedIdentityPrivkey, version: backup.version,
  });
  expect(restored.umkB64).toBe(material.umkB64);
  // The persisted DEK envelope must decrypt with the recovered UMK — the same
  // key the device will reuse; no fresh DEK may replace the stored one.
  const dek = await unwrapDek(backup.dekWrappedB64!, restored.umkB64);
  expect(dek).toBe(recoveryDek);
});

it('exports all recipe rows and historical diffs for a lossless client-encrypted archive', async () => {
  const id = '00000000-0000-4000-8000-eeeeeeeeeee2';
  await connection`INSERT INTO recipes (id, owner_id, created_by, title, body)
    VALUES (${id}, ${USER}, ${USER}, 'Stew archive', '{"steps":["current"]}')`;
  await connection`INSERT INTO recipe_ingredients (recipe_id, line_order, name, quantity)
    VALUES (${id}, 1, 'carrots', 3)`;
  await connection`INSERT INTO recipe_steps (recipe_id, step_order, text) VALUES (${id}, 1, 'Brown meat')`;
  await connection`INSERT INTO recipe_versions (recipe_id, version, body, diff_summary, created_by)
    VALUES (${id}, 1, '{"steps":["v1"]}', 'initial', ${USER})`;
  await connection`UPDATE recipe_ingredients SET group_header = 'Vegetables', optional = true WHERE recipe_id = ${id}`;
  await connection`UPDATE recipe_steps SET timer_seconds = 45, expected_state = 'golden' WHERE recipe_id = ${id}`;
  await connection`UPDATE recipe_versions SET diff = '{"old":"raw","new":"golden"}' WHERE recipe_id = ${id}`;
  await connection`INSERT INTO recipe_versions (recipe_id, version, body, diff_summary, created_by)
    VALUES (${id}, 2, '{"steps":["v2"]}', 'second edit', ${USER})`;
  const response = await app.request(`/recipes/${id}/migration-snapshot`);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const snapshot = await response.json();
  const dek = generateDek();
  const sealed = await sealRecipeBody(JSON.stringify(snapshot), dek);
  const archive = JSON.parse(await openRecipeBody(sealed.bodyCiphertextB64, sealed.wrappedRckB64, dek));
  expect(archive.format).toBe('choply-vault-snapshot-v1');
  expect(archive.recipe).toMatchObject({ id, body: { steps: ['current'] } });
  expect(archive.ingredients).toEqual([expect.objectContaining({ name: 'carrots', quantity: 3, group_header: 'Vegetables', optional: true })]);
  expect(archive.steps).toEqual([expect.objectContaining({ text: 'Brown meat', timer_seconds: 45, expected_state: 'golden' })]);
  expect(archive.versions).toEqual([
    expect.objectContaining({ version: 1, body: { steps: ['v1'] }, diff_summary: 'initial', diff: { old: 'raw', new: 'golden' } }),
    expect.objectContaining({ version: 2, body: { steps: ['v2'] }, diff_summary: 'second edit' }),
  ]);
  // Read/export is non-destructive: sealing the archive changes no server row.
  const again = await app.request(`/recipes/${id}/migration-snapshot`);
  expect(await again.json()).toEqual(snapshot);
});

it('finalizes a full snapshot archive atomically: encrypted copy durable, plaintext wiped, retry idempotent', async () => {
  const id = '00000000-0000-4000-8000-eeeeeeeeeeab';
  await connection`INSERT INTO recipes (id, owner_id, created_by, title, body)
    VALUES (${id}, ${USER}, ${USER}, 'Final stew', '{"steps":["current"]}')`;
  await connection`INSERT INTO recipe_ingredients (recipe_id, line_order, name, quantity, unit)
    VALUES (${id}, 1, 'carrots', 3, 'pcs')`;
  await connection`INSERT INTO recipe_steps (recipe_id, step_order, text) VALUES (${id}, 1, 'Brown meat')`;
  await connection`INSERT INTO recipe_versions (recipe_id, version, body, diff_summary, created_by)
    VALUES (${id}, 1, '{"steps":["v1"]}', 'initial', ${USER})`;
  await connection`INSERT INTO recipe_versions (recipe_id, version, body, diff_summary, created_by)
    VALUES (${id}, 2, '{"steps":["v2"]}', 'edited', ${USER})`;

  // Real client flow: read the snapshot (+ token) from the SAME endpoints the app uses.
  const snapResponse = await app.request(`/recipes/${id}/migration-snapshot`);
  expect(snapResponse.status, await snapResponse.clone().text()).toBe(200);
  const snapshot = await snapResponse.json() as { token: string; recipe: { id: string }; ingredients: unknown[]; steps: unknown[]; versions: unknown[] };
  expect(snapshot.token).toHaveLength(64);
  const dek = generateDek();
  const umk = generateDek();
  const wrappedDek = await wrapDekWithUmk(dek, umk);
  await connection`UPDATE user_key_backups SET dek_wrapped_b64 = ${wrappedDek} WHERE user_id = ${USER}`;
  const sealed = await sealRecipeBody(JSON.stringify(snapshot), dek);
  const payload = {
    archiveCiphertextB64: sealed.bodyCiphertextB64,
    wrappedArchiveKeyB64: sealed.wrappedRckB64,
    dekWrappedB64: wrappedDek,
    token: snapshot.token,
  };
  const finalized = await post(`/recipes/${id}/finalize-archive`, payload);
  expect(finalized.status, await finalized.clone().text()).toBe(200);

  // Encrypted archive is durable; plaintext wiped transactionally.
  const [row] = await connection`SELECT body, vault_encrypted FROM recipes WHERE id = ${id}`;
  expect(row?.body).toBeNull();
  expect(row?.vault_encrypted).toBe(true);
  const [arch] = await connection`SELECT archive_ciphertext FROM recipe_vault_archives WHERE recipe_id = ${id}`;
  expect(arch?.archive_ciphertext).toBe(payload.archiveCiphertextB64);
  const [ing] = await connection`SELECT name FROM recipe_ingredients WHERE recipe_id = ${id}`;
  expect(ing?.name).toBeNull();
  const [step] = await connection`SELECT text FROM recipe_steps WHERE recipe_id = ${id}`;
  expect(step?.text).toBe('');
  const [count] = await connection`SELECT count(*) FROM recipe_versions WHERE recipe_id = ${id} AND body IS NOT NULL`;
  expect(count?.count).toBe('0');

  // The standard read path now serves the encrypted archive (vault-encrypted),
  // with the wrapped archive key envelope — so a device can decrypt on the next
  // fetch with only its DEK.
  const detail = await app.request(`/recipes/${id}`);
  expect(detail.status).toBe(200);
  const materialized = await detail.json() as { vaultEncrypted: boolean; bodyCiphertextB64: string | null; wrappedRckB64: string | null };
  expect(materialized.vaultEncrypted).toBe(true);
  expect(materialized.bodyCiphertextB64).toBe(payload.archiveCiphertextB64);
  expect(materialized.wrappedRckB64).toBe(payload.wrappedArchiveKeyB64);
  // On-device decryption of the served archive reproduces the full snapshot.
  const reopened = JSON.parse(await openRecipeBody(materialized.bodyCiphertextB64!, materialized.wrappedRckB64!, dek));
  expect(reopened.recipe).toMatchObject({ id, body: { steps: ['current'] } });
  expect(reopened.ingredients).toEqual([expect.objectContaining({ name: 'carrots' })]);
  expect(reopened.versions).toHaveLength(2);

  // Idempotent retry with identical archive → 200, no writes.
  const [before] = await connection`SELECT count(*) AS n FROM recipe_vault_archives WHERE recipe_id = ${id}`;
  const retry = await post(`/recipes/${id}/finalize-archive`, payload);
  expect(retry.status).toBe(200);
  const [after] = await connection`SELECT count(*) AS n FROM recipe_vault_archives WHERE recipe_id = ${id}`;
  expect(after?.n).toBe(before?.n);
});

it('rejects an archive sealed against a stale snapshot and preserves every plaintext row', async () => {
  const id = '00000000-0000-4000-8000-eeeeeeeeeeac';
  await connection`INSERT INTO recipes (id, owner_id, created_by, title, body)
    VALUES (${id}, ${USER}, ${USER}, 'Racing stew', '{"steps":["as read"]}')`;
  await connection`INSERT INTO recipe_ingredients (recipe_id, line_order, name) VALUES (${id}, 1, 'lentils')`;
  // Client reads the snapshot + token…
  const before = await app.request(`/recipes/${id}/migration-snapshot`);
  const beforeSnap = await before.json() as { token: string };
  // …then a concurrent edit lands before the finalize.
  await connection`UPDATE recipes SET body = '{"steps":["edited later"]}', updated_at = now() WHERE id = ${id}`;
  const dek = generateDek();
  const wrappedDek = await wrapDekWithUmk(dek, generateDek());
  const sealed = await sealRecipeBody('{"steps":["as read"]}', dek);
  const response = await post(`/recipes/${id}/finalize-archive`, {
    archiveCiphertextB64: sealed.bodyCiphertextB64,
    wrappedArchiveKeyB64: sealed.wrappedRckB64,
    dekWrappedB64: wrappedDek,
    token: beforeSnap.token,
  });
  expect(response.status).toBe(409);
  const [row] = await connection`SELECT body, vault_encrypted FROM recipes WHERE id = ${id}`;
  expect(row?.body).toEqual({ steps: ['edited later'] });
  expect(row?.vault_encrypted).toBe(false);
  const [ing] = await connection`SELECT name FROM recipe_ingredients WHERE recipe_id = ${id}`;
  expect(ing?.name).toBe('lentils'); // nothing lost
  const [arch] = await connection`SELECT count(*) AS n FROM recipe_vault_archives WHERE recipe_id = ${id}`;
  expect(arch?.n).toBe('0');
});

it('rejects raw key material on the archive path with 400 (strict schema)', async () => {
  const id = '00000000-0000-4000-8000-eeeeeeeeeead';
  await connection`INSERT INTO recipes (id, owner_id, created_by, title, body)
    VALUES (${id}, ${USER}, ${USER}, 'Raw probe', '{"steps":[]}')`;
  const response = await post(`/recipes/${id}/finalize-archive`, {
    archiveCiphertextB64: 'c2VhbGVk',
    wrappedArchiveKeyB64: 'd3JhcHBlZA==',
    dekWrappedB64: 'd3JhcHBlZA==',
    token: 'a'.repeat(64),
    rckB64: 'raw-unwrapped-rck', // must be rejected
  });
  expect(response.status).toBe(400);
  const [row] = await connection`SELECT vault_encrypted FROM recipes WHERE id = ${id}`;
  expect(row?.vault_encrypted).toBe(false); // nothing written
});

it('denies snapshot export for other owners, workspace recipes, deleted recipes and free accounts', async () => {
  const other = '00000000-0000-4000-8000-aaaaaaaaaaa2';
  await connection`INSERT INTO profiles (id, display_name) VALUES (${other}, 'Other owner')`;
  const ids = ['00000000-0000-4000-8000-eeeeeeeeee03', '00000000-0000-4000-8000-eeeeeeeeee04', '00000000-0000-4000-8000-eeeeeeeeee05'];
  await connection`INSERT INTO recipes (id, owner_id, created_by, title) VALUES (${ids[0]!}, ${other}, ${other}, 'Private')`;
  await connection`INSERT INTO recipes (id, owner_id, created_by, title, workspace_id)
    VALUES (${ids[1]!}, ${USER}, ${USER}, 'Workspace', ${other})`;
  await connection`INSERT INTO recipes (id, owner_id, created_by, title, deleted_at)
    VALUES (${ids[2]!}, ${USER}, ${USER}, 'Deleted', now())`;
  for (const id of ids) {
    const response = await app.request(`/recipes/${id}/migration-snapshot`);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain('"snapshot"');
  }
  await connection`UPDATE subscriptions SET plan_tier = 'free' WHERE user_id = ${USER}`;
  try {
    expect((await app.request(`/recipes/${RECIPE}/migration-snapshot`)).status).toBe(402);
  } finally {
    await connection`UPDATE subscriptions SET plan_tier = 'pro' WHERE user_id = ${USER}`;
  }
});

it('accepts an exact retry of an already committed ciphertext without changing data', async () => {
  const id = '00000000-0000-4000-8000-cccccccccccc';
  const umk = generateDek();
  const dek = generateDek();
  const wrapped = await wrapDekWithUmk(dek, umk);
  const sealed = await sealRecipeBody('{"steps":["Rest dough"]}', dek);
  // Seed a committed encrypted recipe, not a successful migration operation.
  await connection`UPDATE user_key_backups SET dek_wrapped_b64 = ${wrapped} WHERE user_id = ${USER}`;
  await connection`INSERT INTO recipes (id, owner_id, created_by, title, vault_encrypted, body_ciphertext)
    VALUES (${id}, ${USER}, ${USER}, 'Bread', true, ${sealed.bodyCiphertextB64})`;
  await db.insert(schema.recipeKeyEnvelopes).values({ recipeId: id, principalType: 'user', principalId: USER,
    wrappedRck: sealed.wrappedRckB64, algorithm: 'aes-256-gcm', createdBy: USER });
  const payload = { bodyCiphertextB64: sealed.bodyCiphertextB64, wrappedRckB64: sealed.wrappedRckB64, dekWrappedB64: wrapped };
  const response = await post(`/recipes/${id}/finalize-encryption`, payload);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(await response.json()).toMatchObject({ finalized: true, recipeId: id });
  const detail = await app.request(`/recipes/${id}`);
  const view = await detail.json() as { bodyCiphertextB64: string; wrappedRckB64: string };
  expect(await openRecipeBody(view.bodyCiphertextB64, view.wrappedRckB64, dek)).toBe('{"steps":["Rest dough"]}');
  const other = await sealRecipeBody('{"steps":["Overwrite"]}', dek);
  expect((await post(`/recipes/${id}/finalize-encryption`, { ...payload, bodyCiphertextB64: other.bodyCiphertextB64 })).status).toBe(409);
});
