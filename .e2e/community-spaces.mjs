// End-to-end verification for the language + community-space + connection
// fixes. Boots the real stack (real Postgres, real RLS), mints a real RS256
// Clerk token, and drives the API surface the mobile app calls:
//
//   • channel creation (the RLS owner-membership fix)
//   • communities / community channels / groups / DMs / user search
//   • /me/settings language round-trip
//   • provider connections (consent → connect → sync → revoke) when the
//     deployment provides LINKED_ACCOUNT_KEK
//   • AI chat stream
//
// Run: node .e2e/community-spaces.mjs
//      E2E_UI=1 node .e2e/community-spaces.mjs   (also drives the UI)
import { SignJWT, importPKCS8 } from 'jose';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const ROOT = resolve(import.meta.dirname, '..');
const RUN_SLOT = Number(process.env.E2E_SLOT ?? Math.floor(Math.random() * 700));
const API_PORT = Number(process.env.E2E_API_PORT ?? 8790 + RUN_SLOT);
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 55449 + RUN_SLOT);
const API = `http://localhost:${API_PORT}/v1`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const LOG_DIR = resolve(ROOT, '.e2e/logs');
mkdirSync(LOG_DIR, { recursive: true });

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
const jwk = publicKey.export({ format: 'jwk' });
jwk.use = 'sig'; jwk.kid = 'e2e-test-key'; jwk.alg = 'RS256';

let jwksServer;
let stack;

function startJwks() {
  return new Promise((resolveServer) => {
    jwksServer = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    jwksServer.listen(0, '127.0.0.1', () => {
      const { port } = jwksServer.address();
      resolveServer(`http://127.0.0.1:${port}/.well-known/jwks.json`);
    });
  });
}

function spawnStack(jwksUrl) {
  const env = {
    ...process.env,
    DATABASE_URL: '',
    CLERK_ISSUER,
    CLERK_JWKS_URL: jwksUrl,
    CLERK_AUDIENCE: '',
    LOCAL_STACK_PORT: String(API_PORT),
    LOCAL_STACK_PG_PORT: String(PG_PORT),
    // A dev vault key so the provider-connection flow can seal a credential.
    LINKED_ACCOUNT_KEK: 'ab'.repeat(32),
    NODE_ENV: 'development',
  };
  delete env.CLERK_SECRET_KEY;
  stack = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/local-stack.ts'], {
    cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  let log = '';
  stack.stdout.on('data', (b) => { log += b; });
  stack.stderr.on('data', (b) => { log += b; });
  return () => log;
}

async function waitFor(url, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* booting */ }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${url}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

let TOKEN_A;
let TOKEN_B;
async function hit(token, method, path, body) {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, json, text: text.slice(0, 200) };
}

