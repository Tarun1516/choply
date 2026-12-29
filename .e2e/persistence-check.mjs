// Persistence check: a created community, channel and message survive a full
// restart of the local stack. Boots the stack twice on the same fixed ports
// (the same data dir), creates data in the first run and reads it in the second.
import { SignJWT, importPKCS8 } from 'jose';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const API_PORT = Number(process.env.E2E_API_PORT ?? 8788);
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 55460);
const API = `http://localhost:${API_PORT}/v1`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';
const USER_ID = 'persistence-check-user';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
const jwk = publicKey.export({ format: 'jwk' });
Object.assign(jwk, { use: 'sig', kid: 'e2e-test-key', alg: 'RS256' });

const failures = [];
function check(name, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures.push(name);
}

function startJwks() {
  return new Promise((ok) => {
    const srv = createServer((_q, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    srv.listen(0, '127.0.0.1', () => ok({ srv, url: `http://127.0.0.1:${srv.address().port}/.well-known/jwks.json` }));
  });
}

async function waitFor(url, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* booting */ }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${url}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function apiCall(path, token, method = 'GET', body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  try { return { status: res.status, json: JSON.parse(text) }; } catch { return { status: res.status, json: null }; }
}

let stack;
let stackLog = '';
async function bootStack(jwksUrl) {
  stackLog = '';
  stack = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/local-stack.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      DATABASE_URL: '', CLERK_ISSUER, CLERK_JWKS_URL: jwksUrl, CLERK_AUDIENCE: '',
      LOCAL_STACK_PORT: String(API_PORT), LOCAL_STACK_PG_PORT: String(PG_PORT),
      LINKED_ACCOUNT_KEK: 'ab'.repeat(32), NODE_ENV: 'development',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  stack.stdout.on('data', (b) => { stackLog += b; });
  stack.stderr.on('data', (b) => { stackLog += b; });
  try {
    await waitFor(`${API}/health`);
  } catch (e) {
    console.error(`--- stack log tail ---\n${stackLog.slice(-3000)}`);
    throw e;
  }
}

async function stopStack() {
  if (!stack) return;
  const exited = new Promise((r) => stack.once('exit', r));
  try { process.kill(-stack.pid, 'SIGTERM'); } catch { /* already gone */ }
  // The graceful shutdown must finish (Ctrl+C semantics) before the reboot.
  const timer = setTimeout(() => { try { process.kill(-stack.pid, 'SIGKILL'); } catch { /* gone */ } }, 20_000);
  await exited;
  clearTimeout(timer);
  stack = null;
}

async function main() {
  const { srv, url: jwksUrl } = await startJwks();
  const token = await new SignJWT({ sub: USER_ID, email: 'persist@uneats.test' })
    .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
    .setIssuer(CLERK_ISSUER).setIssuedAt().setExpirationTime('4h')
    .sign(await importPKCS8(privateKeyPem, 'RS256'));

  try {
    // ── First boot: create ────────────────────────────────────────────────
    await bootStack(jwksUrl);
    const community = await apiCall('/communities', token, 'POST', { name: 'Forever Kitchen', visibility: 'public' });
    const communityId = community.json?.id;
    const channel = await apiCall(`/communities/${communityId}/channels`, token, 'POST', { name: 'kept', visibility: 'public' });
    const channelId = channel.json?.id;
    const post = await apiCall(`/channels/${channelId}/posts`, token, 'POST', { kind: 'text', text: 'this message must survive' });
    check('created community, channel and message', Boolean(communityId && channelId && post.status < 400),
      `${communityId} / ${channelId} / post ${post.status}`);

    // ── Restart ───────────────────────────────────────────────────────────
    await stopStack();
    await bootStack(jwksUrl);

    // ── Second boot: read ─────────────────────────────────────────────────
    const communities = await apiCall('/communities', token);
    check('community survived the restart',
      (communities.json?.data ?? []).some((c) => c.id === communityId));
    const channels = await apiCall(`/communities/${communityId}/channels`, token);
    check('channel survived the restart',
      (channels.json?.data ?? []).some((c) => c.id === channelId));
    const posts = await apiCall(`/channels/${channelId}/posts`, token);
    check('message survived the restart',
      (posts.json?.data ?? []).some((p) => p.text === 'this message must survive'));
  } finally {
    await stopStack();
    srv.close();
  }
  console.log(`\n${failures.length === 0 ? 'ALL CHECKS PASSED' : `${failures.length} FAILED: ${failures.join(', ')}`}`);
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
