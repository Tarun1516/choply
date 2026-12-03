// Shared E2E harness for the local stack (real RLS, real Postgres).
import { SignJWT } from 'jose';
export const BASE = 'http://localhost:8790/v1';
export const SECRET = 'test-secret-32-chars-minimum!!';
export const ISSUER = 'https://local-stack.clerk.test';
export const CLERK_SUB = '11111111-1111-4111-8111-111111111111';

export const token = () => new SignJWT({ email: 'chef@choply.test' })
  .setProtectedHeader({ alg: 'HS256' }).setSubject(CLERK_SUB)
  .setIssuer(ISSUER).setIssuedAt().setExpirationTime('2h')
  .sign(new TextEncoder().encode(SECRET));

let WS = null;
export const setWorkspace = (id) => { WS = id; };

export async function hit(method, path, body, extraHeaders = {}) {
  const tok = await token();
  const headers = {
    Authorization: `Bearer ${tok}`,
    'Content-Type': 'application/json',
    'Idempotency-Key': crypto.randomUUID(),
    ...(WS ? { 'X-Workspace-Id': WS } : {}),
    ...extraHeaders,
  };
  const r = await fetch(`${BASE}${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: r.status, body: json, raw: text.slice(0, 200) };
}

export const ok = (r) => r.status >= 200 && r.status < 400;
export const entitled = (r) => ok(r) || (r.status >= 400 && r.status < 500);

export function report(rows, title) {
  console.log(`\n=== ${title} ===`);
  const bad = [];
  for (const r of rows) {
    const pass = r.ok;
    if (!pass) bad.push(r);
    console.log(`${pass ? 'PASS' : 'FAIL'} ${String(r.status).padEnd(4)} ${r.name}`);
    if (!pass) console.log(`      ${r.raw}`);
  }
  console.log(`\n${rows.length - bad.length}/${rows.length} passed`);
  return bad;
}
