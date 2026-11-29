#!/usr/bin/env tsx
// Browser-E2E fixture: mint an RS256 token against the running local stack's
// JWKS (spawned by local-stack-e2e.test.ts pattern), create a recipe + share
// link, print the public viewer URL for the browser test.
import { SignJWT, importPKCS8 } from 'jose';
import { generateKeyPairSync, createPublicKey } from 'crypto';
import { createServer } from 'http';
import { spawn } from 'child_process';

const API_URL = `http://localhost:${process.env.LOCAL_STACK_PORT ?? 8790}`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';

const { privateKeyPem, jwksJson } = (() => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pkcs8 = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, string>;
  jwk.use = 'sig'; jwk.kid = 'e2e-test-key'; jwk.alg = 'RS256';
  return { privateKeyPem: pkcs8, jwksJson: JSON.stringify({ keys: [jwk] }) };
})();

// The stack reads CLERK_JWKS_URL at boot. If this fixture is run AFTER the
// stack booted, the JWKS must match what the stack was configured with.
// Simpler: this fixture boots the stack itself (kill any prior instance).
async function main() {
  const jwks = createServer((_q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(jwksJson); });
  await new Promise<void>((res) => jwks.listen(0, '127.0.0.1', res));
  const jwksUrl = `http://127.0.0.1:${(jwks.address() as { port: number }).port}/.well-known/jwks.json`;
  const key = await importPKCS8(privateKeyPem, 'RS256');

  console.log('🚀 booting stack for browser fixture...');
  const child = spawn('pnpm', ['tsx', 'scripts/local-stack.ts'], {
    cwd: process.cwd(),
    stdio: 'ignore',
    detached: true,
    env: { ...process.env, CLERK_ISSUER, CLERK_JWKS_URL: jwksUrl, DATABASE_URL: '', LOCAL_STACK_PORT: process.env.LOCAL_STACK_PORT ?? '8790', LOCAL_STACK_PG_PORT: process.env.LOCAL_STACK_PG_PORT ?? '55447' },
  });
  void child.unref();

  const api = `http://localhost:${process.env.LOCAL_STACK_PORT ?? 8790}`;
  const deadline = Date.now() + 120_000;
  for (;;) {
    try { const r = await fetch(`${api}/v1/health`); if (r.ok) break; } catch { /* booting */ }
    if (Date.now() > deadline) { console.error('stack never came up'); process.exit(1); }
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log('✅ stack up');

  const token = await new SignJWT({ sub: 'browser-fixture-user', email: 'browser@choply.test', iat: Math.floor(Date.now() / 1000) })
    .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
    .setIssuer(CLERK_ISSUER).setExpirationTime('1h').sign(key);

  const call = async (path: string, method: string, body?: unknown) => {
    const r = await fetch(`${api}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  };

  // Plan gating: force Pro via the local RevenueCat webhook, then create the recipe + share link.
  const webhook = await fetch(`${api}/v1/billing/revenuecat/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer local-revenuecat-secret' },
    body: JSON.stringify({
      event: {
        type: 'INITIAL_PURCHASE',
        app_user_id: 'browser-fixture-user',
        product_id: 'choply_pro_monthly',
        event_id: `fixture-${Date.now()}`,
      },
    }),
  });
  console.log('RC webhook:', webhook.status);

  const recipe = await call('/v1/recipes', 'POST', {
    title: 'Paneer Butter Masala',
    description: 'Fixture recipe for the public viewer test.',
    servings: 4,
    prepMinutes: 15, cookMinutes: 25,
    cuisine: 'north_indian', dietTags: ['vegetarian'],
    source: { type: 'manual' as const },
    ingredients: [{ name: 'Paneer', quantity: 250, unit: 'g' }, { name: 'Butter', quantity: 3, unit: 'tbsp' }, { name: 'Tomato puree', quantity: 400, unit: 'g' }],
    steps: [
      { position: 1, text: 'Shallow-fry the paneer cubes in butter until golden.' },
      { position: 2, text: 'Add tomato puree and simmer 12 minutes.' },
      { position: 3, text: 'Finish with cream and kasuri methi; serve hot.' },
    ],
  });
  console.log('recipe:', recipe.status, (recipe.json as { id?: string }).id ?? '');
  const recipeId = (recipe.json as { id?: string }).id;

  const link = await call(`/v1/recipes/${recipeId}/share-links`, 'POST', { permission: 'view' });
  console.log('share link:', link.status);
  const url = (link.json as { url?: string }).url;
  console.log(JSON.stringify({ recipeId, url, api, token }, null, 2));
  // Keep the JWKS server alive: the API re-fetches CLERK_JWKS_URL per request
  // (createRemoteJWKSet is constructed per request in middleware/auth.ts).
  // Exiting here would kill the JWKS and every later authenticated call.
  console.log('jwks server staying alive for the session — Ctrl-C to end');
  process.stdin.resume();
}

void main();
