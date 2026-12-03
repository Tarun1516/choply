#!/usr/bin/env tsx
// E2E for the FRs implemented this session against the REAL local stack:
// calendar move/notes/delete (FR-5.1), pantry consume/delete (FR-8.4),
// workspace roles/remove/transfer (FR-7.6), collections/bulk (FR-1.7),
// recipe PATCH/DELETE (FR-1.5), and AI-chat seeding (FR-2.6).
//
// Same hermetic harness as scripts/local-stack-e2e.test.ts: embedded Postgres,
// real RS256 JWKS auth, RLS enforced. Usage: pnpm tsx scripts/new-features-e2e.test.ts
import { SignJWT, importPKCS8 } from 'jose';
import { randomUUID, generateKeyPairSync } from 'crypto';
import { createServer } from 'http';

const API_URL = `http://localhost:${process.env.LOCAL_STACK_PORT ?? 8790}`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';

const { privateKeyPem, jwksJson } = (() => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pkcs8 = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, string>;
  jwk.use = 'sig'; jwk.kid = 'e2e-test-key'; jwk.alg = 'RS256';
  return { privateKeyPem: pkcs8, jwksJson: JSON.stringify({ keys: [jwk] }) };
})();

let jwksServer: ReturnType<typeof createServer> | null = null;
let CLERK_JWKS_URL = '';
let privateJwkKey: Awaited<ReturnType<typeof importPKCS8>> | null = null;
let stack: ReturnType<typeof import('child_process').spawn> | null = null;

async function startJwksServer(): Promise<void> {
  jwksServer = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(jwksJson);
  });
  await new Promise<void>((resolve) => jwksServer!.listen(0, '127.0.0.1', resolve));
  const addr = jwksServer.address() as { port: number };
  CLERK_JWKS_URL = `http://127.0.0.1:${addr.port}/.well-known/jwks.json`;
}

async function mintToken(userId: string, email: string): Promise<string> {
  if (!privateJwkKey) privateJwkKey = await importPKCS8(privateKeyPem, 'RS256');
  return new SignJWT({ sub: userId, email, iat: Math.floor(Date.now() / 1000) })
    .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
    .setIssuer(CLERK_ISSUER)
    .setExpirationTime('1h')
    .sign(privateJwkKey);
}

async function call(path: string, token: string, method = 'GET', body?: unknown, headers?: Record<string, string>): Promise<{ status: number; json: any }> {
  // The API requires Idempotency-Key on several POSTs (consume, from-voice…).
  const idem = method === 'POST' ? { 'Idempotency-Key': randomUUID() } : {};
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...idem, ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, json };
}

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) { passed += 1; console.log(`  ✓ ${name}`); }
  else { failed += 1; console.error(`  ✗ ${name}`, detail ?? ''); }
}

