// Focused visual/structural check for the community chrome redesign:
//   • the back control is present on the hub and inside a channel
//   • the sidebar control sits directly BELOW the back control
//   • the top bar stays visible inside a channel (not painted over)
//   • the sidebar panel opens, lists the sections, and closes
// Boots the same isolated local stack as browser.mjs.
import { chromium } from 'playwright';
import { SignJWT, importPKCS8 } from 'jose';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const RUN_SLOT = Number(process.env.E2E_SLOT ?? Math.floor(Math.random() * 900));
const API_PORT = Number(process.env.E2E_API_PORT ?? 8790 + RUN_SLOT);
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 55449 + RUN_SLOT);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 8081 + RUN_SLOT);
const API = `http://localhost:${API_PORT}/v1`;
const WEB = `http://localhost:${WEB_PORT}`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';
const USER_ID = `sidebar-check-${Date.now()}`;
const SHOT_DIR = resolve(ROOT, '.e2e/logs/sidebar-check');
mkdirSync(SHOT_DIR, { recursive: true });

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
const jwk = publicKey.export({ format: 'jwk' });
Object.assign(jwk, { use: 'sig', kid: 'e2e-test-key', alg: 'RS256' });

let stack;
let expo;
let expoLog = '';
let browser;
const failures = [];
function check(name, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures.push(name);
}

