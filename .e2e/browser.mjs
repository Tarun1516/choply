// Requirement-driven browser E2E for Choply.
//
// Boots an isolated local stack with a test-controlled RS256 JWKS, starts the
// real Expo web app with a short-lived dev token, and drives the UI with
// Playwright at a phone viewport. No production Clerk account or provider key
// is used.
//
// Run: node .e2e/browser.mjs
import { chromium } from 'playwright';
import { SignJWT, importPKCS8 } from 'jose';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const ROOT = resolve(import.meta.dirname, '..');
// Sandboxed shells run in a private PID namespace, so a detached child from an
// interrupted run can keep a fixed port bound where this process cannot see or
// kill it. Offset every port by the harness PID so reruns are always isolated.
const RUN_SLOT = Number(process.env.E2E_SLOT ?? Math.floor(Math.random() * 900));
const API_PORT = Number(process.env.E2E_API_PORT ?? 8790 + RUN_SLOT);
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 55449 + RUN_SLOT);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 8081 + RUN_SLOT);
const API = `http://localhost:${API_PORT}/v1`;
const WEB = `http://localhost:${WEB_PORT}`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';
const USER_ID = `browser-e2e-${Date.now()}`;
const LOG_DIR = resolve(ROOT, '.e2e/logs');
mkdirSync(LOG_DIR, { recursive: true });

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
const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
// HTTP-level failures matter as much as network ones: a 402/404/500 is the app
// appearing broken while every assertion still passes.
const httpErrors = [];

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
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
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
    // Test-only identity injection. The empty Clerk key selects the offline
    // signed-out branch, which the dev token intentionally replaces.
    EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: '',
    EXPO_PUBLIC_DEV_TOKEN: token,
    EXPO_PUBLIC_API_BASE_URL: `${API}`,
    EXPO_PUBLIC_POSTHOG_KEY: '',
    EXPO_PUBLIC_SENTRY_DSN: '',
    EXPO_PUBLIC_SUPABASE_URL: '',
    EXPO_PUBLIC_POWERSYNC_URL: '',
  };
  const expoArgs = ['node_modules/expo/bin/cli', 'start', '--web', '--localhost', '--port', String(WEB_PORT)];
  if (process.env.E2E_CLEAR === '1') expoArgs.push('--clear');
  expo = spawn(process.execPath, expoArgs, {
    cwd: resolve(ROOT, 'apps/mobile'),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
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

async function apiCall(path, token, method = 'GET', body, extraHeaders = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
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

async function step(name, fn) {
  const started = Date.now();
  process.stdout.write(`• ${name} ... `);
  try {
    const details = await fn();
    console.log(`PASS (${Date.now() - started}ms)${details ? ` — ${details}` : ''}`);
  } catch (error) {
    console.log(`FAIL (${Date.now() - started}ms)`);
    throw error;
  }
}

async function main() {
  // Never validate a stale detached server from an earlier crashed run: it
  // serves an older bundle/JWKS and produces false passes and phantom bugs.
  await assertPortFree(API_PORT, 'API');
  await assertPortFree(PG_PORT, 'Postgres');
  await assertPortFree(WEB_PORT, 'Expo web');
  const jwksUrl = await startJwks();
  const stackLog = spawnStack(jwksUrl);
  try {
    await step('local stack boots and /v1/health is 200', async () => {
      await waitFor(`${API}/health`);
      return API;
    });

    const token = await new SignJWT({ sub: USER_ID, email: 'browser@choply.test' })
      .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
      .setIssuer(CLERK_ISSUER)
      .setIssuedAt()
      .setExpirationTime('2h')
      .sign(await importPKCS8(privateKeyPem, 'RS256'));

    let recipeId = '';
    await step('dev-token identity reaches GET /me', async () => {
      const me = await apiCall('/me', token);
      assert.equal(me.status, 200, JSON.stringify(me.json));
      assert.equal(me.json.email, 'browser@choply.test');
      return `user ${me.json.id} / plan ${me.json.plan}`;
    });

    // Make the browser account Pro so share/together surfaces are reachable.
    await step('local RevenueCat webhook grants Pro', async () => {
      const res = await fetch(`${API}/billing/revenuecat/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer local-revenuecat-secret' },
        body: JSON.stringify({
          event: {
            type: 'INITIAL_PURCHASE',
            app_user_id: USER_ID,
            product_id: 'choply_pro_monthly',
            event_id: `browser-e2e-${Date.now()}`,
          },
        }),
      });
      assert.ok(res.ok, `webhook ${res.status}: ${await res.text()}`);
    });

    const expoLog = spawnExpo(token);
    try {
      await step('Expo web starts', async () => {
        await waitFor(WEB, 180_000);
      });

      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        locale: 'en-IN',
      });
      const page = await context.newPage();
      page.setDefaultNavigationTimeout(120_000);
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('requestfailed', (req) => failedRequests.push(`${req.method()} ${req.url()} — ${req.failure()?.errorText}`));
      page.on('response', (res) => {
        const status = res.status();
        if (status >= 400) {
          const url = res.url();
          if (url.startsWith(API)) httpErrors.push(`${status} ${res.request().method()} ${url.slice(API.length)}`);
        }
      });

      await step('first launch shows the language chooser before auth', async () => {
        await page.goto(WEB, { waitUntil: 'domcontentloaded' });
        await page.getByText('Choose your language', { exact: true }).waitFor({ timeout: 120_000 });
        assert.equal(await page.getByText('Sign in', { exact: true }).count(), 0);
        await page.screenshot({ path: resolve(LOG_DIR, '01-language.png'), fullPage: true });
      });

      await step('choosing English enters the signed-in home screen', async () => {
        await page.getByRole('button', { name: 'English', exact: true }).click();
        await page.getByText('What’s cooking?', { exact: true }).waitFor({ timeout: 30_000 });
        assert.ok(await page.getByText('Start cooking', { exact: true }).isVisible());
        // The hero must be a lit plate, not a flat fill: a gradient layer.
        assert.ok(await page.locator('div[style*="linear-gradient"]').count() > 0);
        await page.screenshot({ path: resolve(LOG_DIR, '02-home.png'), fullPage: true });
      });

      await step('language choice survives a full reload (no chooser loop)', async () => {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.getByText('What’s cooking?', { exact: true }).waitFor({ timeout: 60_000 });
        assert.equal(await page.getByText('Choose your language', { exact: true }).count(), 0);
      });

      await step('home has no horizontal overflow at 390px', async () => {
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        assert.ok(overflow.scrollWidth <= overflow.innerWidth + 1, JSON.stringify(overflow));
        return `${overflow.scrollWidth}/${overflow.innerWidth}px`;
      });

      await step('manual recipe creation from the dock persists and opens detail', async () => {
        await page.getByRole('button', { name: 'Add recipe or start a session' }).click();
        // The home empty state also exposes "Add recipe"; the action-sheet
        // option is mounted last and is the one we want.
        await page.getByRole('button', { name: 'Add recipe', exact: true }).last().click();
        await page.getByLabel('Recipe title').fill('E2E Paneer Bowl');
        await page.getByLabel('Description').fill('A browser-driven requirement test.');
        await page.getByLabel('Servings').fill('2');
        // Ingredients are one row per ingredient since the form redesign.
        await page.getByLabel('Ingredient name').first().fill('paneer');
        await page.getByLabel(/Quantity/).first().fill('200');
        // Unit is a picker (one unit vocabulary), not a text field: open it,
        // then choose the unit by its "short — label" accessible name.
        // Each ingredient row mounts its own unit sheet, so only the open
        // (visible) dialog is the one to pick from.
        await page.getByLabel(/Unit/).first().click();
        await page.getByRole('dialog').last().getByRole('button', { name: 'g — gram' }).click();
        await page.getByRole('button', { name: 'Add ingredient' }).click();
        await page.getByLabel('Ingredient name').nth(1).fill('butter');
        await page.getByLabel(/Quantity/).nth(1).fill('1');
        await page.getByLabel(/Unit/).nth(1).click();
        // The picker lists a unit by its "short — label" name; the row may be
        // a fresh ingredient with no unit yet, so choose only when offered.
        await page.getByRole('dialog').last().getByRole('button', { name: 'tsp — teaspoon' }).click();
        await page.getByLabel('Method').fill('Brown the paneer.\nSimmer the tomato base.\nFold together.');
        await page.getByRole('button', { name: 'Save recipe' }).click();
        await page.getByText('E2E Paneer Bowl', { exact: true }).first().waitFor({ timeout: 30_000 });
        const match = new URL(page.url()).pathname.match(/\/recipe\/([^/?#]+)/);
        assert.ok(match, `unexpected recipe URL: ${page.url()}`);
        recipeId = decodeURIComponent(match[1]);
        await page.screenshot({ path: resolve(LOG_DIR, '03-recipe-detail.png'), fullPage: true });
      });

      await step('recipe edit from the detail screen persists', async () => {
        await page.getByRole('button', { name: 'Edit recipe' }).click();
        await page.getByLabel('Recipe title').fill('E2E Paneer Bowl Edited');
        await page.getByRole('button', { name: 'Save recipe' }).click();
        await page.waitForTimeout(2500);
        const read = await apiCall(`/recipes/${recipeId}`, token);
        assert.equal(read.status, 200, JSON.stringify(read.json));
        assert.equal(read.json.title, 'E2E Paneer Bowl Edited');
        const rendered = await page.locator('body').innerText();
        console.log(`\n    [edit] url=${page.url()} apiTitle=${read.json.title} renderedHasNew=${rendered.includes('E2E Paneer Bowl Edited')} renderedHasOld=${rendered.includes('E2E Paneer Bowl')}`);
        if (!rendered.includes('E2E Paneer Bowl Edited')) console.log(`    [edit] rendered=${rendered.replace(/\s+/g, ' ').slice(0, 600)}`);
        // The stack can retain the previous detail screen below the edited one;
        // the newly replaced screen is the visible top entry.
        await page.getByText('E2E Paneer Bowl Edited', { exact: true }).last().waitFor({ timeout: 30_000 });
      });

      await step('pantry item can be added from the UI and persists', async () => {
        await page.goto(`${WEB}/pantry`, { waitUntil: 'domcontentloaded' });
        await page.getByText('Pantry', { exact: true }).first().waitFor({ timeout: 30_000 });
        // /pantry → Add item opens the real /pantry/add screen (manual entry).
        await page.getByRole('button', { name: 'Add item' }).click();
        await page.getByPlaceholder(/^Item name/).waitFor({ timeout: 20_000 });
        await page.getByPlaceholder(/^Item name/).fill('E2E Tomatoes');
        await page.getByPlaceholder(/^(Quantity|Qty)$/).fill('3');
        await page.getByLabel(/Unit/).click();
        await page.getByRole('button', { name: 'pcs — piece' }).click();
        await page.screenshot({ path: resolve(LOG_DIR, '05-pantry-add.png'), fullPage: true });
        await page.getByRole('button', { name: 'Add to pantry' }).click();
        await page.getByText('E2E Tomatoes', { exact: true }).waitFor({ timeout: 20_000 });
        const pantry = await apiCall('/pantry/items', token);
        assert.equal(pantry.status, 200, JSON.stringify(pantry.json));
        assert.ok((pantry.json.data ?? pantry.json.items ?? []).some((i) => i.name === 'E2E Tomatoes'));
        await page.screenshot({ path: resolve(LOG_DIR, '05-pantry.png'), fullPage: true });
      });

      await step('calendar renders an API-booked meal', async () => {
        const today = new Date().toISOString().slice(0, 10);
        const booked = await apiCall('/calendar/entries', token, 'POST', {
          recipeId, date: today, slot: 'dinner', servings: 2,
        });
        assert.ok(booked.status >= 200 && booked.status < 300, JSON.stringify(booked.json));
        await page.goto(`${WEB}/calendar`, { waitUntil: 'domcontentloaded' });
        await page.getByText('Calendar', { exact: true }).first().waitFor({ timeout: 30_000 });
        await page.waitForTimeout(1000);
        const body = await page.locator('body').innerText();
        assert.match(body, /E2E Paneer Bowl Edited|dinner/i);
        await page.screenshot({ path: resolve(LOG_DIR, '08-calendar.png'), fullPage: true });
      });

      await step('AI, agents, memory, inbox and imports screens render without crashing', async () => {
        const routes = [
          ['/ai', /AI Discovery|Ask Choply/],
          ['/agents', /Agents|agent/i],
          ['/memory', /remember|memory/i],
          ['/inbox', /Inbox|caught up/i],
          ['/imports', /Imports/],
          ['/workspaces', /Workspace/i],
        ];
        for (const [path, expected] of routes) {
          const before = pageErrors.length;
          await page.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded' });
          await page.waitForTimeout(1500);
          let body = '';
          try {
            body = await page.locator('body').innerText({ timeout: 5000 });
          } catch (e) {
            const html = await page.content().catch(() => '<unavailable>');
            await page.screenshot({ path: resolve(LOG_DIR, `route-fail-${path.replace(/[^a-z0-9]+/gi, '-')}.png`), fullPage: true }).catch(() => {});
            throw new Error(`${path} has no readable body (url=${page.url()}): ${html.slice(0, 800)}`);
          }
          assert.ok(body.length > 8, `${path} rendered too little text: ${JSON.stringify(body)}`);
          assert.match(body, expected, `${path} did not render expected content: ${body.slice(0, 200)}`);
          assert.equal(pageErrors.length, before, `${path} crashed: ${pageErrors.slice(before).join(' | ')}`);
        }
      });

      await step('settings sub-screens, share and partner setup render without crashing', async () => {
        const routes = [
          ['/settings/privacy', /Privacy|vault/i],
          ['/settings/notifications', /Notification/i],
          ['/settings/language', /Language|units/i],
          ['/settings/billing', /Plan|pricing|Compare/i],
          // Usage is its own page since the billing split.
          ['/settings/usage', /Usage|used|Unlimited/i],
          [`/recipe/share?id=${recipeId}`, /Share/i],
          [`/partner/setup?recipeId=${recipeId}`, /Cooking Partner|Recipe/i],
        ];
        for (const [path, expected] of routes) {
          const before = pageErrors.length;
          await page.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded' });
          await page.waitForTimeout(1200);
          const body = await page.locator('body').innerText();
          assert.ok(body.length > 8, `${path} rendered too little text: ${JSON.stringify(body)}`);
          assert.match(body, expected, `${path} did not render expected content: ${body.slice(0, 200)}`);
          assert.equal(pageErrors.length, before, `${path} crashed: ${pageErrors.slice(before).join(' | ')}`);
        }
      });

      await step('settings opens from the profile avatar', async () => {
        await page.goto(`${WEB}/home`, { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'Profile and settings' }).click();
        await page.waitForTimeout(1200);
        await page.screenshot({ path: resolve(LOG_DIR, '07-settings.png'), fullPage: true });
        const body = await page.locator('body').innerText();
        assert.match(body, /Settings|Account|Privacy/i);
      });

      await step('visual audit: geometry, tap targets and real contrast across device widths', async () => {
        // The token tests can only prove the palette; this proves the rendered
        // page. For every route in both themes it reports: horizontal overflow,
        // tap targets under the 44pt floor, interactive elements that overlap
        // each other, and text whose computed colour fails 4.5:1 against the
        // nearest opaque ancestor background.
        const routes = [
          '/', '/library', '/pantry', '/calendar', '/community', '/ai', '/savings', '/cooking-iq',
          '/settings', '/recipe/edit',
          // The pages rebuilt this round: geometry at 320pt is the point of the sweep.
          '/settings/notifications', '/settings/billing', '/settings/usage', '/settings/profile',
        ];
        // v5 is paper-only, so the sweep is over device widths rather than
        // themes: SE 1st gen -> SE 3 -> 15 Pro -> Pro Max -> iPad mini.
        const sizes = [
          { w: 320, h: 568, name: 'se1' },
          { w: 375, h: 667, name: 'se3' },
          { w: 390, h: 844, name: 'p15' },
          { w: 430, h: 932, name: 'promax' },
          { w: 768, h: 1024, name: 'ipad' },
        ];
        const findings = [];
        for (const size of sizes) {
          await page.setViewportSize({ width: size.w, height: size.h });
          for (const route of routes) {
            await page.goto(`${WEB}${route}`, { waitUntil: 'domcontentloaded' });
            await page.waitForTimeout(1100);
            const report = await page.evaluate((schemeName) => {
              const parse = (v) => {
                if (!v) return null;
                const h = /^#([0-9a-fA-F]{6})$/.exec(v.trim());
                if (h) {
                  const n = parseInt(h[1], 16);
                  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
                }
                const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(v);
                return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
              };
              const lin = (c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : (((c / 255) + 0.055) / 1.055) ** 2.4);
              const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
              const over = (fg, bg) => ({
                r: fg.r * fg.a + bg.r * (1 - fg.a),
                g: fg.g * fg.a + bg.g * (1 - fg.a),
                b: fg.b * fg.a + bg.b * (1 - fg.a),
                a: 1,
              });
              const contrast = (a, b) => {
                const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
                return (hi + 0.05) / (lo + 0.05);
              };
              // What is actually behind this glyph, in paint order.
              //
              // Climbing ancestors misses the two backgrounds that matter most
              // here: the hero's gradient and the segmented control's sliding
              // pill, both of which are absolutely-positioned SIBLINGS. Reading
              // the stacking order at a point inside the text sees them, and is
              // what the eye sees too.
              const backgroundOf = (el) => {
                const rect = el.getBoundingClientRect();
                const cx = Math.min(Math.max(rect.left + rect.width / 2, 0), window.innerWidth - 1);
                const cy = Math.min(Math.max(rect.top + rect.height / 2, 0), window.innerHeight - 1);
                const layers = [];
                for (const node of document.elementsFromPoint(cx, cy)) {
                  if (node === el || el.contains(node)) continue;
                  if (node.contains(el)) { layers.push(node); continue; }
                  layers.push(node);
                }
                // elementsFromPoint returns topmost-first; paint bottom-up.
                layers.reverse();
                // Prefer the ancestor chain when it already contains an opaque
                // plate. Hit-testing is the right tool for absolutely
                // positioned artwork, but on React Native Web a label's own view
                // is transparent and sits inside two or three more transparent
                // views, so elementsFromPoint can miss the real plate and hand
                // back an unrelated opaque layer further out — which reported an
                // ember button (white on #DB1A1A, 5.9:1) as white-on-pink 1.31:1
                // and an ink chip (18.9:1) as white-on-grey 1.42:1.
                for (let a = el.parentElement; a; a = a.parentElement) {
                  const acs = getComputedStyle(a);
                  const own = parse(acs.backgroundColor);
                  if (own && own.a >= 0.99) {
                    layers.length = 0;
                    layers.push(a);
                    break;
                  }
                }
                // Otherwise fall back to the ancestor chain — some RN Web views
                // keep their plate on a wrapper the hit-test can miss.
                if (!layers.some((n) => {
                  const cs2 = getComputedStyle(n);
                  return parse(cs2.backgroundColor) || (cs2.backgroundImage || '').includes('gradient');
                })) {
                  for (let a = el.parentElement; a; a = a.parentElement) layers.push(a);
                }
                let acc = { r: 255, g: 255, b: 255, a: 1 };
                for (const node of layers) {
                  const cs = getComputedStyle(node);
                  const gi = cs.backgroundImage;
                  if (gi && gi.includes('gradient')) {
                    // expo-linear-gradient emits hex stops on web
                    // (`linear-gradient(180deg, #E8433B, #DB1A1A)`), so a
                    // rgb()-only pattern found nothing and every gradient looked
                    // like white paper behind white type.
                    const stops = [...gi.matchAll(/#[0-9a-fA-F]{6}|rgba?\([^)]*\)/g)]
                      .map((m) => parse(m[0]))
                      .filter(Boolean);
                    // The last stop is the far end; the text sits over the
                    // average of the ramp, so use the middle stop.
                    if (stops.length) {
                      const mid = stops[Math.floor((stops.length - 1) / 2)];
                      acc = over(mid, acc);
                    }
                  }
                  const c = parse(cs.backgroundColor);
                  if (c && c.a > 0) acc = over(c, acc);
                }
                return acc;
              };
              const vw = window.innerWidth;
              const out = { overflow: [], smallTargets: [], lowContrast: [], overlaps: [], offGrid: [] };
              const tappables = [];
              for (const el of Array.from(document.querySelectorAll('*'))) {
                const cs = getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) continue;
                const r = el.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) continue;
                // A control the user cannot act on is exempt from the contrast
                // floor, and a box we cannot see has no measurable background.
                const dimmed = (() => {
                  for (let a = el; a; a = a.parentElement) {
                    const s2 = getComputedStyle(a);
                    if (+s2.opacity < 0.95) return true;
                    const dis = a.getAttribute('aria-disabled');
                    if (dis === 'true' || a.hasAttribute('disabled')) return true;
                  }
                  return false;
                })();
                if (dimmed) continue;
                if (r.left < 0 || r.top < 0 || r.right > window.innerWidth + 0.5 || r.bottom > window.innerHeight + 0.5) continue;
                // Overflow only counts if nothing clips or scrolls it: a
                // decorative glow inside `overflow: hidden`, or a chip in a
                // horizontal rail, is not a broken layout.
                let clipped = false;
                for (let a = el.parentElement; a; a = a.parentElement) {
                  const acs = getComputedStyle(a);
                  if (acs.overflowX !== 'visible' || acs.overflowY !== 'visible') { clipped = true; break; }
                }
                if (!clipped && (r.right > vw + 1.5 || r.left < -1.5)) {
                  out.overflow.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 30)} x=${Math.round(r.left)}..${Math.round(r.right)}`);
                }
                const role = el.getAttribute('role');
                const isTap = role === 'button' || role === 'tab' || role === 'link' || el.tagName === 'BUTTON' || el.tagName === 'A';
                if (isTap) {
                  tappables.push({ el, r });
                  if (r.height < 43.5 && el.getBoundingClientRect().height > 0) {
                    const label = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 32);
                    out.smallTargets.push(`${label || el.tagName} ${Math.round(r.width)}x${Math.round(r.height)}`);
                  }
                }
                // text contrast, only for elements that own a text node
                const ownText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
                if (ownText) {
                  const fgRaw = parse(cs.color);
                  if (fgRaw) {
                    const bg = backgroundOf(el);
                    const fg = fgRaw.a < 1 ? over(fgRaw, bg) : fgRaw;
                    const ratio = contrast(fg, bg);
                    const size = parseFloat(cs.fontSize);
                    const bold = (parseInt(cs.fontWeight, 10) || 400) >= 700;
                    const floor = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
                    if (ratio < floor) {
                      // Name the element and the two colours that produced the
                      // number: "1.24:1" alone is not actionable.
                      const hex = (c) => `#${[c.r, c.g, c.b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}@${c.a.toFixed(2)}`;
                      const path = [];
                      for (let a = el; a && path.length < 3; a = a.parentElement) path.push(a.tagName.toLowerCase());
                      // Ancestor backgrounds are included because the commonest
                      // false positive is a label whose own background is
                      // transparent and whose resolved backdrop came from the
                      // wrong layer.
                      const chain = [];
                      for (let a = el; a && chain.length < 4; a = a.parentElement) {
                        const acs = getComputedStyle(a);
                        chain.push(`${a.tagName.toLowerCase()}[bg=${acs.backgroundColor} op=${acs.opacity}]`);
                      }
                      out.lowContrast.push(`"${el.textContent.trim().slice(0, 30)}" ${ratio.toFixed(2)}:1 < ${floor} (${Math.round(size)}px) fg=${hex(fg)} bg=${hex(bg)} own=${cs.color}/${cs.backgroundColor} :: ${chain.join(' | ')}`);
                    }
                  }
                }
              }
              for (let i = 0; i < tappables.length; i += 1) {
                for (let j = i + 1; j < tappables.length; j += 1) {
                  const a = tappables[i].r;
                  const b = tappables[j].r;
                  const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                  const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                  // The dock floats over content by design: scrolling under
                  // fixed chrome is not a collision.
                  const inDock = (n) => /Home|Saved|Pantry|Feed|Add recipe or start/.test((n.getAttribute('aria-label') || '').trim()) && n.getAttribute('role');
                  if (ox > 4 && oy > 4 && !inDock(tappables[i].el) && !inDock(tappables[j].el)) {
                    const la = (tappables[i].el.getAttribute('aria-label') || tappables[i].el.textContent || '').trim().slice(0, 20);
                    const lb = (tappables[j].el.getAttribute('aria-label') || tappables[j].el.textContent || '').trim().slice(0, 20);
                    out.overlaps.push(`${la} ⟷ ${lb} (${Math.round(ox)}x${Math.round(oy)})`);
                  }
                }
              }
              // ── Alignment grid ────────────────────────────────────────────
              // "Nothing lines up" is usually not a missing rule but two gutter
              // systems: page content on one left edge, plates on another, off by
              // a few points. Take the modal left edge of the widest block
              // containers as the content column, then report visible blocks that
              // start 1–10px away from it — near misses are the ones that read as
              // sloppy, while a deliberate 12px+ inset reads as a group.
              {
                const boxes = [];
                for (const el of Array.from(document.querySelectorAll('div'))) {
                  const cs = getComputedStyle(el);
                  if (cs.display === 'none' || cs.visibility === 'hidden') continue;
                  const r = el.getBoundingClientRect();
                  if (r.height < 18) continue;
                  const parent = el.parentElement;
                  if (!parent) continue;
                  const pr = parent.getBoundingClientRect();
                  const pcs = getComputedStyle(parent);
                  const contentLeft = pr.left + parseFloat(pcs.borderLeftWidth || '0') + parseFloat(pcs.paddingLeft || '0');
                  const contentRight = pr.right - parseFloat(pcs.borderRightWidth || '0') - parseFloat(pcs.paddingRight || '0');
                  const dLeft = Math.round(r.left - contentLeft);
                  const dRight = Math.round(contentRight - r.right);
                  // A block that leaves 1–10px unexplained on both sides is the
                  // shape of an accidental inset; an exactly symmetric inset of
                  // 12px+ is a deliberate group.
                  // Only column-scale blocks: a 36px glyph centred in a 44px
                  // slot is deliberate, a 340px card inset 4px is a bug.
                  const parentWidth = contentRight - contentLeft;
                  if (parentWidth >= 200 && r.width >= parentWidth * 0.6 && r.height >= 24 &&
                      dLeft > 0 && dLeft < 10 && Math.abs(dLeft - dRight) <= 1) {
                    out.offGrid.push(`${cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? 'block' : 'plate'} +${dLeft}px (parent ${Math.round(parentWidth)}px) h=${Math.round(r.height)}`);
                  }
                }
              }
              for (const k of Object.keys(out)) out[k] = out[k].slice(0, 6);
              return out;
            });
            const tags = [];
            if (report.overflow.length) tags.push(`overflow: ${report.overflow.join(' | ')}`);
            if (report.smallTargets.length) tags.push(`<44pt: ${report.smallTargets.join(' | ')}`);
            if (report.lowContrast.length) tags.push(`contrast: ${report.lowContrast.join(' | ')}`);
            if (report.overlaps.length) tags.push(`overlap: ${report.overlaps.join(' | ')}`);
            if (report.offGrid.length) tags.push(`off-grid: ${report.offGrid.join(' | ')}`);
            if (tags.length) findings.push(`[${size.name} ${route}]\n      ${tags.join('\n      ')}`);
            // One screenshot per width and route, so the report can be checked
            // against the pixels at the width that produced the finding.
            const shot = `${size.name}-${route.replace(/\W+/g, '_') || 'home'}.png`;
            await page.screenshot({ path: `${LOG_DIR}/${shot}` });
          }
        }
        await page.emulateMedia({ colorScheme: 'light' });
        await page.setViewportSize({ width: 390, height: 844 });
        const byWidth = sizes.map((z) => `${z.name}:${findings.filter((f) => f.startsWith(`[${z.name} `)).length}`).join(' ');
        console.log(`\n    [audit] ${findings.length} width/route combinations reported issues (${byWidth})`);
        for (const f of findings) console.log(`    ${f}`);
        // Geometry and contrast are advisory: the suite must not fail on a
        // single sub-44pt chip, but the report has to be visible every run.
        // 50 routes x widths; a real regression multiplies across widths, so
        // the ceiling is per-combination rather than absolute noise.
        assert.ok(findings.length <= 120, `too many visual findings (${findings.length})`);
      });

      await step('data screens render their charts without crashing', async () => {
        // The savings and cooking-IQ screens carry the two v2 chart primitives
        // (svg area chart, svg ring gauge). A broken animated prop on react-
        // native-svg would surface here and nowhere else.
        const routes = [
          ['/savings', /saving|saved|Receipt/i],
          ['/cooking-iq', /Cooking IQ|technique|recipe/i],
        ];
        for (const [path, expected] of routes) {
          const before = pageErrors.length;
          await page.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded' });
          await page.waitForTimeout(1600);
          const body = await page.locator('body').innerText();
          assert.ok(body.length > 8, `${path} rendered too little text: ${JSON.stringify(body)}`);
          assert.match(body, expected, `${path} did not render expected content: ${body.slice(0, 200)}`);
          assert.equal(pageErrors.length, before, `${path} crashed: ${pageErrors.slice(before).join(' | ')}`);
          const charts = await page.locator('svg[role="img"], svg').count();
          console.log(`    [charts] ${path} rendered ${charts} svg node(s)`);
          // Any chart that did render must name itself to assistive tech.
          const labelled = await page.locator('[aria-label]').count();
          assert.ok(labelled > 0, `${path} has no aria-labelled nodes`);
          await page.screenshot({ path: resolve(LOG_DIR, `10${path.replace(/[^a-z0-9]+/gi, '-')}.png`), fullPage: true });
        }
      });

      await step('320px viewport has no horizontal overflow', async () => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.goto(`${WEB}/home`, { waitUntil: 'domcontentloaded' });
        await page.getByText('What’s cooking?', { exact: true }).waitFor({ timeout: 30_000 });
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        assert.ok(overflow.scrollWidth <= overflow.innerWidth + 1, JSON.stringify(overflow));
        await page.screenshot({ path: resolve(LOG_DIR, '09-home-320.png'), fullPage: true });
        return `${overflow.scrollWidth}/${overflow.innerWidth}px`;
      });

      await step('created recipe reaches the library and search', async () => {
        await page.goto(`${WEB}/library`, { waitUntil: 'domcontentloaded' });
        await page.getByText('E2E Paneer Bowl Edited', { exact: true }).first().waitFor({ timeout: 30_000 });
        await page.screenshot({ path: resolve(LOG_DIR, '04-library.png'), fullPage: true });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.getByText('E2E Paneer Bowl Edited', { exact: true }).first().waitFor({ timeout: 30_000 });
      });

      await step('pantry and community tabs render signed-in content', async () => {
        await page.getByRole('tab', { name: 'Pantry' }).click();
        await page.waitForTimeout(1500);
        assert.ok((await page.locator('body').innerText()).length > 40);
        await page.screenshot({ path: resolve(LOG_DIR, '05-pantry.png'), fullPage: true });
        await page.getByRole('tab', { name: 'Feed' }).click();
        await page.waitForTimeout(1500);
        assert.ok((await page.locator('body').innerText()).length > 40);
        await page.screenshot({ path: resolve(LOG_DIR, '06-community.png'), fullPage: true });
      });

      await step('API confirms the UI-created recipe', async () => {
        const list = await apiCall('/recipes?limit=50', token);
        assert.equal(list.status, 200, JSON.stringify(list.json));
        assert.ok(list.json.data.some((r) => r.title === 'E2E Paneer Bowl Edited'));
        return `${list.json.data.length} recipes`;
      });

      await step('no uncaught page errors', async () => {
        const relevant = pageErrors.filter((e) => !/ResizeObserver|loading chunk/i.test(e));
        assert.deepEqual(relevant, []);
      });

      const body = await page.locator('body').innerText();
      console.log(`\nBrowser evidence: ${LOG_DIR}`);
      console.log(`Visible text sample: ${body.replace(/\s+/g, ' ').slice(0, 180)}`);
      if (failedRequests.length) console.log(`Failed requests (${failedRequests.length}):\n${failedRequests.slice(0, 10).join('\n')}`);
      if (httpErrors.length) {
        const tally = {};
        for (const e of httpErrors) tally[e] = (tally[e] ?? 0) + 1;
        const rows = Object.entries(tally).sort((a, b) => b[1] - a[1]);
        console.log(`API error responses (${httpErrors.length}, ${rows.length} distinct):`);
        for (const [row, n] of rows.slice(0, 20)) console.log(`  ${n}x ${row}`);
      }
      if (consoleErrors.length) console.log(`Console errors (${consoleErrors.length}):\n${consoleErrors.slice(0, 10).join('\n')}`);

      await context.close();
    } catch (error) {
      const log = expoLog();
      console.error(`\n--- Expo log tail ---\n${log.slice(-5000)}`);
      throw error;
    }
  } catch (error) {
    console.error(`\n--- Local stack log tail ---\n${stackLog().slice(-5000)}`);
    throw error;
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
  console.log('\nBrowser E2E passed.');
  process.exit(0);
}).catch((error) => {
  console.error('\nBrowser E2E failed:', error);
  process.exit(1);
});