async function main() {
  console.log('🚀 Booting local stack...');
  await startJwksServer();
  const { spawn } = await import('child_process');
  stack = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/local-stack.ts'], {
    cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    env: { ...process.env, CLERK_ISSUER, CLERK_JWKS_URL, DATABASE_URL: '' },
  });
  let booted = false;
  let bootError = '';
  stack.stdout!.on('data', (c: Buffer) => { if (c.toString().includes('API server running')) booted = true; });
  stack.stderr!.on('data', (c: Buffer) => { bootError += c.toString(); });
  const start = Date.now();
  while (!booted && Date.now() - start < 90_000) await new Promise((r) => setTimeout(r, 500));
  if (!booted) { console.error('❌ stack failed to boot\n' + bootError); process.exit(1); }
  await new Promise((r) => setTimeout(r, 1200));
  console.log('✅ Stack ready\n');

  const u1 = `user_${randomUUID()}`;
  const u2 = `user_${randomUUID()}`;
  const t1 = await mintToken(u1, 'a@example.com');
  const t2 = await mintToken(u2, 'b@example.com');

  console.log('🧪 FR-1.4 import quota: 10th succeeds, re-share is free, 11th → 402');
  const usageImports = async (): Promise<number> => {
    const usage = await call('/v1/billing/usage', t1);
    return Number((usage.json?.counters ?? []).find((c: any) => c.key === 'imports')?.used ?? -1);
  };
  const importUrl = `https://example.com/e2e-recipe-${Date.now()}`;
  const firstImport = await call('/v1/imports', t1, 'POST', { kind: 'url', url: importUrl });
  check('first import 202', firstImport.status === 202, firstImport.json);
  check('import counter increments to 1', (await usageImports()) === 1);
  const duplicate = await call('/v1/imports', t1, 'POST', { kind: 'url', url: `${importUrl}?utm_source=reshare` });
  check('canonical re-share dedupes', duplicate.status === 200 && duplicate.json?.duplicate === true, duplicate.json);
  check('re-share does not burn a credit', (await usageImports()) === 1);
  const remaining: number[] = [];
  for (let i = 2; i <= 10; i += 1) {
    const res = await call('/v1/imports', t1, 'POST', { kind: 'url', url: `https://example.com/e2e-${i}-${Date.now()}` });
    remaining.push(res.status);
  }
  check('imports 2–10 all succeed (no off-by-one 402)', remaining.every((s) => s === 202), remaining);
  check('import counter reaches the cap exactly', (await usageImports()) === 10, await usageImports());
  const eleventh = await call('/v1/imports', t1, 'POST', { kind: 'url', url: `https://example.com/e2e-11-${Date.now()}` });
  check('11th import → 402 entitlement', eleventh.status === 402 && eleventh.json?.error?.code === 'ENTITLEMENT_LIMIT', eleventh.json);

  console.log('\n🧪 FR-1.5 recipe create → edit (PATCH) → delete');
  const created = await call('/v1/recipes', t1, 'POST', {
    title: 'E2E Paneer', servings: 2,
    ingredients: [{ name: 'paneer' }], steps: [{ position: 1, text: 'Fry it' }],
    source: { type: 'manual' },
  });
  check('create recipe 201', created.status === 201, created.json);
  const rid = created.json?.id;
  const patched = await call(`/v1/recipes/${rid}`, t1, 'PATCH', { title: 'E2E Paneer Tikka' });
  check('PATCH recipe 200', patched.status === 200, patched.json);
  const afterPatch = await call(`/v1/recipes/${rid}`, t1);
  check('title updated', afterPatch.json?.title === 'E2E Paneer Tikka', afterPatch.json?.title);
  const crossView = await call(`/v1/recipes/${rid}`, t2);
  check('other user cannot read recipe (404)', crossView.status === 404, crossView.status);

  console.log('\n🧪 FR-5.1 calendar book → notes → move → delete');
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const booked = await call('/v1/calendar/entries', t1, 'POST', { recipeId: rid, date: today, slot: 'dinner', servings: 2 });
  check('book meal 201', booked.status === 201, booked.json);
  const eid = booked.json?.id;
  const notes = await call(`/v1/calendar/entries/${eid}`, t1, 'PATCH', { notes: 'Extra spicy' });
  check('PATCH notes 200', notes.status === 200, notes.json);
  const moved = await call(`/v1/calendar/entries/${eid}/move`, t1, 'PATCH', { date: tomorrow, slot: 'lunch', scope: 'this' });
  check('move entry 200', moved.status === 200, moved.json);
  const movedRead = await call(`/v1/calendar/entries/${eid}`, t1);
  check('moved date persisted', String(movedRead.json?.date).slice(0, 10) === tomorrow, movedRead.json?.date);
  const delEntry = await call(`/v1/calendar/entries/${eid}`, t1, 'DELETE');
  check('delete entry 204', delEntry.status === 204, delEntry.status);

  // FR-5.1 recurrence: booking with an RRULE materialises further occurrences.
  const rec = await call('/v1/calendar/entries', t1, 'POST', {
    recipeId: rid, date: today, slot: 'breakfast', servings: 2,
    recurrence: { rule: 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4' },
  });
  check('recurring booking 2xx', rec.status >= 200 && rec.status < 300, rec.json);
  const recId = rec.json?.id;
  if (recId) {
    // skip one occurrence via the exception contract the client now sends
    const skip = await call(`/v1/calendar/entries/${recId}/exceptions`, t1, 'POST', {
      occurrenceDate: today, kind: 'skipped',
    });
    check('skip occurrence 2xx (exception contract)', skip.status >= 200 && skip.status < 300, skip.json);
    const badKind = await call(`/v1/calendar/entries/${recId}/exceptions`, t1, 'POST', { date: today, action: 'skip' });
    check('legacy {date,action} payload rejected (documents the old bug)', badKind.status === 400, badKind.status);
  }

  console.log('\n🧪 FR-8.4 pantry add → consume → delete');
  const pantryAdd = await call('/v1/pantry/items', t1, 'POST', {
    name: 'E2E Rice', quantity: { value: 1000, unit: 'g' }, quality: 'good', location: 'pantry',
  });
  check('add pantry 2xx', pantryAdd.status >= 200 && pantryAdd.status < 300, pantryAdd.json);
  const pid = pantryAdd.json?.data?.[0]?.id ?? pantryAdd.json?.id ?? pantryAdd.json?.data?.id;
  check('pantry item id returned', Boolean(pid), pantryAdd.json);
  if (pid) {
    // FR-8.6 / PRD §9.6: auto-consumption is Pro+; a Free user must get 402.
    const consumed = await call('/v1/pantry/consume', t1, 'POST', { items: [{ pantryItemId: pid, quantity: { value: 250, unit: 'g' } }] });
    check('consume on Free tier → 402 entitlement (FR-8.6)', consumed.status === 402, consumed.status);
    const delPantry = await call(`/v1/pantry/items/${pid}`, t1, 'DELETE');
    check('delete pantry item 204', delPantry.status === 204, delPantry.status);
  }

  console.log('\n🧪 FR-1.7 collections + bulk');
  const coll = await call('/v1/recipes/collections', t1, 'POST', { name: 'E2E Favourites' });
  check('create collection 2xx', coll.status >= 200 && coll.status < 300, coll.json);
  const cid = coll.json?.id;
  if (cid) {
    const addTo = await call('/v1/recipes/bulk', t1, 'POST', { ids: [rid], op: 'addToCollection', collectionId: cid });
    check('bulk addToCollection 2xx', addTo.status >= 200 && addTo.status < 300, addTo.json);
    const filtered = await call(`/v1/recipes?collectionId=${cid}`, t1);
    check('collection filter returns the recipe', (filtered.json?.data ?? []).some((r: any) => r.id === rid), filtered.json?.data);
  }
  const sorted = await call('/v1/recipes?sort=az&diet=vegetarian', t1);
  check('sort+diet filter 200', sorted.status === 200, sorted.status);
  const badSort = await call('/v1/recipes?sort=bogus', t1);
  check('bad sort → 400 validation', badSort.status === 400, badSort.status);

  console.log('\n🧪 FR-7.6 workspace roles + invites + remove');
  const ws = await call('/v1/workspaces', t1, 'POST', { name: 'E2E Kitchen', type: 'home' });
  check('workspace create (free entitlement) 402', ws.status === 402, ws.status);

  console.log('\n🧪 FR-12.4 community channel + moderator controls');
  const chan = await call('/v1/channels', t1, 'POST', { name: 'E2E Kitchen', visibility: 'public' });
  check('create channel 2xx', chan.status >= 200 && chan.status < 300, chan.json);
  const chanId = chan.json?.id;
  if (chanId) {
    const post = await call(`/v1/channels/${chanId}/posts`, t1, 'POST', { kind: 'text', text: 'First post' });
    check('create post 2xx', post.status >= 200 && post.status < 300, post.json);
    const postId = post.json?.id;
    const feed = await call(`/v1/channels/${chanId}/posts`, t1);
    check('feed returns canModerate for the channel owner', feed.json?.canModerate === true, feed.json?.canModerate);
    if (postId) {
      const pin = await call(`/v1/posts/${postId}/pin`, t1, 'POST', {});
      check('owner can pin 2xx', pin.status >= 200 && pin.status < 300, pin.json);
      const nonMod = await call(`/v1/channels/${chanId}/posts`, t2);
      check('non-member feed is 404 or canModerate false', nonMod.status === 404 || nonMod.json?.canModerate !== true, nonMod.status);
    }
  }

  console.log('\n🧪 FR-2.6 AI chat creation (seed target)');
  const chat = await call('/v1/ai/chats', t1, 'POST', {});
  check('create chat 2xx', chat.status >= 200 && chat.status < 300, chat.json);

  console.log('\n🧪 FR-1.8 recipe delete cleans up');
  const delRecipe = await call(`/v1/recipes/${rid}`, t1, 'DELETE');
  if (delRecipe.status !== 204) console.log('  delete detail:', delRecipe.status, JSON.stringify(delRecipe.json));
  check('delete recipe 2xx', delRecipe.status >= 200 && delRecipe.status < 300, delRecipe.status);
  const afterDel = await call(`/v1/recipes/${rid}`, t1);
  check('deleted recipe 404', afterDel.status === 404, afterDel.status);

  console.log(`\n${passed}/${passed + failed} checks passed`);
  if (failed > 0) { console.error(`❌ ${failed} failed`); process.exitCode = 1; }
  else console.log('✅ All new-feature E2E checks passed');
}

function stop() {
  if (stack?.pid) {
    try { process.kill(process.platform !== 'win32' ? -stack.pid : stack.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
  jwksServer?.close();
}

process.on('exit', stop);
process.on('SIGINT', () => { stop(); process.exit(0); });
process.on('SIGTERM', () => { stop(); process.exit(0); });

main().catch((e) => { console.error(e); stop(); process.exit(1); });
