// Boot a persistent local stack + Expo web for interactive browser sessions
// (agent-browser). Writes connection details to .e2e/logs/serve/session.json
// and stays up until SIGTERM.
//
// Run: E2E_SLOT=600 node .e2e/serve.mjs
import { SignJWT, importPKCS8 } from 'jose';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const RUN_SLOT = Number(process.env.E2E_SLOT ?? 600);
const NATIVE = process.env.SERVE_TARGET === 'native';
const API_PORT = Number(process.env.E2E_API_PORT ?? 8790 + RUN_SLOT);
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 55449 + RUN_SLOT);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? (NATIVE ? 8081 : 8081 + RUN_SLOT));
const API = `http://localhost:${API_PORT}/v1`;
const WEB = `http://localhost:${WEB_PORT}`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';
const USER_ID = `serve-${Date.now()}`;
const OUT_DIR = resolve(ROOT, '.e2e/logs/serve');
mkdirSync(OUT_DIR, { recursive: true });

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
const jwk = publicKey.export({ format: 'jwk' });
jwk.use = 'sig';
jwk.kid = 'e2e-test-key';
jwk.alg = 'RS256';

const children = [];
function spawnLogged(cmd, args, options) {
  const child = spawn(cmd, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  child.stdout.on('data', (b) => process.stdout.write(b));
  child.stderr.on('data', (b) => process.stderr.write(b));
  children.push(child);
  return child;
}

function cleanup() {
  for (const child of children) {
    if (child.killed) continue;
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
  process.exit(0);
}
process.on('SIGTERM', cleanup);
process.on('SIGINT', cleanup);

const jwksServer = createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ keys: [jwk] }));
});
await new Promise((ok) => jwksServer.listen(0, '127.0.0.1', ok));
const jwksUrl = `http://127.0.0.1:${jwksServer.address().port}/.well-known/jwks.json`;

rmSync(resolve(ROOT, `.local-stack/pgdata-${PG_PORT}`), { recursive: true, force: true });
spawnLogged(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/local-stack.ts'], {
  cwd: ROOT,
  env: {
    ...process.env,
    DATABASE_URL: '',
    CLERK_ISSUER,
    CLERK_JWKS_URL: jwksUrl,
    CLERK_AUDIENCE: '',
    LOCAL_STACK_PORT: String(API_PORT),
    LOCAL_STACK_PG_PORT: String(PG_PORT),
    LINKED_ACCOUNT_KEK: 'ab'.repeat(32),
    NODE_ENV: 'development',
    CLERK_SECRET_KEY: '',
  },
});

async function waitFor(url, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* booting */ }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${url}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

await waitFor(`${API}/health`);
const token = await new SignJWT({ sub: USER_ID, email: 'serve@choply.test' })
  .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
  .setIssuer(CLERK_ISSUER).setIssuedAt().setExpirationTime('12h')
  .sign(await importPKCS8(privateKeyPem, 'RS256'));

await fetch(`${API}/billing/revenuecat/webhook`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer local-revenuecat-secret' },
  body: JSON.stringify({ event: { type: 'INITIAL_PURCHASE', app_user_id: USER_ID, product_id: 'choply_pro_monthly', event_id: `serve-${Date.now()}` } }),
});

spawnLogged(process.execPath, ['node_modules/expo/bin/cli', 'start', NATIVE ? '--dev-client' : '--web', '--localhost', '--port', String(WEB_PORT)], {
  cwd: resolve(ROOT, 'apps/mobile'),
  env: {
    ...process.env,
    CI: '1',
    BROWSER: 'none',
    EXPO_NO_TELEMETRY: '1',
    EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: '',
    EXPO_PUBLIC_DEV_TOKEN: token,
    EXPO_PUBLIC_API_BASE_URL: `${API}`,
    EXPO_PUBLIC_POSTHOG_KEY: '',
    EXPO_PUBLIC_SENTRY_DSN: '',
    EXPO_PUBLIC_SUPABASE_URL: '',
    EXPO_PUBLIC_POWERSYNC_URL: '',
  },
});

await waitFor(WEB);
const info = { web: WEB, api: API, userId: USER_ID, native: NATIVE, startedAt: new Date().toISOString() };
writeFileSync(resolve(OUT_DIR, 'session.json'), JSON.stringify(info, null, 2));
console.log(`\nREADY ${JSON.stringify(info)}\n`);
setInterval(() => {}, 1 << 30);
