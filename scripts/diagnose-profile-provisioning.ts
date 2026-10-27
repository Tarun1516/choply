// Minimal local diagnostic; no API server, app migrations, or production DB.
// Run: pnpm exec tsx scripts/diagnose-profile-provisioning.ts
//
// Verifies the FULL production auth path: a throwaway RSA keypair stands in
// for Clerk's and is served as a real JWKS over a localhost HTTP server, so
// middleware/auth.ts's RS256 + createRemoteJWKSet verification runs unmodified.
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import { auth } from '../apps/api/src/middleware/auth';
import { resolve } from 'node:path';

async function main() {
  // ── Stand-in Clerk: RSA keypair + real JWKS over localhost ──
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
  const kid = 'probe-key-1';
  const jwk = await exportJWK(publicKey);
  const jwks = { keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' }] };
  const jwksServer = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(jwks));
  });
  await new Promise<void>((done) => jwksServer.listen(0, '127.0.0.1', done));
  const jwksPort = (jwksServer.address() as AddressInfo).port;

  const env = {
    CLERK_ISSUER: 'https://probe.invalid',
    CLERK_JWKS_URL: `http://127.0.0.1:${jwksPort}/.well-known/jwks.json`,
  };
  const tokenFor = async (sub: string) =>
    new SignJWT({ sub })
      .setProtectedHeader({ alg: 'RS256', kid })
      .setIssuer(env.CLERK_ISSUER)
      .setExpirationTime('5m')
      .sign(privateKey);

  const dir = await mkdtemp(resolve('.profile-probe-'));
  const server = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'local-probe', port: 55436, persistent: false });
  let admin: Pool | undefined;
  let app: Pool | undefined;
  try {
    await server.initialise();
    await server.start();
    admin = new Pool({ connectionString: 'postgres://postgres:local-probe@127.0.0.1:55436/postgres' });
    await admin.query(`
      create role profile_probe login password 'local-probe';
      create function app_current_user_id() returns uuid language sql stable as
        $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;
      create table profiles (id uuid primary key, clerk_id text unique, display_name text, email text);
      alter table profiles enable row level security;
      create policy profiles_select_self on profiles for select using (id = app_current_user_id());
      create policy profiles_update_self on profiles for update using (id = app_current_user_id());
      grant select, insert, update on profiles to profile_probe;
    `);
    app = new Pool({ connectionString: 'postgres://profile_probe:local-probe@127.0.0.1:55436/postgres', max: 1 });
    const client = await app.connect();
    try {
      const id = '00000000-0000-4000-8000-000000000001';
      for (const bound of [false, true]) {
        await client.query("select set_config('app.user_id', $1, false)", [bound ? id : '']);
        const found = await client.query('select id from profiles where clerk_id = $1', ['user_local_probe']);
        console.log(JSON.stringify({ phase: 'lookup', identityBound: bound, rows: found.rowCount }));
        try {
          await client.query('insert into profiles(id,clerk_id,display_name,email) values ($1,$2,$3,$4) on conflict do nothing', [id, 'user_local_probe', 'Probe', 'probe@example.invalid']);
          throw new Error('Unexpected insert success: review diagnostic assumptions');
        } catch (error) {
          const e = error as Error & { code?: string; table?: string; detail?: string };
          console.log(JSON.stringify({ phase: 'insert', identityBound: bound, code: e.code, message: e.message, table: e.table, detail: e.detail }));
          if (e.code !== '42501' || !e.message.includes('row-level security')) throw error;
        }
      }
    } finally { client.release(); }
    console.log('CONFIRMED: direct INSERT remains denied. Testing trusted provisioning through real auth middleware.');
    await admin.query(await readFile('packages/db/drizzle/0009_verified_identity_provisioning.sql', 'utf8'));
    await admin.query('grant execute on function public.provision_verified_clerk_profile(text,text) to profile_probe');
    const connection = postgres('postgres://profile_probe:local-probe@127.0.0.1:55436/postgres', { max: 2 });
    try {
      const db = drizzle(connection);
      const api = new Hono();
      api.use('*', async (c, next) => { c.set('db' as never, db as never); await next(); });
      api.use('*', auth as never);
      api.get('/profile', async (c) => {
        const requestDb = c.get('db' as never) as typeof db;
        const rows = await requestDb.execute(sql`select id, clerk_id from profiles`);
        return c.json(rows);
      });
      const login = async (sub: string) => {
        const result = await api.request('/profile', { headers: { Authorization: `Bearer ${await tokenFor(sub)}` } }, env);
        assert.equal(result.status, 200);
        const rows = await result.json() as Array<{ id: string; clerk_id: string }>;
        assert.equal(rows.length, 1);
        assert.equal(rows[0]!.clerk_id, sub);
        return rows[0]!.id;
      };
      const first = await login('user_first_login');
      assert.equal(await login('user_first_login'), first);
      const second = await login('user_second_login');
      assert.notEqual(first, second);
      assert.equal((await connection`select id from profiles`).length, 0, 'Identity must not leak outside request transaction');
      await admin.query('revoke execute on function public.provision_verified_clerk_profile(text,text) from profile_probe');
      const denied = await api.request('/profile', { headers: { Authorization: `Bearer ${await tokenFor('user_unavailable')}` } }, env);
      assert.ok(denied.status >= 500, 'Provisioning failure must stop the request');
      console.log('PASS: real auth first login, stable repeat ID, second identity, transaction-local cleanup, and fail-closed provisioning.');
    } finally { await connection.end(); }
  } finally {
    await app?.end();
    await admin?.end();
    await server.stop();
    jwksServer.close();
    await rm(dir, { recursive: true, force: true });
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
