// Full screen + functionality sweep for Choply web.
//
// Boots the isolated local stack (real Postgres + RLS, test-controlled JWKS),
// the real Expo web app with a dev-token identity, then:
//   1. walks every static route,
//   2. creates fixtures through the API and walks every dynamic route,
//   3. exercises the core write flows through the UI,
//   4. re-checks key screens at persona viewports / languages.
// Every route gets a screenshot, and page errors, console errors, failed
// requests and API error responses are attributed to the route that caused
// them.
//
// Run: node .e2e/full-sweep.mjs
import { chromium } from 'playwright';
import { SignJWT, importPKCS8 } from 'jose';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Run the sweep in stages so one OOM-killed stage does not lose the others:
//   SWEEP_STAGE=routes|dynamic|interactions|personas|all node .e2e/full-sweep.mjs
const STAGE = process.env.SWEEP_STAGE ?? 'all';
const runStage = (name) => STAGE === 'all' || STAGE === name;
const ROOT = resolve(import.meta.dirname, '..');
const RUN_SLOT = Number(process.env.E2E_SLOT ?? Math.floor(Math.random() * 900));
const API_PORT = Number(process.env.E2E_API_PORT ?? 8790 + RUN_SLOT);
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 55449 + RUN_SLOT);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 8081 + RUN_SLOT);
const API = `http://localhost:${API_PORT}/v1`;
const WEB = `http://localhost:${WEB_PORT}`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';
const USER_ID = `sweep-${Date.now()}`;
const LOG_DIR = resolve(ROOT, '.e2e/logs/sweep');
const SHOT_DIR = resolve(LOG_DIR, 'shots');
mkdirSync(SHOT_DIR, { recursive: true });
const RESULTS_FILE = resolve(LOG_DIR, `results-${STAGE}.jsonl`);
rmSync(RESULTS_FILE, { force: true });
process.on('uncaughtException', (e) => { console.error('\nuncaught:', e); process.exit(3); });
process.on('unhandledRejection', (e) => { console.error('\nunhandled rejection:', e); process.exit(3); });

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
const jwk = publicKey.export({ format: 'jwk' });
jwk.use = 'sig';
jwk.kid = 'e2e-test-key';
jwk.alg = 'RS256';

let jwksServer;
let stack;
let expo;
let browser;
const results = [];

// ── boot helpers (same contract as browser.mjs) ─────────────────────────────

function startJwks() {
  return new Promise((resolveServer) => {
    jwksServer = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    jwksServer.listen(0, '127.0.0.1', () => {
      const { port } = jwksServer.address();
      resolveServer(`http://127.0.0.1:${port}/.well-known/jwks.json`);
    });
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
    cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  let log = '';
  stack.stdout.on('data', (b) => { log += b; if (process.env.E2E_VERBOSE) process.stdout.write(b); });
  stack.stderr.on('data', (b) => { log += b; if (process.env.E2E_VERBOSE) process.stderr.write(b); });
  return () => log;
}

function spawnExpo(token) {
  const env = {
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
  };
  const expoArgs = ['node_modules/expo/bin/cli', 'start', '--web', '--localhost', '--port', String(WEB_PORT), '--max-workers', '2'];
  if (process.env.E2E_CLEAR === '1') expoArgs.push('--clear');
  expo = spawn(process.execPath, expoArgs, {
    cwd: resolve(ROOT, 'apps/mobile'), env, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  let log = '';
  expo.stdout.on('data', (b) => { log += b; if (process.env.E2E_VERBOSE) process.stdout.write(b); });
  expo.stderr.on('data', (b) => { log += b; if (process.env.E2E_VERBOSE) process.stderr.write(b); });
  return () => log;
}

function assertPortFree(port, label) {
  return new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.once('error', (e) => rejectPort(new Error(`${label} port ${port} is already in use: ${e.message}`)));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolvePort(undefined)));
  });
}

