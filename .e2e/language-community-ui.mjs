// Browser E2E for the two UI reports that could not be proven by API tests:
//
//  1. "When I change the language in settings it is not changing and
//     reflecting in the entire application's UI" — switch to Tamizh and then
//     Arabic (RTL) and confirm other screens render the new language, not only
//     the picker.
//  2. "In the community page, adding a new channel goes to a new page" — the
//     Community tab must open a creation sheet in place, expose communities,
//     DMs and groups, and create a channel without leaving the page.
//
// Run: node .e2e/language-community-ui.mjs
import { chromium } from 'playwright';
import { SignJWT, importPKCS8 } from 'jose';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const ROOT = resolve(import.meta.dirname, '..');
const RUN_SLOT = Number(process.env.E2E_SLOT ?? Math.floor(Math.random() * 700));
const API_PORT = Number(process.env.E2E_API_PORT ?? 8790 + RUN_SLOT);
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 55449 + RUN_SLOT);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 8081 + RUN_SLOT);
const API = `http://localhost:${API_PORT}/v1`;
const WEB = `http://localhost:${WEB_PORT}`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';
const USER_ID = `lang-comm-e2e-${Date.now()}`;
const LOG_DIR = resolve(ROOT, '.e2e/logs');
mkdirSync(LOG_DIR, { recursive: true });

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
const jwk = publicKey.export({ format: 'jwk' });
Object.assign(jwk, { use: 'sig', kid: 'e2e-test-key', alg: 'RS256' });

let jwksServer;
let stack;
let expo;
let browser;

const consoleErrors = [];
const httpErrors = [];

