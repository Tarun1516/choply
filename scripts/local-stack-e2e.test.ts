#!/usr/bin/env tsx
// End-to-end journey test: local-stack boot → dev-token auth → real API calls.
// Proves the entire application stack (Postgres+RLS, API routes, auth middleware,
// error handling) in one 60s integration test. Run with: pnpm tsx scripts/local-stack-e2e.test.ts
import { SignJWT, importPKCS8 } from 'jose';
import { randomUUID, generateKeyPairSync, createPublicKey } from 'crypto';
import { createServer } from 'http';
import type { ChildProcess } from 'child_process';

// The spawned local-stack process, killed in stopLocalStack()/signal handlers.
let localStackProcess: ChildProcess | undefined;

// Honours LOCAL_STACK_PORT so parallel stacks don't fight over 8787
// (scripts/local-stack.ts documents the env).
const API_URL = `http://localhost:${process.env.LOCAL_STACK_PORT ?? 8790}`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';

// The API accepts ONLY RS256 session JWTs verified against a JWKS (no HS256
// dev gate exists — deliberate). The harness therefore mints a real RSA
// keypair, serves the public half as a JWKS over HTTP, and points the stack
// at it via CLERK_JWKS_URL. This exercises the exact production verify path.
const { privateKeyPem, jwksJson } = (() => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pkcs8 = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, string>;
  jwk.use = 'sig';
  jwk.kid = 'e2e-test-key';
  jwk.alg = 'RS256';
  return { privateKeyPem: pkcs8, jwksJson: JSON.stringify({ keys: [jwk] }) };
})();

let jwksServer: ReturnType<typeof createServer> | null = null;
let CLERK_JWKS_URL = '';

async function startJwksServer(): Promise<void> {
  jwksServer = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(jwksJson);
  });
  await new Promise<void>((resolve) => jwksServer!.listen(0, '127.0.0.1', resolve));
  const addr = jwksServer.address() as { port: number };
  CLERK_JWKS_URL = `http://127.0.0.1:${addr.port}/.well-known/jwks.json`;
}

let privateJwkKey: Awaited<ReturnType<typeof importPKCS8>> | null = null;

async function mintToken(userId: string, email: string): Promise<string> {
  if (!privateJwkKey) privateJwkKey = await importPKCS8(privateKeyPem, 'RS256');
  return new SignJWT({ sub: userId, email, iat: Math.floor(Date.now() / 1000) })
    .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
    .setIssuer(CLERK_ISSUER)
    .setExpirationTime('1h')
    .sign(privateJwkKey);
}