async function waitFor(url, timeoutMs = 120_000) {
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

let TOKEN = '';
async function apiCall(path, method = 'GET', body, extraHeaders = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}

/** Pull the first UUID-looking id out of an arbitrary response shape. */
function extractId(json) {
  if (!json || typeof json !== 'object') return null;
  const seen = new Set();
  const walk = (node, depth) => {
    if (!node || depth > 4 || seen.has(node)) return null;
    if (typeof node === 'string') return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(node) ? node : null;
    if (typeof node !== 'object') return null;
    seen.add(node);
    for (const key of ['id', 'runId', 'workspaceId', 'sessionId', 'cartId', 'chatId']) {
      if (typeof node[key] === 'string') return node[key];
    }
    for (const value of Object.values(node)) {
      const found = walk(value, depth + 1);
      if (found) return found;
    }
    return null;
  };
  return walk(json, 0);
}

const CRASH_MARKERS = /Something went wrong|Unmatched Route|Unexpected Application Error|Cannot read propert|is not a function|TypeError:|ReferenceError:|ErrorBoundary/i;

async function bodyText(page) {
  try { return await page.locator('body').innerText({ timeout: 4000 }); } catch { return ''; }
}

async function waitForBody(page, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const text = await bodyText(page);
    if (text.trim().length > 8) return text;
    if (Date.now() > deadline) return text;
    await page.waitForTimeout(400);
  }
}

/**
 * Visit one route and attribute every error to it.
 * verdict: PASS | WARN (4xx / console noise) | FAIL (crash, blank, 5xx, uncaught)
 */
