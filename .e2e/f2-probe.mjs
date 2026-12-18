// Throwaway F2 runtime probe (full): boots an isolated local stack
// (embedded Postgres + RLS, self-minted RS256 JWKS), then exercises AI Discovery.
import { SignJWT, importPKCS8 } from 'jose';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = '/home/tarun/choply';
const SLOT = Number(process.env.PROBE_SLOT ?? 734);
const API_PORT = 8790 + SLOT;
const PG_PORT = 55449 + SLOT;
const API = `http://localhost:${API_PORT}/v1`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';
const USER_ID = `f2-probe-${Date.now()}`;

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
const jwk = publicKey.export({ format: 'jwk' });
Object.assign(jwk, { use: 'sig', kid: 'probe-key', alg: 'RS256' });

let jwks;
let stack;
let token;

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
    cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  let log = '';
  stack.stdout.on('data', (b) => { log += b; });
  stack.stderr.on('data', (b) => { log += b; });
  return () => log;
}

async function waitFor(url, timeoutMs = 240_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* booting */ }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${url}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function hit(method, path, body) {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  return { status: r.status, text, ct: r.headers.get('content-type') };
}

function parseSse(text) {
  const out = { tokens: '', sources: [], proposal: null, error: null, done: null };
  for (const frame of text.split('\n\n')) {
    const line = frame.split('\n').find((l) => l.startsWith('data:'));
    if (!line) continue;
    let evt;
    try { evt = JSON.parse(line.slice(5).trim()); } catch { continue; }
    if (evt.type === 'token') out.tokens += evt.delta;
    else if (evt.type === 'sources') out.sources = evt.sourceCards;
    else if (evt.type === 'proposal') out.proposal = evt.proposal;
    else if (evt.type === 'error') out.error = evt.message;
    else if (evt.type === 'done') out.done = evt;
  }
  return out;
}

const show = (name, r) => {
  console.log(`\n## ${name}\n  status: ${r.status}  ct: ${r.ct}\n  body: ${r.text.slice(0, 600)}`);
  return r;
};

const settle = (p, ms = 90_000) => Promise.race([p, new Promise((r) => setTimeout(() => r({ status: 'TIMEOUT', text: '', ct: '' }), ms))]);