async function call(path: string, token: string, method = 'GET', body?: any, extraHeaders?: Record<string, string>): Promise<Response> {
  return fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function main() {
  console.log('🚀 Booting local stack (Postgres + API)...');
  await startJwksServer();
  const { spawn } = await import('child_process');
  localStackProcess = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/local-stack.ts'], {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    // Hermetic: never let a repo-root .env DATABASE_URL (Neon) hijack the
    // embedded Postgres this test provisions and asserts against.
    env: { ...process.env, CLERK_ISSUER, CLERK_JWKS_URL, DATABASE_URL: '' },
  });

  let booted = false;
  let bootError = '';
  localStackProcess.stdout.on('data', (chunk: Buffer) => {
    const line = chunk.toString();
    if (line.includes('API server running')) booted = true;
  });
  localStackProcess.stderr.on('data', (chunk: Buffer) => {
    bootError += chunk.toString();
  });

  // Poll until booted or timeout
  const bootStart = Date.now();
  while (!booted && Date.now() - bootStart < 90000) {
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!booted) {
    console.error('❌ Local stack failed to boot within 90s');
    console.error(bootError);
    process.exit(1);
  }
  console.log('✅ Local stack ready');

  // Give the server 1s to settle
  await new Promise((r) => setTimeout(r, 1000));

  const userId = `user_${randomUUID()}`;
  const token = await mintToken(userId, 'e2e-test@example.com');

  console.log('\n🧪 Running E2E journey...');
  const tests: Array<{ name: string; fn: () => Promise<void> }> = [];

  tests.push({
    name: 'GET /v1/health (public) returns 200',
    fn: async () => {
      const res = await fetch(`${API_URL}/v1/health`);
      if (!res.ok) throw new Error(`health returned ${res.status}`);
    },
  });

  tests.push({
    name: 'GET /v1/profile (authed) → JIT profile created',
    fn: async () => {
      const res = await call('/v1/profile', token);
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`/profile returned ${res.status}: ${body}`);
      }
      const data = await res.json();
      if (data.clerkId !== userId) throw new Error('Profile not mapped to verified Clerk subject');
      if (!/^[0-9a-f-]{36}$/.test(data.id)) throw new Error('Missing internal UUID');
      const repeated = await call('/v1/profile', token);
      if (!repeated.ok || (await repeated.json()).id !== data.id) throw new Error('Repeat login changed identity');
    },
  });

  tests.push({
    name: 'POST /v1/workspaces (free tier) → 402 ENTITLEMENT_PLAN_REQUIRED (FR-7.1)',
    fn: async () => {
      const res = await call('/v1/workspaces', token, 'POST', {
        name: 'E2E Test Kitchen',
        type: 'home',
      });
      if (res.status !== 402) {
        const body = await res.text();
        throw new Error(`Expected 402 for free-tier workspace, got ${res.status}: ${body}`);
      }
      const data = await res.json();
      if (data.error?.code !== 'ENTITLEMENT_PLAN_REQUIRED') throw new Error(`Expected ENTITLEMENT_PLAN_REQUIRED, got ${data.error?.code}`);
    },
  });

  tests.push({
    name: 'POST /v1/recipes (personal scope, no workspace) → create recipe',
    fn: async () => {
      const res = await fetch(`${API_URL}/v1/recipes`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'E2E Test Dal',
          servings: 2,
          ingredients: [{ name: 'Toor dal', quantity: 1, unit: 'cup' }],
          steps: [{ position: 1, text: 'Boil lentils with turmeric.' }],
          source: { type: 'manual' },
        }),
      });
      if (res.status !== 201) {
        const body = await res.text();
        throw new Error(`POST /recipes returned ${res.status}: ${body}`);
      }
      const data = await res.json();
      if (!data.id) throw new Error('No recipe id in response');
    },
  });

  tests.push({
    name: 'GET /v1/recipes (personal scope) → list recipes (RLS enforced)',
    fn: async () => {
      const res = await fetch(`${API_URL}/v1/recipes`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error(`GET /recipes returned ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data.data)) throw new Error('Expected data.data array');
      if (data.data.length !== 1) throw new Error(`Expected 1 recipe, got ${data.data.length}`);
      if (data.data[0].title !== 'E2E Test Dal') throw new Error('Recipe title mismatch');
    },
  });

  tests.push({
    name: 'GET /v1/recipes (different user) → RLS isolation',
    fn: async () => {
      const otherUserId = randomUUID();
      const otherToken = await mintToken(otherUserId, 'other@example.com');
      const res = await call('/v1/recipes', otherToken);
      if (!res.ok) throw new Error(`GET /recipes (other) returned ${res.status}`);
      const data = await res.json();
      if (data.data.length !== 0) throw new Error(`Expected 0 recipes for other user, got ${data.data.length}`);
    },
  });

  tests.push({
    name: 'GET /v1/404 → error envelope',
    fn: async () => {
      const res = await call('/v1/nonexistent', token);
      if (res.status !== 404) throw new Error(`Expected 404, got ${res.status}`);
      const data = await res.json();
      if (data.error?.code !== 'NOT_FOUND') throw new Error(`Expected NOT_FOUND, got ${data.error?.code}`);
      if (!data.error?.requestId) throw new Error('Missing requestId in error');
    },
  });

  let passed = 0;
  let failed = 0;
  const selectedTests = process.argv.includes('--profile-only')
    ? tests.filter((test) => test.name.startsWith('GET /v1/health') || test.name.startsWith('GET /v1/profile'))
    : tests;
  for (const test of selectedTests) {
    try {
      await test.fn();
      console.log(`  ✓ ${test.name}`);
      passed++;
    } catch (e) {
      console.error(`  ✗ ${test.name}`);
      console.error(`    ${e instanceof Error ? e.message : e}`);
      failed++;
    }
  }

  console.log(`\n${passed}/${selectedTests.length} tests passed`);
  if (failed > 0) {
    console.error(`\n❌ ${failed} test(s) failed`);
    process.exit(1);
  }
  console.log('\n✅ All E2E tests passed');
  stopLocalStack();
  // Explicit exit: even with the server closed, the spawned child's stdio
  // pipes can hold the loop open. Exit code 0 is the pass result.
  process.exit(0);
}

function stopLocalStack() {
  if (localStackProcess?.pid) {
    try {
      if (process.platform !== 'win32') process.kill(-localStackProcess.pid, 'SIGTERM');
      else localStackProcess.kill('SIGTERM');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
  // An open JWKS server (and the child's stdio pipes) keeps the event loop
  // alive forever, so the runner used to hang after "All E2E tests passed"
  // until an external timeout killed it. Close the server, then exit.
  jwksServer?.close();
  jwksServer = null;
}

process.on('exit', () => {
  if (localStackProcess) localStackProcess.kill('SIGTERM');
});
process.on('SIGINT', () => {
  if (localStackProcess) localStackProcess.kill('SIGTERM');
  process.exit(0);
});
process.on('SIGTERM', () => {
  if (localStackProcess) localStackProcess.kill('SIGTERM');
  process.exit(0);
});

main().catch((e) => {
  console.error('Fatal error:', e);
  process.exit(1);
});
