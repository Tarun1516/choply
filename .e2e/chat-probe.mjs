// Focused probe: does POST /ai/chats/:id/messages actually reach the model?
//
// Boots the same isolated local stack the browser E2E uses (embedded Postgres,
// self-minted RS256 JWKS so a real bearer token exists), then creates a chat
// and sends ONE message, printing the HTTP status, the SSE events it received
// and the assistant text that came back.
//
// Run: node .e2e/chat-probe.mjs
//      PROMPT="something spicy with paneer under 30 minutes" node .e2e/chat-probe.mjs
import { SignJWT, importPKCS8 } from 'jose';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SLOT = Number(process.env.PROBE_SLOT ?? Math.floor(Math.random() * 900));
const API_PORT = Number(process.env.PROBE_API_PORT ?? 8790 + SLOT);
const PG_PORT = Number(process.env.PROBE_PG_PORT ?? 55449 + SLOT);
const API = `http://localhost:${API_PORT}/v1`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';
const USER_ID = `chat-probe-${Date.now()}`;
const PROMPT = process.env.PROMPT ?? 'something spicy with paneer under 30 minutes';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
const jwk = publicKey.export({ format: 'jwk' });
Object.assign(jwk, { use: 'sig', kid: 'probe-key', alg: 'RS256' });

let jwks;
let stack;

function startJwks() {
  return new Promise((done) => {
    jwks = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    jwks.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${jwks.address().port}/.well-known/jwks.json`));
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
    LINKED_ACCOUNT_KEK: 'ab'.repeat(32),
    NODE_ENV: 'development',
  };
  delete env.CLERK_SECRET_KEY;
  rmSync(resolve(ROOT, `.local-stack/pgdata-${PG_PORT}`), { recursive: true, force: true });
  stack = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/local-stack.ts'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let log = '';
  stack.stdout.on('data', (b) => { log += b; });
  stack.stderr.on('data', (b) => { log += b; });
  return () => log;
}

async function waitFor(url, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch { /* booting */ }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${url}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function main() {
  const jwksUrl = await startJwks();
  const stackLog = spawnStack(jwksUrl);
  try {
    await waitFor(`${API}/health`);
    const token = await new SignJWT({ sub: USER_ID, email: 'probe@choply.test' })
      .setProtectedHeader({ alg: 'RS256', kid: 'probe-key' })
      .setIssuer(CLERK_ISSUER)
      .setIssuedAt()
      .setExpirationTime('2h')
      .sign(await importPKCS8(privateKeyPem, 'RS256'));
    const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const created = await fetch(`${API}/ai/chats`, {
      method: 'POST',
      headers: { ...auth, 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({}),
    });
    const { id: chatId } = await created.json();
    console.log(`POST /ai/chats → ${created.status} (chat ${chatId})`);

    const started = Date.now();
    const res = await fetch(`${API}/ai/chats/${chatId}/messages`, {
      method: 'POST',
      headers: { ...auth, 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ content: PROMPT }),
    });
    console.log(`POST /ai/chats/:id/messages → ${res.status} ${res.headers.get('content-type')}`);

    const raw = await res.text();
    if (!res.ok) {
      console.log(`error body: ${raw.slice(0, 600)}`);
      if (process.env.PROBE_LOG) console.log(stackLog().slice(-4000));
      return;
    }
    let text = '';
    let error = null;
    let done = false;
    for (const frame of raw.split('\n\n')) {
      const line = frame.split('\n').find((l) => l.startsWith('data: '));
      if (!line) continue;
      const evt = JSON.parse(line.slice(6));
      if (evt.type === 'token') text += evt.delta;
      if (evt.type === 'error') error = evt.message;
      if (evt.type === 'done') done = true;
    }
    console.log(`stream closed: done=${done} error=${error ? JSON.stringify(error) : 'none'} (${Date.now() - started}ms)`);
    console.log(`assistant text (${text.length} chars):`);
    console.log(text.trim() || '(EMPTY)');

    // The final turn is persisted AFTER the stream closes (Workers pattern), so
    // give that write a moment before reading history back.
    await new Promise((r) => setTimeout(r, 1500));
    const history = await fetch(`${API}/ai/chats/${chatId}/messages`, { headers: auth });
    const stored = await history.json();
    console.log(`\nGET history → ${history.status}; rows: ${stored.data.map((m) => `${m.role}:${m.content.length}ch`).join(', ')}`);

    if (process.env.PROBE_RAW) console.log(`\nraw stream:\n${raw}`);
  } finally {
    if (stack) process.kill(-stack.pid, 'SIGTERM');
    jwks?.close();
    if (process.env.PROBE_LOG) console.log(stackLog());
  }
}

await main().catch((e) => {
  console.error('PROBE FAILED:', e.message);
  process.exitCode = 1;
});