async function main() {
  jwks = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise((ok) => jwks.listen(0, '127.0.0.1', ok));
  const jwksUrl = `http://127.0.0.1:${jwks.address().port}/.well-known/jwks.json`;
  spawnStack(jwksUrl);
  try {
    await waitFor(`${API}/health`);
    token = await new SignJWT({ sub: USER_ID, email: 'probe@choply.test' })
      .setProtectedHeader({ alg: 'RS256', kid: 'probe-key' })
      .setIssuer(CLERK_ISSUER).setIssuedAt().setExpirationTime('2h')
      .sign(await importPKCS8(privateKeyPem, 'RS256'));

    const created = await hit('POST', '/ai/chats', { title: 'F2 probe' });
    const chatId = JSON.parse(created.text).id;

    // full stream for a recipe ask
    const t0 = Date.now();
    const streamRes = await settle(hit('POST', `/ai/chats/${chatId}/messages`, { content: 'Give me a quick paneer recipe, 20 minutes' }));
    const ms = Date.now() - t0;
    if (typeof streamRes.text === 'string' && streamRes.ct?.includes('event-stream')) {
      const s = parseSse(streamRes.text);
      console.log(`\n## recipe ask stream (${ms}ms)\n  tokens: ${s.tokens.length} chars\n  sources: ${JSON.stringify(s.sources).slice(0, 300)}\n  proposal: ${s.proposal ? JSON.stringify({ id: s.proposal.id, title: s.proposal.recipe?.title, aiCreated: s.proposal.aiCreated, citations: s.proposal.citations?.length, reasons: s.proposal.reasons }) : 'NONE'}\n  error: ${s.error}\n  done: ${JSON.stringify(s.done)}`);
      if (s.proposal) {
        const pid = s.proposal.id;
        // history round-trip
        const hist = await hit('GET', `/ai/chats/${chatId}/messages`);
        const rows = JSON.parse(hist.text).data;
        console.log(`\n## history after ask: ${rows.length} rows; proposal on message: ${JSON.stringify(rows.map((m) => ({ role: m.role, proposal: m.proposal?.id ?? null, status: m.proposal?.status })))}`);
        // variants
        const v = await settle(hit('POST', `/ai/proposals/${pid}/variants`, { instruction: 'make it vegan' }));
        show('POST variants (real parent)', v);
        const vp = v.status < 300 ? JSON.parse(v.text).proposalId : null;
        // accept the variant
        if (vp) {
          const acc = await hit('POST', `/ai/proposals/${vp}/accept`, {});
          show('POST accept variant', acc);
          const rid = acc.status < 300 ? JSON.parse(acc.text).recipeId : null;
          if (rid) {
            show('GET accepted recipe', await hit('GET', `/recipes/${rid}`));
            const srch = await hit('GET', '/recipes?q=Chilli');
            console.log(`\n## library search: ${srch.status} ${srch.text.slice(0, 200)}`);
          }
        }
        // decline parent
        show('POST decline parent', await hit('POST', `/ai/proposals/${pid}/decline`, {}));
        // inbox
        show('GET proposals?status=discarded', await hit('GET', '/ai/proposals?status=discarded'));
        // re-accept from history (FR-2.4)
        const re = await hit('POST', `/ai/proposals/${pid}/accept`, {});
        show('POST re-accept declined proposal (FR-2.4)', re);
        show('POST accept already accepted proposal (double-add?)', await hit('POST', `/ai/proposals/${vp}/accept`, {}));
      }
    } else {
      show('recipe ask (non-stream)', streamRes);
    }

    // SSRF: ask the fetch tool to hit metadata/loopback. This goes through the
    // URL enrichment path in buildDiscoveryContext. The reply must not contain
    // metadata content; and must still answer.
    for (const target of ['http://169.254.169.254/latest/meta-data/', 'http://localhost:8790/v1/health']) {
      const r = await settle(hit('POST', `/ai/chats/${chatId}/messages`, { content: `Read this page and use it: ${target}` }));
      const s = r.ct?.includes('event-stream') ? parseSse(r.text) : { tokens: r.text, error: null };
      console.log(`\n## SSRF probe ${target}\n  status: ${r.status}\n  tokens: ${(s.tokens ?? '').slice(0, 400).replace(/\n/g, ' ')}\n  error: ${s.error}`);
    }

    // recipe with proper shape, then find-similar end-to-end
    const rec = await hit('POST', '/recipes', {
      title: 'Probe Dal', servings: 2,
      ingredients: [{ name: 'toor dal', quantity: 1, unit: 'cup' }],
      steps: [{ position: 1, text: 'Cook it.' }],
      source: { type: 'manual' },
    });
    show('POST /recipes', rec);
    const recipeId = rec.status < 300 ? JSON.parse(rec.text).id : null;
    if (recipeId) {
      const fs = show('POST find-similar', await hit('POST', `/ai/recipes/${recipeId}/find-similar`));
      if (fs.status < 300) {
        const { chatId: fsChat, seedAsk } = JSON.parse(fs.text);
        console.log(`  find-similar seeded chat ${fsChat}: ${seedAsk}`);
        const h = await hit('GET', `/ai/chats/${fsChat}/messages`);
        console.log(`  seeded chat history: ${h.text.slice(0, 300)}`);
      }
    }

    // cross-user ownership: second user token
    const otherToken = await new SignJWT({ sub: `other-${Date.now()}`, email: 'other@choply.test' })
      .setProtectedHeader({ alg: 'RS256', kid: 'probe-key' })
      .setIssuer(CLERK_ISSUER).setIssuedAt().setExpirationTime('2h')
      .sign(await importPKCS8(privateKeyPem, 'RS256'));
    const saved = token; token = otherToken;
    show("other user reads first user's chat", await hit('GET', `/ai/chats/${chatId}/messages`));
    show("other user lists chats", await hit('GET', '/ai/chats'));
    token = saved;
  } finally {
    if (stack) { try { process.kill(-stack.pid, 'SIGTERM'); } catch { /* gone */ } }
    jwks?.close();
  }
}

await main().catch((e) => { console.error('PROBE FAILED:', e.message); process.exitCode = 1; });