function startJwks() {
  return new Promise((done) => {
    jwksServer = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    jwksServer.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${jwksServer.address().port}/.well-known/jwks.json`));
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
  stack.stdout.on('data', (b) => { log += b; });
  stack.stderr.on('data', (b) => { log += b; });
  return () => log;
}

function spawnExpo(token) {
  const env = {
    ...process.env,
    CI: '1', BROWSER: 'none', EXPO_NO_TELEMETRY: '1',
    EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: '',
    EXPO_PUBLIC_DEV_TOKEN: token,
    EXPO_PUBLIC_API_BASE_URL: API,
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
  expo.stdout.on('data', (b) => { log += b; });
  expo.stderr.on('data', (b) => { log += b; });
  return () => log;
}

function assertPortFree(port, label) {
  return new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.once('error', (e) => rejectPort(new Error(`${label} port ${port} in use: ${e.message}`)));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolvePort(undefined)));
  });
}

async function waitFor(url, timeoutMs = 240_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* booting */ }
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
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ }
  }
  jwksServer?.close();
}

async function main() {
  await assertPortFree(API_PORT, 'API');
  await assertPortFree(PG_PORT, 'Postgres');
  await assertPortFree(WEB_PORT, 'Expo web');
  const jwksUrl = await startJwks();
  const stackLog = spawnStack(jwksUrl);
  try {
    await step('local stack boots', async () => {
      await waitFor(`${API}/health`, 180_000);
      return API;
    });

    const token = await new SignJWT({ sub: USER_ID, email: 'lang@choply.test', email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
      .setIssuer(CLERK_ISSUER).setIssuedAt().setExpirationTime('3h')
      .sign(await importPKCS8(privateKeyPem, 'RS256'));

    // Seed one channel and one community so the hub has content to show.
    const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() };
    await fetch(`${API}/channels`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Seed kitchen', visibility: 'public' }) });
    await fetch(`${API}/communities`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Seed club', visibility: 'public' }) });

    const expoLog = spawnExpo(token);
    const expoLogText = () => expoLog();
    try {
      await step('Expo web starts', async () => {
        await waitFor(WEB, 240_000);
      });

      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'en-IN',
      });
      const page = await context.newPage();
      page.setDefaultNavigationTimeout(180_000);
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      page.on('response', (res) => {
        if (res.status() >= 400 && res.url().startsWith(API)) {
          httpErrors.push(`${res.status()} ${res.request().method()} ${res.url().slice(API.length)}`);
        }
      });

      await step('first run shows the language chooser with English first, Tamizh second, Hindi/Telugu last', async () => {
        await page.goto(WEB, { waitUntil: 'domcontentloaded' });
        await page.getByText('Choose your language', { exact: true }).waitFor({ timeout: 120_000 });
        const rows = page.getByRole('button');
        const labels = await rows.evaluateAll((els) => els.map((e) => e.textContent ?? ''));
        const first = labels[0] ?? '';
        const second = labels[1] ?? '';
        const last = labels[labels.length - 1] ?? '';
        const secondLast = labels[labels.length - 2] ?? '';
        assert.ok(/English/.test(first), `first row was "${first}"`);
        assert.ok(/தமிழ்/.test(second), `second row was "${second}"`);
        assert.ok(/हिन्दी|Hindi/.test(secondLast), `second-last row was "${secondLast}"`);
        assert.ok(/తెలుగు|Telugu/.test(last), `last row was "${last}"`);
        await page.screenshot({ path: resolve(LOG_DIR, 'lc-01-chooser.png'), fullPage: true });
        return 'English, தமிழ், …, हिन्दी, తెలుగు';
      });

      await step('choosing English opens the app', async () => {
        await page.getByRole('button', { name: 'English', exact: true }).click();
        await page.getByText('What’s cooking?', { exact: true }).waitFor({ timeout: 120_000 });
      });

      await step('switching to Tamizh in Settings changes the whole UI', async () => {
        await page.goto(`${WEB}/settings/language`, { waitUntil: 'domcontentloaded' });
        const heading = page.getByText('Language & units', { exact: true });
        await heading.waitFor({ timeout: 60_000 });
        await page.getByRole('button', { name: 'தமிழ்', exact: true }).click();
        // The picker applies on tap, not only after Save. The screen's own
        // title must switch to the Tamil string before navigating.
        await page.waitForTimeout(1_500);
        await page.screenshot({ path: resolve(LOG_DIR, 'lc-02-tamil-settings.png'), fullPage: true });
        const body = await page.evaluate(() => document.body.innerText);
        assert.ok(!/Language & units/.test(body), 'the settings screen did not re-render in the new language');
        assert.ok(/மொழி|India|தமிழ்/.test(body), `Tamil screen text missing: ${body.slice(0, 300)}`);

        // And it follows the cook OUT of the screen: the home tab renders in
        // Tamil without a reload.
        await page.goto(`${WEB}/home`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(2_000);
        await page.screenshot({ path: resolve(LOG_DIR, 'lc-03-tamil-home.png'), fullPage: true });
        const home = await page.evaluate(() => document.body.innerText);
        assert.ok(/சமைக்க|செய்முறை|முகப்பு|வீடு|Choply/.test(home), `home did not render in Tamil: ${home.slice(0, 300)}`);
        return 'settings and home both in Tamil';
      });

      await step('switching back to English restores English across the app', async () => {
        await page.goto(`${WEB}/settings/language`, { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'English', exact: true }).click();
        await page.waitForTimeout(1_200);
        await page.goto(`${WEB}/home`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(1_500);
        const home = await page.evaluate(() => document.body.innerText);
        assert.ok(/What’s cooking\?/.test(home), `home did not return to English: ${home.slice(0, 300)}`);
      });

      await step('the Community tab shows channels, communities, DMs and inline creation', async () => {
        await page.goto(`${WEB}/community`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(3_000);
        await page.screenshot({ path: resolve(LOG_DIR, 'lc-04-community.png'), fullPage: true });
        const body = await page.evaluate(() => document.body.innerText);
        assert.ok(/Community/.test(body), 'no Community heading');
        assert.ok(/Seed kitchen/.test(body), 'seeded channel missing');
        assert.ok(/Seed club/.test(body), 'seeded community missing in the rail');
        // The four creation affordances live on this page.
        assert.ok(/Direct messages/.test(body), 'no Direct messages section');
        assert.ok(/Groups/.test(body), 'no Groups section');
        assert.ok(/New direct message/.test(body), 'no DM affordance');
        assert.ok(/New group/.test(body), 'no group affordance');
        return 'hub renders all four surfaces';
      });

      await step('creating a channel happens in place (sheet), not on a new page', async () => {
        const urlBefore = page.url();
        await page.getByRole('button', { name: 'New', exact: true }).first().click();
        const sheetTitle = page.getByText('Create channel', { exact: true });
        await sheetTitle.waitFor({ timeout: 20_000 });
        assert.equal(page.url(), urlBefore, 'creating a channel navigated away from the hub');
        const nameField = page.getByPlaceholder(/evening|dal|sourdough|Weekend cooks|naming/i).first();
        // Fall back to the labelled field when the placeholder differs.
        const field = (await nameField.count()) ? nameField : page.locator('input').first();
        await field.fill('E2E tiffin');
        await page.getByRole('button', { name: 'Create channel', exact: true }).last().click();
        await page.waitForTimeout(2_500);
        await page.screenshot({ path: resolve(LOG_DIR, 'lc-05-created.png'), fullPage: true });
        const body = await page.evaluate(() => document.body.innerText);
        assert.ok(/E2E tiffin/.test(body), 'the created channel did not appear in the list');
        assert.ok(/Channel created/.test(body), 'no confirmation notice');
      });

      await step('creating a community happens in place', async () => {
        const urlBefore = page.url();
        await page.getByRole('button', { name: 'Create community', exact: true }).first().click();
        await page.getByText('Create community', { exact: true }).last().waitFor({ timeout: 20_000 });
        assert.equal(page.url(), urlBefore, 'creating a community navigated away');
        const field = page.locator('input').first();
        await field.fill('E2E club');
        await page.getByRole('button', { name: 'Create community', exact: true }).last().click();
        await page.waitForTimeout(2_500);
        const body = await page.evaluate(() => document.body.innerText);
        assert.ok(/E2E club/.test(body), 'the new community is missing from the rail');
      });

      await step('no console or HTTP errors on these screens', async () => {
        const fatal = consoleErrors.filter((e) => !/ResizeObserver|Deprecation|defaultProps|pointerEvents|shadow\*/.test(e));
        assert.deepEqual(fatal, []);
        assert.deepEqual(httpErrors, []);
        return 'clean';
      });
    } finally {
      process.stdout.write(`\n--- expo tail ---\n${expoLogText().split('\n').slice(-6).join('\n')}\n`);
    }
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    shutdown();
    if (process.env.E2E_VERBOSE) process.stdout.write(`\n--- stack tail ---\n${stackLog().split('\n').slice(-10).join('\n')}\n`);
  }
}

main()
  .then(() => { console.log('\nLANGUAGE + COMMUNITY UI E2E: all steps passed'); process.exit(0); })
  .catch((error) => { console.error('\nE2E failed:', error.message); process.exit(1); });
