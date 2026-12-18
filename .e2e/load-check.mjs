// Load check (Phase 8): a 1000-message channel with 50 members, timed.
//
// Boots the real stack (embedded Postgres + Hono API), seeds the volume
// directly in Postgres (fixtures as superuser bypass RLS on purpose; the
// reads below run through the API as a real member), then times the hot
// reads. The budgets are generous on purpose: this catches pathological
// blowups (an N+1 over 1000 rows, a missing index), not micro-regressions.
//
// Run: node_modules/.bin/tsx .e2e/load-check.mjs
import { SignJWT, importPKCS8 } from 'jose';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const RUN_SLOT = Number(process.env.E2E_SLOT ?? 500 + Math.floor(Math.random() * 300));
const API_PORT = Number(process.env.E2E_API_PORT ?? 8790 + RUN_SLOT);
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 55449 + RUN_SLOT);
const API = `http://localhost:${API_PORT}/v1`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';
const USER_A = '11111111-1111-4111-8111-111111111111';
const LOG_DIR = resolve(ROOT, '.e2e/logs');
mkdirSync(LOG_DIR, { recursive: true });

const MESSAGES = 1000;
const MEMBERS = 50;
// What a healthy local stack costs: the feed is 25 rows, the ranks 50 members.
const BUDGET = { feedMs: 3_000, leaderboardMs: 3_000, directoryMs: 3_000 };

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
    jwksServer.listen(0, '127.0.0.1', () => resolveServer(`http://127.0.0.1:${jwksServer.address().port}/.well-known/jwks.json`));
  });
}

function spawnStack(jwksUrl) {
  const env = {
    ...process.env,
    DATABASE_URL: '', CLERK_ISSUER, CLERK_JWKS_URL: jwksUrl, CLERK_AUDIENCE: '',
    LOCAL_STACK_PORT: String(API_PORT), LOCAL_STACK_PG_PORT: String(PG_PORT), NODE_ENV: 'development',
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

async function hit(token, method, path, body) {
  const started = performance.now();
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, json, ms: Math.round(performance.now() - started), text: text.slice(0, 200) };
}

const results = [];
function rec(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` :: ${detail}`}${detail && ok ? ` (${detail})` : ''}`);
}

async function main() {
  const jwksUrl = await startJwks();
  const stackLog = spawnStack(jwksUrl);
  let seeded = false;
  try {
    await waitFor(`${API}/health`);
    const key = await importPKCS8(privateKeyPem, 'RS256');
    const TOKEN_A = await new SignJWT({ sub: USER_A, email: 'asha@choply.test', email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' }).setIssuer(CLERK_ISSUER).setIssuedAt().setExpirationTime('2h').sign(key);

    const ch = await hit(TOKEN_A, 'POST', '/channels', { name: 'Load test kitchen', visibility: 'public' });
    const channelId = ch.json?.id;
    const me = (await hit(TOKEN_A, 'GET', '/me')).json?.id;
    if (!channelId || !me) throw new Error('could not create the channel');

    // ── Seed directly in Postgres (fixtures, as superuser) ──
    // The repo's pinned driver (pnpm keeps it out of the root resolve path).
    const { default: postgres } = await import('../node_modules/.pnpm/postgres@3.4.9/node_modules/postgres/src/index.js');
    const pg = postgres(`postgresql://postgres:postgres@localhost:${PG_PORT}/postgres`, { max: 2, prepare: false });
    try {
      const memberIds = [me];
      for (let i = 1; i < MEMBERS; i++) memberIds.push(crypto.randomUUID());
      const others = memberIds.slice(1);
      await pg`insert into profiles (id, display_name)
               select id::uuid, 'Member ' || n from unnest(${others}::text[]) with ordinality as t(id, n)`;
      await pg`insert into channel_members (channel_id, user_id, role)
               select ${channelId}::uuid, id::uuid, 'member' from unnest(${others}::text[]) as t(id)`;
      // 1000 messages spread over the members, one per minute, so ordering is real.
      await pg`insert into posts (channel_id, author_id, kind, body, created_at)
               select ${channelId}::uuid,
                      t.member::uuid,
                      'text',
                      'message ' || t.n,
                      now() - (${MESSAGES} - t.n) * interval '1 minute'
               from (
                 select (select id from unnest(${memberIds}::text[]) with ordinality u(id, i) where (i - 1) = (n % ${memberIds.length})) as member, n
                 from generate_series(1, ${MESSAGES}) as n
               ) t`;
      seeded = true;
    } finally {
      await pg.end({ timeout: 5 });
    }

    // ── Time the hot reads through the API, as a real member ──
    const feedRuns = [];
    for (let i = 0; i < 5; i++) feedRuns.push(await hit(TOKEN_A, 'GET', `/channels/${channelId}/posts`));
    const feedMs = Math.max(...feedRuns.map((r) => r.ms));
    const feedCount = feedRuns[0].json?.data?.length ?? 0;
    rec(`the feed (25 of ${MESSAGES} messages) stays under ${BUDGET.feedMs} ms`, feedRuns.every((r) => r.status === 200) && feedCount === 25 && feedMs < BUDGET.feedMs,
      `max ${feedMs} ms, ${feedCount} rows`);

    const ranks = await hit(TOKEN_A, 'GET', `/channels/${channelId}/leaderboard`);
    rec(`the leaderboard (${MEMBERS} members) stays under ${BUDGET.leaderboardMs} ms`, ranks.status === 200 && ranks.ms < BUDGET.leaderboardMs,
      `${ranks.ms} ms, ${ranks.json?.data?.length ?? 0} ranked`);

    const dir = await hit(TOKEN_A, 'GET', `/channels/${channelId}/directory`);
    rec(`the directory (${MEMBERS} members) stays under ${BUDGET.directoryMs} ms`, dir.status === 200 && dir.ms < BUDGET.directoryMs,
      `${dir.ms} ms, ${dir.json?.data?.length ?? 0} rows`);

    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    if (failed.length) {
      writeFileSync(resolve(LOG_DIR, 'load-check-stack.log'), stackLog());
      process.exit(1);
    }
  } catch (e) {
    if (seeded) writeFileSync(resolve(LOG_DIR, 'load-check-stack.log'), stackLog());
    throw e;
  } finally {
    if (stack) { try { process.kill(-stack.pid, 'SIGTERM'); } catch { /* gone */ } }
    if (jwksServer) jwksServer.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => { console.error('Load check failed:', e.message); process.exit(1); });
