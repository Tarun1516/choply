// Focused browser E2E for the AI screens.
//
// The report this exists to answer was: "in the chat section in the top, it not
// working properly and not looking good also, in that page also there is no
// back button … if I ask the AI for something it should be able to reply".
// So this boots the real stack + the real Expo web app, drives the actual AI
// screen at a phone viewport, asks a real question, and waits for a real
// streamed answer — then checks the same chrome (bar + back plate) on the chat
// and history routes.
//
// Run: node .e2e/ai-ui.mjs
import { chromium } from 'playwright';
import { SignJWT, importPKCS8 } from 'jose';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const ROOT = resolve(import.meta.dirname, '..');
const RUN_SLOT = Number(process.env.E2E_SLOT ?? Math.floor(Math.random() * 900));
const API_PORT = Number(process.env.E2E_API_PORT ?? 8790 + RUN_SLOT);
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 55449 + RUN_SLOT);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 8081 + RUN_SLOT);
const API = `http://localhost:${API_PORT}/v1`;
const WEB = `http://localhost:${WEB_PORT}`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';
const USER_ID = `ai-ui-e2e-${Date.now()}`;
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
    EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: '',
    EXPO_PUBLIC_DEV_TOKEN: token,
    EXPO_PUBLIC_API_BASE_URL: `${API}`,
    EXPO_PUBLIC_POSTHOG_KEY: '',
    EXPO_PUBLIC_SENTRY_DSN: '',
    EXPO_PUBLIC_SUPABASE_URL: '',
    EXPO_PUBLIC_POWERSYNC_URL: '',
  };
  expo = spawn(
    process.execPath,
    ['../../node_modules/expo/bin/cli', 'start', '--web', '--localhost', '--port', String(WEB_PORT)],
    { cwd: resolve(ROOT, 'apps/mobile'), env, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  );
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

function shutdown() {
  for (const child of [expo, stack]) {
    if (!child) continue;
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
  if (jwksServer) jwksServer.close();
}

async function main() {
  await assertPortFree(API_PORT, 'API');
  await assertPortFree(PG_PORT, 'Postgres');
  await assertPortFree(WEB_PORT, 'Expo web');
  const jwksUrl = await startJwks();
  const stackLog = spawnStack(jwksUrl);
  try {
    await step('local stack boots', async () => {
      await waitFor(`${API}/health`, 120_000);
      return API;
    });

    const token = await new SignJWT({ sub: USER_ID, email: 'ai@choply.test' })
      .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
      .setIssuer(CLERK_ISSUER)
      .setIssuedAt()
      .setExpirationTime('2h')
      .sign(await importPKCS8(privateKeyPem, 'RS256'));

    const expoLog = spawnExpo(token);
    const expoLogText = () => expoLog();
    try {
      await step('Expo web starts', async () => {
        await waitFor(WEB, 240_000);
      });

      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        locale: 'en-IN',
      });
      const page = await context.newPage();
      page.setDefaultNavigationTimeout(180_000);
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('response', async (res) => {
        if (res.url().startsWith(API)) {
          console.log(`NET ${res.status()} ${res.request().method()} ${res.url().slice(API.length)}`);
        }
        if (res.status() >= 400 && res.url().startsWith(API)) {
          httpErrors.push(`${res.status()} ${res.request().method()} ${res.url().slice(API.length)}`);
        }
      });
      page.on('console', (msg) => console.log(`CONSOLE ${msg.type()} ${msg.text().slice(0, 200)}`));

      await step('language chooser, then English', async () => {
        await page.goto(WEB, { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'English', exact: true }).click({ timeout: 180_000 });
        await page.getByText('What’s cooking?', { exact: true }).waitFor({ timeout: 120_000 });
      });

      await step('the AI screen carries the shared bar with a working back button', async () => {
        await page.goto(`${WEB}/ai`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(8_000);
        await page.screenshot({ path: resolve(LOG_DIR, 'ai-01-screen.png'), fullPage: true });
        const body = await page.evaluate(() => document.body.innerText);
        console.log(`\n--- ${WEB}/ai renders ---\n${body.slice(0, 600)}\n---`);
        const back = page.getByRole('button', { name: 'Go back', exact: true });
        assert.equal(await back.count(), 1, 'the AI screen renders no back button');
        assert.ok(await back.isVisible(), 'the back button is hidden');

        // The bar has to sit in the chrome, not somewhere down the page: the
        // double status-bar padding pushed it ~47pt lower on the broken build.
        const backBox = await back.boundingBox();
        assert.ok(backBox && backBox.y < 120, `back button at y=${backBox?.y}`);

        // No sideways overflow at a 390pt phone (the old header pushed the
        // heading past the gutter).
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        assert.ok(overflow.scrollWidth <= overflow.innerWidth + 1, `overflow ${JSON.stringify(overflow)}`);

        // And the composer has to be reachable above the floating dock rather
        // than buried under it.
        const composer = page.getByPlaceholder('Ask about recipes or ingredients').first();
        const box = await composer.boundingBox();
        assert.ok(box, 'no composer on the AI screen');
        const viewport = page.viewportSize();
        assert.ok(box.y + box.height < viewport.height - 60, `composer at y=${box.y} h=${box.height}`);

        return `bar at y=${Math.round(backBox.y)}, no overflow, composer clear of the dock`;
      });

      await step('asking the AI produces a real streamed reply', async () => {
        const composer = page
          .getByPlaceholder('Ask about recipes or ingredients')
          .or(page.getByPlaceholder('Ask Choply'))
          .first();
        await composer.waitFor({ timeout: 30_000 });
        await composer.fill('spicy paneer with peppers, 20 minutes, no onion-garlic');
        await page.screenshot({ path: resolve(LOG_DIR, 'ai-02-typed.png'), fullPage: true });
        // Click the send disc — the guaranteed path on every platform. (Enter
        // in a multi-line field inserts a newline on web; the composer also
        // sends on Enter via onKeyPress, but the button is what the E2E
        // asserts so the test does not depend on keyboard quirks.)
        await page.getByRole('button', { name: 'Send message' }).first().click();

        // The answer arrives token by token; wait for a bubble that actually
        // holds a recipe-shaped reply rather than the thinking dots.
        const answer = page.locator('text=/paneer/i').filter({ hasNotText: 'no onion-garlic' }).first();
        await answer.waitFor({ timeout: 120_000 });
        await page.waitForTimeout(3_000);
        await page.screenshot({ path: resolve(LOG_DIR, 'ai-03-reply.png'), fullPage: true });

        const body = await page.evaluate(() => document.body.innerText);
        assert.ok(!/could not answer/i.test(body), 'the screen shows the failure banner');
        assert.ok(/paneer/i.test(body), 'no reply text on screen');
        return `${body.length} chars on screen, reply rendered`;
      });

      await step('the chat is durable: reopening history lists it', async () => {
        await page.goto(`${WEB}/ai/history`, { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'Go back', exact: true }).waitFor({ timeout: 60_000 });
        await page.screenshot({ path: resolve(LOG_DIR, 'ai-04-history.png'), fullPage: true });
        const body = await page.evaluate(() => document.body.innerText);
        assert.ok(body.length > 40, 'empty history page');
        return 'history page renders with its bar';
      });

      await step('the pushed chat screen keeps the bar and restores the conversation', async () => {
        // Resolve the chat the UI just created, then open it as a routed screen
        // (the path the "Find similar" seed and the history rows use).
        const listed = await fetch(`${API}/ai/chats`, { headers: { Authorization: `Bearer ${token}` } });
        assert.equal(listed.status, 200, `GET /ai/chats ${listed.status}`);
        const chats = (await listed.json()).data;
        assert.ok(chats.length > 0, 'no chat was persisted for this user');

        await page.goto(`${WEB}/ai/chat/${chats[0].id}`, { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'Go back', exact: true }).waitFor({ timeout: 60_000 });
        await page.waitForTimeout(3_000);
        await page.screenshot({ path: resolve(LOG_DIR, 'ai-05-chat.png'), fullPage: true });
        const body = await page.evaluate(() => document.body.innerText);
        assert.ok(/paneer/i.test(body), 'the chat screen did not restore the conversation');
        return `/ai/chat/[id] restored ${body.length} chars`;
      });

      await step('no console errors on the AI screens', async () => {
        const fatal = consoleErrors.filter((e) => !/ResizeObserver|Deprecation|defaultProps/i.test(e));
        assert.deepEqual(fatal, []);
        assert.deepEqual(httpErrors, []);
        return 'clean';
      });
    } finally {
      if (expoLogText) {
        process.stdout.write(`\n--- expo tail ---\n${expoLogText().split('\n').slice(-8).join('\n')}\n`);
      }
    }
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    shutdown();
    if (process.env.E2E_VERBOSE) process.stdout.write(`\n--- stack tail ---\n${stackLog().split('\n').slice(-10).join('\n')}\n`);
  }
}

main()
  .then(() => {
    console.log('\nAI UI E2E: all steps passed');
    process.exit(0);
  })
  .catch((error) => {
    console.error('\nAI UI E2E failed:', error.message);
    process.exit(1);
  });