async function visit(page, route, { label, expectText, saveShot = true } = {}) {
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  const apiErrors = [];
  const onPageError = (e) => pageErrors.push(e.message);
  const onConsole = (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); };
  const onFailed = (r) => {
    // Expo's dev client HEADs the web origin on every route and aborts it:
    // constant noise, not a user-visible failure.
    if (r.method() === 'HEAD' && r.url() === `${WEB}/` && r.failure()?.errorText === 'net::ERR_ABORTED') return;
    failedRequests.push(`${r.method()} ${r.url().slice(0, 160)} — ${r.failure()?.errorText}`);
  };
  const onResponse = (r) => {
    const s = r.status();
    if (s >= 400 && r.url().startsWith(API)) apiErrors.push(`${s} ${r.request().method()} ${r.url().slice(API.length)}`);
  };
  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  page.on('requestfailed', onFailed);
  page.on('response', onResponse);
  const started = Date.now();
  let verdict = 'PASS';
  const problems = [];
  let text = '';
  let url = route;
  try {
    await page.goto(`${WEB}${route}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    text = await waitForBody(page);
    url = new URL(page.url()).pathname + new URL(page.url()).search;
    if (text.trim().length <= 8) { verdict = 'FAIL'; problems.push(`blank screen (text=${JSON.stringify(text.slice(0, 60))})`); }
    if (CRASH_MARKERS.test(text)) { verdict = 'FAIL'; problems.push(`crash marker: ${text.replace(/\s+/g, ' ').match(CRASH_MARKERS)?.[0]}`); }
    if (expectText && !expectText.test(text)) { verdict = verdict === 'FAIL' ? 'FAIL' : 'WARN'; problems.push(`missing expected ${expectText}`); }
    if (!/^\/(language|login|signup|welcome)/.test(url) && /^\/(language|login|signup|welcome)/.test(route) === false) {
      if (/^\/(language|login|signup|welcome)/.test(url)) { verdict = 'FAIL'; problems.push(`redirected to ${url}`); }
    }
  } catch (e) {
    verdict = 'FAIL';
    problems.push(`navigation: ${e.message.split('\n')[0]}`);
  }
  if (pageErrors.length) { verdict = 'FAIL'; problems.push(`pageerror: ${pageErrors[0].slice(0, 200)}`); }
  const fiveHundreds = apiErrors.filter((e) => e.startsWith('5'));
  if (fiveHundreds.length) { verdict = 'FAIL'; problems.push(`API 5xx: ${[...new Set(fiveHundreds)].slice(0, 5).join(' | ')}`); }
  if (verdict === 'PASS' && apiErrors.length) { verdict = 'WARN'; problems.push(`API 4xx: ${[...new Set(apiErrors)].slice(0, 5).join(' | ')}`); }
  if (failedRequests.length) { verdict = verdict === 'PASS' ? 'WARN' : verdict; problems.push(`requestfailed: ${failedRequests[0].slice(0, 160)}`); }
  if (verdict === 'PASS' && consoleErrors.length) { verdict = 'WARN'; problems.push(`console: ${consoleErrors[0].slice(0, 160)}`); }
  if (saveShot) {
    const slug = (label ?? route).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'root';
    await page.screenshot({ path: resolve(SHOT_DIR, `${slug}.png`), fullPage: false }).catch(() => {});
  }
  page.off('pageerror', onPageError);
  page.off('console', onConsole);
  page.off('requestfailed', onFailed);
  page.off('response', onResponse);
  const row = { route, label: label ?? route, verdict, ms: Date.now() - started, problems, sample: text.replace(/\s+/g, ' ').slice(0, 100) };
  results.push(row);
  appendFileSync(RESULTS_FILE, JSON.stringify(row) + '\n');
  const line = `${verdict.padEnd(4)} ${(label ?? route).padEnd(34)} ${String(Date.now() - started).padStart(6)}ms ${problems.join(' ;; ').slice(0, 220)}`;
  console.log(line);
  return { text, verdict, problems };
}

async function interact(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    const row = { route: '(interaction)', label: name, verdict: 'PASS', ms: Date.now() - started, problems: [], sample: detail ?? '' };
    results.push(row);
    appendFileSync(RESULTS_FILE, JSON.stringify(row) + '\n');
    console.log(`PASS ${name.padEnd(34)} ${String(Date.now() - started).padStart(6)}ms ${detail ?? ''}`);
    return true;
  } catch (e) {
    const row = { route: '(interaction)', label: name, verdict: 'FAIL', ms: Date.now() - started, problems: [e.message.split('\n')[0]], sample: '' };
    results.push(row);
    appendFileSync(RESULTS_FILE, JSON.stringify(row) + '\n');
    console.log(`FAIL ${name.padEnd(34)} ${String(Date.now() - started).padStart(6)}ms ${e.message.split('\n')[0]}`);
    return false;
  }
}

// ── main ────────────────────────────────────────────────────────────────────

async function main() {
  await assertPortFree(API_PORT, 'API');
  await assertPortFree(PG_PORT, 'Postgres');
  await assertPortFree(WEB_PORT, 'Expo web');
  const jwksUrl = await startJwks();
  const stackLog = spawnStack(jwksUrl);
  try {
    await waitFor(`${API}/health`);
    console.log(`Stack up on ${API}`);

    TOKEN = await new SignJWT({ sub: USER_ID, email: 'sweep@choply.test' })
      .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
      .setIssuer(CLERK_ISSUER).setIssuedAt().setExpirationTime('2h')
      .sign(await importPKCS8(privateKeyPem, 'RS256'));

    const me = await apiCall('/me');
    if (me.status !== 200) throw new Error(`/me ${me.status}: ${me.text.slice(0, 300)}`);
    console.log(`Identity: ${me.json.email} plan=${me.json.plan}`);

    // Pro entitlement so share/partner/shopping surfaces are reachable.
    // RevenueCat resolves the payer by app_user_id = the profile UUID, and
    // dedupes on event.id (an event without one is ignored).
    const hook = await fetch(`${API}/billing/revenuecat/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer local-revenuecat-secret' },
      body: JSON.stringify({ event: { id: `sweep-${Date.now()}`, type: 'INITIAL_PURCHASE', app_user_id: me.json.id, product_id: 'choply_pro_monthly' } }),
    });
    console.log(`RevenueCat webhook: ${hook.status}`);
    const meAfter = await apiCall('/me');
    console.log(`Plan after webhook: ${meAfter.json?.plan}`);

    const expoLog = spawnExpo(TOKEN);
    try {
      await waitFor(WEB, 180_000);
      console.log(`Expo web up on ${WEB}`);

      // ── fixtures through the real API ────────────────────────────────────
      const fixtures = {};
      if (runStage('dynamic')) {
        const recipe = await apiCall('/recipes', 'POST', {
          title: 'Sweep Paneer Bowl', servings: 2,
          ingredients: [{ name: 'paneer', quantity: 200, unit: 'g' }, { name: 'tomato', quantity: 2, unit: 'pcs' }],
          steps: [{ position: 1, text: 'Brown the paneer.' }, { position: 2, text: 'Simmer the tomato base.' }, { position: 3, text: 'Fold together.' }],
          source: { type: 'manual' },
        });
        fixtures.recipeId = extractId(recipe.json);
        console.log(`fixture recipe: ${recipe.status} ${fixtures.recipeId ?? recipe.text.slice(0, 120)}`);

        const pantry = await apiCall('/pantry/items', 'POST', { name: 'Sweep Paneer', quantity: { value: 250, unit: 'g' }, quality: 'fresh', location: 'fridge' });
        fixtures.pantryId = extractId(pantry.json);
        console.log(`fixture pantry: ${pantry.status} ${fixtures.pantryId ?? pantry.text.slice(0, 120)}`);

        if (fixtures.recipeId) {
          const entry = await apiCall('/calendar/entries', 'POST', { recipeId: fixtures.recipeId, date: new Date().toISOString().slice(0, 10), slot: 'dinner', servings: 2 });
          fixtures.calendarEntryId = extractId(entry.json);
          console.log(`fixture calendar: ${entry.status} ${fixtures.calendarEntryId ?? entry.text.slice(0, 120)}`);

          const wsList = await apiCall('/workspaces');
          const ws = await apiCall('/workspaces', 'POST', { name: `Sweep Home ${Date.now().toString(36)}`, type: 'home' });
          // Prefer the real list: a 402 error body also carries an id, and
          // testing a foreign workspace just produces legitimate 403s.
          fixtures.workspaceId = extractId(wsList.json) ?? extractId(ws.json);
          console.log(`fixture workspace: ${ws.status} ${fixtures.workspaceId ?? ws.text.slice(0, 120)}`);

          const ch = await apiCall('/channels', 'POST', { name: `Sweep Channel ${Date.now().toString(36)}`, description: 'sweep', visibility: 'public' });
          fixtures.channelId = extractId(ch.json);
          console.log(`fixture channel: ${ch.status} ${fixtures.channelId ?? ch.text.slice(0, 120)}`);

          const chat = await apiCall('/ai/chats', 'POST', { title: 'Sweep chat' });
          fixtures.chatId = extractId(chat.json);
          console.log(`fixture chat: ${chat.status} ${fixtures.chatId ?? chat.text.slice(0, 120)}`);

          const run = await apiCall('/agents/shopping/runs', 'POST', { input: { query: 'what am I missing for paneer bowl' } });
          fixtures.agentRunId = extractId(run.json);
          console.log(`fixture agent run: ${run.status} ${fixtures.agentRunId ?? run.text.slice(0, 120)}`);

          const draft = await apiCall('/shopping/cart-drafts', 'POST', { recipeIds: [fixtures.recipeId], provider: 'zepto' });
          fixtures.cartId = extractId(draft.json);
          console.log(`fixture cart: ${draft.status} ${fixtures.cartId ?? draft.text.slice(0, 120)}`);

          const partner = await apiCall('/partner/sessions', 'POST', { recipeId: fixtures.recipeId, camera: false, language: 'en-IN' });
          fixtures.partnerSessionId = extractId(partner.json);
          console.log(`fixture partner session: ${partner.status} ${fixtures.partnerSessionId ?? partner.text.slice(0, 120)}`);

          const together = fixtures.partnerSessionId
            ? await apiCall('/cook-together', 'POST', { sessionId: fixtures.partnerSessionId })
            : { status: 'skipped', text: 'no partner session' };
          fixtures.cookTogetherId = extractId(together.json);
          console.log(`fixture cook-together: ${together.status} ${fixtures.cookTogetherId ?? together.text.slice(0, 120)}`);
        }
      }

      browser = await chromium.launch({ headless: true, args: ['--disable-dev-shm-usage'] });
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        locale: 'en-IN',
      });
      const page = await context.newPage();
      page.setDefaultNavigationTimeout(120_000);

      // First launch: language chooser, then the signed-in app.
      await page.goto(WEB, { waitUntil: 'domcontentloaded' });
      await page.getByText('Choose your language', { exact: true }).waitFor({ timeout: 120_000 });
      await page.getByRole('button', { name: 'English', exact: true }).click();
      await page.getByText('What’s cooking?', { exact: true }).waitFor({ timeout: 60_000 });
      console.log('Signed in through the language chooser.\n');

      // ── 1. static routes ────────────────────────────────────────────────
      if (runStage('routes')) {
      console.log('== Static routes ==');
      const staticRoutes = [
        '/home', '/library', '/pantry', '/community', '/calendar', '/ai',
        '/language',
        '/recipe/edit', '/recipe/voice',
        '/imports', '/agents', '/agents/kitchen', '/agents/history', '/ai/history',
        '/inbox', '/memory', '/workspaces',
        '/cooking-iq', '/dietary', '/heirloom', '/creator', '/savings', '/substitutions',
        '/community/channels/create', '/community/creators',
        '/settings', '/settings/about', '/settings/appearance', '/settings/autobuy',
        '/settings/billing', '/settings/language', '/settings/linked-accounts',
        '/settings/notifications', '/settings/privacy', '/settings/profile',
        '/settings/usage', '/settings/vault',
        '/shopping', '/shopping/budget', '/ops', '/workspaces/admin',
      ];
      for (const route of staticRoutes) await visit(page, route, { label: route });
      }

      // ── 2. dynamic routes ──────────────────────────────────────────────
      if (runStage('dynamic')) {
      console.log('\n== Dynamic routes ==');
      const dynamicRoutes = [];
      const push = (route, label, opts = {}) => { if (route) dynamicRoutes.push([route, label, opts]); };
      if (fixtures.recipeId) {
        push(`/recipe/${fixtures.recipeId}`, 'recipe detail');
        push(`/recipe/edit?id=${fixtures.recipeId}`, 'recipe edit');
        push(`/recipe/share?id=${fixtures.recipeId}`, 'recipe share');
        push(`/recipe/scale?id=${fixtures.recipeId}`, 'recipe scale');
        push(`/partner/setup?recipeId=${fixtures.recipeId}`, 'partner setup');
      }
      if (fixtures.pantryId) push(`/pantry/item/${fixtures.pantryId}`, 'pantry item');
      if (fixtures.calendarEntryId) push(`/calendar/entry/${fixtures.calendarEntryId}`, 'calendar entry');
      if (fixtures.channelId) push(`/community/channels/${fixtures.channelId}`, 'channel detail');
      if (fixtures.chatId) push(`/ai/chat/${fixtures.chatId}`, 'ai chat');
      if (fixtures.agentRunId) push(`/agents/run/${fixtures.agentRunId}`, 'agent run');
      if (fixtures.cartId) push(`/shopping/cart/${fixtures.cartId}`, 'shopping cart');
      if (fixtures.workspaceId) {
        push(`/workspaces/${fixtures.workspaceId}`, 'workspace detail');
        push(`/workspaces/${fixtures.workspaceId}/members`, 'workspace members');
        push(`/workspaces/${fixtures.workspaceId}/roles`, 'workspace roles');
        push(`/workspaces/${fixtures.workspaceId}/audit`, 'workspace audit');
      }
      if (fixtures.partnerSessionId) push(`/partner/session/${fixtures.partnerSessionId}`, 'partner session');
      if (fixtures.cookTogetherId) push(`/cook-together/${fixtures.cookTogetherId}`, 'cook together');
      for (const type of ['shopping', 'nutrition', 'budget', 'learning', 'recipe_improvement', 'event_planning', 'kitchen_management', 'meal_plan_optimizer']) {
        push(`/agents/${type}`, `agent ${type}`);
      }
      push('/share-intent?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ', 'share intent');
      push('/+not-found', 'not found');

      for (const [route, label, opts] of dynamicRoutes) await visit(page, route, { label, ...opts });
      }

      // ── 3. core functionality through the UI ──────────────────────────
      if (runStage('interactions')) {
      console.log('\n== Core functionality ==');
      await interact('home: add sheet opens and closes', async () => {
        await page.goto(`${WEB}/home`, { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'Add recipe or start a session' }).click();
        await page.getByText('Add recipe', { exact: true }).waitFor({ timeout: 10_000 });
        await page.getByRole('button', { name: 'Cancel' }).click();
        await page.getByText('Add recipe', { exact: true }).waitFor({ state: 'detached', timeout: 10_000 });
        return 'sheet opened and cancelled';
      });

      await interact('recipe: create through the form', async () => {
        await page.goto(`${WEB}/recipe/edit`, { waitUntil: 'domcontentloaded' });
        await page.getByLabel('Recipe title').fill('Sweep UI Curry');
        await page.getByLabel('Description').fill('Created by the full sweep.');
        await page.getByLabel('Servings').fill('2');
        await page.getByLabel('Ingredient name').first().fill('paneer');
        await page.getByLabel(/Quantity/).first().fill('200');
        await page.getByLabel(/Unit/).first().fill('g');
        await page.getByLabel('Method').fill('Brown.\nSimmer.\nServe.');
        await page.getByRole('button', { name: 'Save recipe' }).click();
        await page.getByText('Sweep UI Curry', { exact: true }).first().waitFor({ timeout: 30_000 });
        return 'saved and detail opened';
      });

      await interact('library: search filters', async () => {
        await page.goto(`${WEB}/library`, { waitUntil: 'domcontentloaded' });
        const search = page.getByPlaceholder(/search/i).first();
        await search.waitFor({ timeout: 20_000 });
        await search.fill('Sweep UI Curry');
        await page.waitForTimeout(1200);
        const body = await bodyText(page);
        if (!/Sweep UI Curry/.test(body)) throw new Error('search did not surface the recipe');
        return 'search surfaced the recipe';
      });

      await interact('library: bulk selection count', async () => {
        await page.goto(`${WEB}/library`, { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'Select' }).first().click();
        await page.locator('[role="button"][aria-label="Sweep UI Curry"]').first().click();
        await page.getByText('1 selected').waitFor({ timeout: 10_000 });
        return '1 selected rendered';
      });

      await interact('calendar: plan a recipe into a meal slot', async () => {
        await page.goto(`${WEB}/calendar`, { waitUntil: 'domcontentloaded' });
        await page.getByLabel('Plan breakfast').first().waitFor({ timeout: 20_000 });
        await page.getByLabel('Plan breakfast').first().click();
        const row = page.getByLabel('Plan Sweep UI Curry').first();
        await row.waitFor({ timeout: 20_000 });
        await row.click();
        await page.locator('[role="button"]', { hasText: 'Sweep UI Curry' }).first().waitFor({ timeout: 20_000 });
        return 'planned';
      });

      await interact('pantry: add item through the UI', async () => {
        await page.goto(`${WEB}/pantry`, { waitUntil: 'domcontentloaded' });
        await page.getByText('Pantry', { exact: true }).first().waitFor({ timeout: 30_000 });
        await page.getByRole('button', { name: 'Add item' }).click();
        await page.getByPlaceholder(/^Item name/).fill('Sweep UI Tomatoes');
        await page.getByPlaceholder(/^(Quantity|Qty)$/).fill('3');
        await page.getByRole('button', { name: 'Unit' }).click();
        await page.getByRole('button', { name: 'pcs — piece' }).click();
        await page.getByRole('button', { name: 'Add to pantry' }).click();
        await page.getByText('Sweep UI Tomatoes', { exact: true }).waitFor({ timeout: 20_000 });
        return 'added and listed';
      });

      await interact('settings: dark then light applies live', async () => {
        await page.goto(`${WEB}/settings/appearance`, { waitUntil: 'domcontentloaded' });
        // body is transparent under RN Web; read the painted plate at the root.
        const bgAtRoot = () => page.evaluate(() => {
          let el = document.elementFromPoint(5, 5);
          while (el) {
            const c = getComputedStyle(el).backgroundColor;
            if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c;
            el = el.parentElement;
          }
          return getComputedStyle(document.body).backgroundColor;
        });
        await page.getByRole('radio', { name: /dark/i }).click();
        await page.waitForTimeout(900);
        const darkBg = await bgAtRoot();
        await page.getByRole('radio', { name: /light/i }).click();
        await page.waitForTimeout(900);
        const lightBg = await bgAtRoot();
        if (darkBg === lightBg) throw new Error(`root background identical in both modes: ${darkBg}`);
        return `dark=${darkBg} light=${lightBg}`;
      });

      await interact('language: switch to Hindi and back', async () => {
        await page.goto(`${WEB}/settings/language`, { waitUntil: 'domcontentloaded' });
        const before = await bodyText(page);
        await page.getByText(/हिन्दी|Hindi/).first().click();
        await page.waitForTimeout(1500);
        const after = await bodyText(page);
        if (after === before) throw new Error('screen did not change after language switch');
        // back to English
        await page.getByText(/English|अंग्रेज़ी/).first().click();
        await page.waitForTimeout(1200);
        return 'switched to Hindi and back';
      });

      await interact('ai: chat sends and gets a reply', async () => {
        await page.goto(`${WEB}/ai`, { waitUntil: 'domcontentloaded' });
        const input = page.getByPlaceholder(/ask|message|type/i).first();
        await input.waitFor({ timeout: 20_000 });
        await input.fill('Suggest a quick paneer dinner.');
        await page.getByRole('button', { name: /send/i }).first().click();
        const deadline = Date.now() + 60_000;
        let body = '';
        while (Date.now() < deadline) {
          await page.waitForTimeout(2000);
          body = await bodyText(page);
          if (/paneer/i.test(body) && body.length > 300) break;
        }
        if (!/paneer/i.test(body)) throw new Error('no AI reply rendered within 60s');
        return 'reply rendered';
      });
      }

      // ── 4. persona passes: width + language/rtl ───────────────────────
      if (runStage('personas')) {
      console.log('\n== Persona viewports ==');
      const personaRoutes = ['/home', '/library', '/pantry', '/community', '/calendar', '/ai', '/settings'];
      for (const width of [320, 375, 430, 768]) {
        await page.setViewportSize({ width, height: width === 768 ? 1024 : 844 });
        for (const route of personaRoutes) {
          await visit(page, route, { label: `w${width}${route}`, saveShot: false });
        }
        // horizontal overflow check per width
        await page.goto(`${WEB}/home`, { waitUntil: 'domcontentloaded' });
        await waitForBody(page);
        const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
        if (overflow.scrollWidth > overflow.innerWidth + 1) {
          results.push({ route: '/home', label: `overflow@${width}`, verdict: 'WARN', ms: 0, problems: [`horizontal overflow ${overflow.scrollWidth}/${overflow.innerWidth}`], sample: '' });
          console.log(`WARN overflow@${width}                    ${overflow.scrollWidth}/${overflow.innerWidth}px`);
        } else {
          console.log(`PASS overflow@${width}                    ${overflow.scrollWidth}/${overflow.innerWidth}px`);
        }
      }
      await page.setViewportSize({ width: 390, height: 844 });

      console.log('\n== Persona languages ==');
      const langRoutes = ['/home', '/library', '/pantry', '/community', '/settings'];
      for (const [name, pick, back] of [
        ['Arabic (RTL)', /العربية|Arabic/, /English|الإنجليزية/],
        ['Japanese', /日本語|Japanese/, /English|英語/],
      ]) {
        await page.goto(`${WEB}/settings/language`, { waitUntil: 'domcontentloaded' });
        await page.getByText(pick).first().click();
        await page.waitForTimeout(1500);
        for (const route of langRoutes) await visit(page, route, { label: `${name.split(' ')[0]}${route}`, saveShot: false });
        const dir = await page.evaluate(() => getComputedStyle(document.body).direction);
        console.log(`     locale direction: ${dir}`);
        await page.goto(`${WEB}/settings/language`, { waitUntil: 'domcontentloaded' });
        await page.getByText(back).first().click();
        await page.waitForTimeout(1200);
      }
      }

      await context.close();
    } catch (e) {
      console.error('\n--- Expo log tail ---\n' + expoLog().slice(-4000));
      throw e;
    }
  } catch (e) {
    console.error('\n--- Stack log tail ---\n' + stackLog().slice(-4000));
    throw e;
  } finally {
    if (browser) await browser.close().catch(() => {});
    for (const child of [expo, stack]) {
      if (!child || child.killed) continue;
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
    }
    jwksServer?.close();
  }
}

main().then(() => {
  const fails = results.filter((r) => r.verdict === 'FAIL');
  const warns = results.filter((r) => r.verdict === 'WARN');
  const report = {
    generatedAt: new Date().toISOString(),
    api: API,
    totals: { checks: results.length, pass: results.length - fails.length - warns.length, warn: warns.length, fail: fails.length },
    results,
  };
  writeFileSync(resolve(LOG_DIR, `report-${STAGE}.json`), JSON.stringify(report, null, 2));
  console.log(`\n==== SWEEP SUMMARY: ${results.length} checks, ${fails.length} FAIL, ${warns.length} WARN ====`);
  for (const f of fails) console.log(`FAIL ${f.label}: ${f.problems.join(' ;; ')}`);
  for (const w of warns) console.log(`WARN ${w.label}: ${w.problems.join(' ;; ')}`);
  console.log(`Report: ${resolve(LOG_DIR, `report-${STAGE}.json`)}`);
  process.exit(fails.length ? 1 : 0);
}).catch((error) => {
  console.error('\nSweep crashed:', error);
  process.exit(2);
});