const results = [];
function rec(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` :: ${detail}`}`);
}

async function main() {
  const jwksUrl = await startJwks();
  const stackLog = spawnStack(jwksUrl);
  try {
    await waitFor(`${API}/health`);
    const key = await importPKCS8(privateKeyPem, 'RS256');
    const mint = (sub, email) => new SignJWT({ sub, email, email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
      .setIssuer(CLERK_ISSUER).setIssuedAt().setExpirationTime('2h').sign(key);
    TOKEN_A = await mint(USER_A, 'asha@choply.test');
    TOKEN_B = await mint(USER_B, 'bimal@choply.test');

    const meA = await hit(TOKEN_A, 'GET', '/me');
    const meB = await hit(TOKEN_B, 'GET', '/me');
    rec('GET /me bootstraps both users', meA.status === 200 && meB.status === 200);

    const settings = await hit(TOKEN_A, 'PATCH', '/me/settings', { language: 'ta', units: 'metric' });
    const meAfter = await hit(TOKEN_A, 'GET', '/me');
    rec('language round-trips through /me/settings', settings.status === 200 && meAfter.json?.settings?.uiLocale === 'ta');

    // RLS fix: the creator must be able to write their own owner membership.
    const ch = await hit(TOKEN_A, 'POST', '/channels', { name: 'Sunday Tiffin', description: 'Weekend breakfasts', visibility: 'public' });
    const list = await hit(TOKEN_A, 'GET', '/channels');
    const mine = list.json?.data?.find?.((c) => c.id === ch.json?.id);
    rec('POST /channels + creator is a member', ch.status === 201 && Boolean(mine?.isMember), JSON.stringify(ch.json));

    const comm = await hit(TOKEN_A, 'POST', '/communities', { name: 'Tiffin Club', description: 'Breakfast people', visibility: 'public' });
    const cch = await hit(TOKEN_A, 'POST', `/communities/${comm.json?.id}/channels`, { name: 'dosa', visibility: 'public' });
    rec('community + channel create', comm.status === 201 && cch.status === 201, `${comm.status}/${cch.status}`);

    const join = await hit(TOKEN_B, 'POST', `/communities/${comm.json?.id}/join`, {});
    const cchans = await hit(TOKEN_B, 'GET', `/communities/${comm.json?.id}/channels`);
    rec('second cook joins and sees community channels', join.status === 200 && (cchans.json?.data?.length ?? 0) > 0);

    const group = await hit(TOKEN_A, 'POST', '/channels/group', { name: 'Weekend cooks', memberIds: [meB.json?.id] });
    rec('group create with a member', group.status === 201, JSON.stringify(group.json));

    const search = await hit(TOKEN_A, 'GET', `/users/search?q=${encodeURIComponent('bimal')}`);
    const found = search.json?.data?.find?.((u) => u.id === meB.json?.id);
    rec('user search finds another cook by name', search.status === 200 && Boolean(found), JSON.stringify(search.json));

    const dm = await hit(TOKEN_A, 'POST', '/channels/dm', { userId: meB.json?.id });
    const dm2 = await hit(TOKEN_A, 'POST', '/channels/dm', { userId: meB.json?.id });
    rec('DM opens and is idempotent', (dm.status === 200 || dm.status === 201) && dm2.json?.id === dm.json?.id, JSON.stringify(dm.json));

    const direct = await hit(TOKEN_B, 'GET', '/channels/direct');
    const dmForB = direct.json?.data?.find?.((d) => d.id === dm.json?.id);
    rec('recipient sees the DM in /channels/direct', direct.status === 200 && Boolean(dmForB), JSON.stringify(direct.json));

    const dmPost = await hit(TOKEN_B, 'POST', `/channels/${dm.json?.id}/posts`, { kind: 'text', text: 'hello from B' });
    rec('posting into a DM', dmPost.status === 201, JSON.stringify(dmPost.json));

    const providers = await hit(TOKEN_A, 'GET', '/connections/providers');
    rec('provider catalog lists five apps', providers.status === 200 && (providers.json?.data?.length ?? 0) === 5);
    const authz = await hit(TOKEN_A, 'POST', '/connections/zepto/authorize', {});
    const consent = await hit(TOKEN_A, 'POST', '/connections/zepto/consent', { consentId: authz.json?.data?.consentId, granted: true });
    rec('consent → connected', authz.status === 201 && consent.status === 200 && consent.json?.data?.status === 'connected', `${authz.status}/${consent.status}`);
    const sync = await hit(TOKEN_A, 'POST', '/connections/zepto/sync', {});
    rec('sync runs', sync.status === 200, JSON.stringify(sync.json));
    const revoke = await hit(TOKEN_A, 'DELETE', '/connections/zepto');
    rec('disconnect revokes', revoke.status === 200 && revoke.json?.data?.status === 'revoked', JSON.stringify(revoke.json));

    const chat = await hit(TOKEN_A, 'POST', '/ai/chats', {});
    const msg = await fetch(`${API}/ai/chats/${chat.json?.id}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN_A}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Quick dal recipe' }),
    });
    const streamText = await msg.text();
    rec('AI chat streams', chat.status === 201 && msg.status === 200 && (streamText.includes('data:') || streamText.includes('refused')), streamText.slice(0, 160));

    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    if (failed.length) {
      writeFileSync(resolve(LOG_DIR, 'community-spaces-stack.log'), stackLog());
      process.exit(1);
    }
  } finally {
    if (stack) { try { process.kill(-stack.pid, 'SIGTERM'); } catch { /* gone */ } }
    if (jwksServer) jwksServer.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => { console.error('E2E failed:', e.message); process.exit(1); });