function startJwks() {
  return new Promise((ok) => {
    const srv = createServer((_q, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    srv.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${srv.address().port}/.well-known/jwks.json`));
  });
}

function spawnStack(jwksUrl) {
  const env = {
    ...process.env,
    DATABASE_URL: '', CLERK_ISSUER, CLERK_JWKS_URL: jwksUrl, CLERK_AUDIENCE: '',
    LOCAL_STACK_PORT: String(API_PORT), LOCAL_STACK_PG_PORT: String(PG_PORT),
    LINKED_ACCOUNT_KEK: 'ab'.repeat(32), NODE_ENV: 'development',
  };
  delete env.CLERK_SECRET_KEY;
  rmSync(resolve(ROOT, `.local-stack/pgdata-${PG_PORT}`), { recursive: true, force: true });
  stack = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/local-stack.ts'], {
    cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
}

function spawnExpo(token) {
  const env = {
    ...process.env, CI: '1', BROWSER: 'none', EXPO_NO_TELEMETRY: '1',
    // The cert-pinning config plugin requires @expo/config-plugins, which pnpm
    // keeps out of the app's hoisted tree; point NODE_PATH at it.
    NODE_PATH: [
      resolve(ROOT, 'node_modules/.pnpm/@expo+config-plugins@57.0.13_supports-color@10.2.2_typescript@6.0.3/node_modules'),
      process.env.NODE_PATH,
    ].filter(Boolean).join(':'),
    EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: '', EXPO_PUBLIC_DEV_TOKEN: token,
    EXPO_PUBLIC_API_BASE_URL: API, EXPO_PUBLIC_POSTHOG_KEY: '', EXPO_PUBLIC_SENTRY_DSN: '',
    EXPO_PUBLIC_SUPABASE_URL: '', EXPO_PUBLIC_POWERSYNC_URL: '',
  };
  expo = spawn(process.execPath, ['node_modules/expo/bin/cli', 'start', '--web', '--localhost', '--port', String(WEB_PORT)], {
    cwd: resolve(ROOT, 'apps/mobile'), env, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
}

async function waitFor(url, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* booting */ }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${url}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function apiCall(path, token, method = 'GET', body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  try { return { status: res.status, json: JSON.parse(text) }; } catch { return { status: res.status, json: null }; }
}

/** Bounding box of an element picked by its accessibility label. */
async function boxOf(page, label) {
  const el = page.locator(`[aria-label="${label}"]`).first();
  if (await el.count() === 0) return null;
  return el.boundingBox();
}

async function main() {
  const jwksUrl = await startJwks();
  spawnStack(jwksUrl);
  try {
    await waitFor(`${API}/health`);
    const token = await new SignJWT({ sub: USER_ID, email: 'sidebar@uneats.test' })
      .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
      .setIssuer(CLERK_ISSUER).setIssuedAt().setExpirationTime('2h')
      .sign(await importPKCS8(privateKeyPem, 'RS256'));

    // A community with one channel, so the channel screen is reachable.
    const community = await apiCall('/communities', token, 'POST', { name: 'Pantry Club', visibility: 'public' });
    const communityId = community.json?.id;
    const channel = await apiCall(`/communities/${communityId}/channels`, token, 'POST', { name: 'general', visibility: 'public' });
    const channelId = channel.json?.id;
    check('seed community + channel', Boolean(communityId && channelId), `${communityId} / ${channelId}`);

    // Creation must reflect: both lists the drawer reads have to return what
    // was just created, not a stale snapshot.
    const communitiesAfter = await apiCall('/communities', token);
    check('created community is listed',
      (communitiesAfter.json?.data ?? []).some((cm) => cm.id === communityId),
      `status ${communitiesAfter.status}`);
    const channelsAfter = await apiCall(`/communities/${communityId}/channels`, token);
    check('created channel is listed in its community',
      (channelsAfter.json?.data ?? []).some((ch) => ch.id === channelId),
      `status ${channelsAfter.status}`);

    spawnExpo(token);
    // Metro compiles the whole app on the first request; a bare fetch of the
    // dev server's index is cheaper than waiting on a browser navigation.
    try {
      await waitFor(WEB);
    } catch (e) {
      console.error(`--- Expo log tail ---\n${expoLog.slice(-4000)}`);
      throw e;
    }
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(120_000);

    // English, chosen: the same storage the app reads on first paint.
    await page.goto(WEB, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      localStorage.setItem('uneats.locale', 'en');
      localStorage.setItem('uneats.localeChosen', '1');
    });

    // ── The hub ────────────────────────────────────────────────────────────
    await page.goto(`${WEB}/community`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    await page.screenshot({ path: resolve(SHOT_DIR, 'hub.png'), fullPage: true });
    const hubBack = await boxOf(page, 'Back');
    const hubSide = await boxOf(page, 'Open sidebar');
    check('hub: back control exists', Boolean(hubBack), JSON.stringify(hubBack));
    check('hub: sidebar control exists', Boolean(hubSide), JSON.stringify(hubSide));
    check('hub: sidebar sits below back',
      Boolean(hubBack && hubSide && hubSide.y > hubBack.y + hubBack.height - 1),
      hubBack && hubSide ? `back y=${Math.round(hubBack.y)} h=${Math.round(hubBack.height)} · sidebar y=${Math.round(hubSide.y)}` : '');
    check('hub: both controls share the left edge',
      Boolean(hubBack && hubSide && Math.abs(hubBack.x - hubSide.x) < 2),
      hubBack && hubSide ? `x ${Math.round(hubBack.x)} / ${Math.round(hubSide.x)}` : '');

    // ── Inside a channel ───────────────────────────────────────────────────
    await page.goto(`${WEB}/community/channels/${channelId}?name=general`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    await page.screenshot({ path: resolve(SHOT_DIR, 'channel.png'), fullPage: true });
    const chBack = await boxOf(page, 'Back');
    const chSide = await boxOf(page, 'Open sidebar');
    check('channel: back control exists', Boolean(chBack), JSON.stringify(chBack));
    check('channel: sidebar control exists', Boolean(chSide), JSON.stringify(chSide));
    check('channel: sidebar sits below back',
      Boolean(chBack && chSide && chSide.y > chBack.y + chBack.height - 1),
      chBack && chSide ? `back y=${Math.round(chBack.y)} h=${Math.round(chBack.height)} · sidebar y=${Math.round(chSide.y)}` : '');
    // The bar is the topmost thing in the column; if a gradient overlay painted
    // over it, elementFromPoint at the back button's centre would not be the
    // back button (or a descendant of it).
    if (chBack) {
      const onTop = await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        const hit = el?.closest('[aria-label="Back"]');
        return Boolean(hit);
      }, { x: chBack.x + chBack.width / 2, y: chBack.y + chBack.height / 2 });
      check('channel: back control is hit-testable (nothing paints over it)', onTop);
    }

    // ── The sidebar panel ─────────────────────────────────────────────────
    if (chSide) {
      await page.mouse.click(chSide.x + chSide.width / 2, chSide.y + chSide.height / 2);
      await page.waitForTimeout(1200);
      await page.screenshot({ path: resolve(SHOT_DIR, 'sidebar-open.png'), fullPage: false });
      const panel = await boxOf(page, 'Sidebar');
      check('sidebar: panel opened', Boolean(panel), JSON.stringify(panel));
      const text = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
      // Opened from inside a channel, the drawer has no community context on
      // this route, so it is the home space: Communities, Channels, DMs, Groups.
      // Section titles render in uppercase, so compare case-insensitively.
      for (const label of ['Community hub', 'Direct messages', 'Channels', 'Groups', 'Communities']) {
        check(`sidebar: shows "${label}"`, text.includes(label.toLowerCase()));
      }
      // Tap the scrim (left of the panel is impossible; right of it is the page).
      if (panel) {
        await page.mouse.click(370, 700);
        await page.waitForTimeout(800);
        const after = await boxOf(page, 'Sidebar');
        check('sidebar: closes on scrim tap', !after);
      }
    }
  } finally {
    await browser?.close().catch(() => {});
    try { process.kill(-expo.pid, 'SIGTERM'); } catch { /* already gone */ }
    try { process.kill(-stack.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
  console.log(`\n${failures.length === 0 ? 'ALL CHECKS PASSED' : `${failures.length} FAILED: ${failures.join(', ')}`}`);
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
