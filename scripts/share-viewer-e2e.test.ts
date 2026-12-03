#!/usr/bin/env tsx
// HTTP-level verification of the public share viewer (FR-6.1) + its CSP/revoke
// lifecycle. This asserts exactly what a browser render would: status codes,
// content-type, and the security headers the CSS-less HTML viewer must carry.
//
// Usage: LOCAL_STACK_PORT=xxxx pnpm tsx scripts/share-viewer-e2e.test.ts
import { SignJWT, importPKCS8 } from 'jose';
import { randomUUID, generateKeyPairSync } from 'crypto';
import { createServer } from 'http';

const API_URL = `http://localhost:${process.env.LOCAL_STACK_PORT ?? 8790}`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';

const { privateKeyPem, jwksJson } = (() => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, string>;
  jwk.use = 'sig'; jwk.kid = 'e2e-test-key'; jwk.alg = 'RS256';
  return { privateKeyPem: String(privateKey.export({ format: 'pem', type: 'pkcs8' })), jwksJson: JSON.stringify({ keys: [jwk] }) };
})();

let jwksServer: ReturnType<typeof createServer> | null = null;
let CLERK_JWKS_URL = '';
let privateJwkKey: Awaited<ReturnType<typeof importPKCS8>> | null = null;
let stack: ReturnType<typeof import('child_process').spawn> | null = null;

async function mint(userId: string, email: string): Promise<string> {
  if (!privateJwkKey) privateJwkKey = await importPKCS8(privateKeyPem, 'RS256');
  return new SignJWT({ sub: userId, email, iat: Math.floor(Date.now() / 1000) })
    .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
    .setIssuer(CLERK_ISSUER).setExpirationTime('1h').sign(privateJwkKey);
}

async function call(path: string, token?: string, method = 'GET', body?: unknown) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (method === 'POST') headers['Idempotency-Key'] = randomUUID();
  const res = await fetch(`${API_URL}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text };
}

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.error(`  ✗ ${name}`, detail ?? ''); }
}

async function main() {
  console.log('🚀 Booting local stack...');
  jwksServer = createServer((_q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(jwksJson); });
  await new Promise<void>((res) => jwksServer!.listen(0, '127.0.0.1', res));
  CLERK_JWKS_URL = `http://127.0.0.1:${(jwksServer.address() as { port: number }).port}/.well-known/jwks.json`;
  const { spawn } = await import('child_process');
  stack = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/local-stack.ts'], {
    cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32',
    env: { ...process.env, CLERK_ISSUER, CLERK_JWKS_URL, DATABASE_URL: '' },
  });
  let booted = false, errLog = '';
  stack.stdout!.on('data', (c: Buffer) => { if (c.toString().includes('API server running')) booted = true; });
  stack.stderr!.on('data', (c: Buffer) => { errLog += c.toString(); });
  const t0 = Date.now();
  while (!booted && Date.now() - t0 < 90_000) await new Promise((r) => setTimeout(r, 500));
  if (!booted) { console.error('❌ boot failed\n' + errLog); process.exit(1); }
  await new Promise((r) => setTimeout(r, 1200));
  console.log('✅ Stack ready\n');

  const token = await mint(`user_${randomUUID()}`, 'share@example.com');
  const recipe = await call('/v1/recipes', token, 'POST', {
    title: 'Share Viewer Dal', servings: 2,
    ingredients: [{ name: 'toor dal' }, { name: 'turmeric' }],
    steps: [{ position: 1, text: 'Pressure cook the dal.' }, { position: 2, text: 'Temper and serve.' }],
    source: { type: 'manual' },
  });
  const rid = (JSON.parse(recipe.text) as { id: string }).id;

  console.log('🧪 FR-6.1 create share link → view JSON + HTML → revoke');
  const link = await call(`/v1/recipes/${rid}/share-links`, token, 'POST', { permission: 'view' });
  check('create share link 2xx', link.status >= 200 && link.status < 300, link.status);
  const linkBody = JSON.parse(link.text) as { token: string; url?: string };
  const shareToken = linkBody.token;
  check('share token returned', Boolean(shareToken));

  const jsonView = await call(`/v1/public/r/${shareToken}`);
  check('public JSON view 200', jsonView.status === 200, jsonView.status);
  check('public view exposes recipe title', jsonView.text.includes('Share Viewer Dal'), jsonView.text.slice(0, 120));

  const html = await call(`/v1/public/r/${shareToken}/view`);
  check('HTML viewer 200', html.status === 200, html.status);
  check('HTML content-type', (html.headers.get('content-type') ?? '').includes('text/html'), html.headers.get('content-type'));
  check('HTML renders recipe title', html.text.includes('Share Viewer Dal'));
  check('HTML renders an ingredient', html.text.includes('toor dal'));
  const csp = html.headers.get('content-security-policy') ?? '';
  check('CSP present (default-src none)', csp.includes("default-src 'none'"), csp);
  check('CSP frame-ancestors none', csp.includes("frame-ancestors 'none'"), csp);
  check('X-Content-Type-Options nosniff', html.headers.get('x-content-type-options') === 'nosniff', html.headers.get('x-content-type-options'));

  const shareList = await call(`/v1/recipes/${rid}/share-links`, token);
  const links = (JSON.parse(shareList.text) as { data?: Array<{ id: string; state?: string }> }).data ?? [];
  const linkId = links[0]?.id;
  check('share link listed', Boolean(linkId), shareList.text.slice(0, 160));
  if (linkId) {
    const revoke = await call(`/v1/recipes/${rid}/share-links/${linkId}`, token, 'DELETE');
    check('revoke 204', revoke.status === 204, revoke.status);
    const afterRevoke = await call(`/v1/public/r/${shareToken}`);
    check('revoked link no longer serves (410/404)', afterRevoke.status === 410 || afterRevoke.status === 404, afterRevoke.status);
    const afterRevokeHtml = await call(`/v1/public/r/${shareToken}/view`);
    check('revoked HTML shows unavailable', /not available|410|no longer/i.test(afterRevokeHtml.text) || afterRevokeHtml.status === 410, afterRevokeHtml.status);
  }

  console.log('\n🧪 expired link is rejected');
  const expLink = await call(`/v1/recipes/${rid}/share-links`, token, 'POST', { permission: 'view', expiresAt: new Date(Date.now() - 86_400_000).toISOString() });
  const expToken = (JSON.parse(expLink.text) as { token?: string }).token;
  if (expToken) {
    const expView = await call(`/v1/public/r/${expToken}`);
    check('expired link → 410', expView.status === 410, expView.status);
  } else {
    check('expired link creation rejected', expLink.status >= 400, expLink.status);
  }

  console.log(`\n${passed}/${passed + failed} checks passed`);
  if (failed > 0) process.exitCode = 1; else console.log('✅ Share viewer verified');
}

function stop() {
  if (stack?.pid) { try { process.kill(process.platform !== 'win32' ? -stack.pid : stack.pid, 'SIGTERM'); } catch { /* gone */ } }
  jwksServer?.close();
}
process.on('exit', stop);
process.on('SIGINT', () => { stop(); process.exit(0); });
process.on('SIGTERM', () => { stop(); process.exit(0); });
main().catch((e) => { console.error(e); stop(); process.exit(1); });
