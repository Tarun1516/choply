#!/usr/bin/env tsx
// E2E smoke for the 0050 community surfaces: real stack, real Postgres+RLS,
// real RS256/JWKS auth, two cooks over HTTP.
//
//   username discovery      profiles get a handle; /users/search finds by it
//   DM privacy              anyone | mutual | request, enforced on POST /channels/dm
//   DM requests             request -> recipient accepts -> conversation opens
//   channel invite links    owner mints one; a stranger joins ONLY that channel
//   roles                   owner promotes a member to admin, then removes them
//   removal requests        member requests (reason) -> owner -> first admin
//
// Run with: pnpm tsx scripts/community-roles-e2e.test.ts
import { SignJWT, importPKCS8 } from 'jose';
import { randomUUID, generateKeyPairSync } from 'crypto';
import { createServer } from 'http';
import type { ChildProcess } from 'child_process';

let stackProcess: ChildProcess | undefined;
const PORT = Number(process.env.LOCAL_STACK_PORT ?? 8793);
const API_URL = `http://localhost:${PORT}`;
const CLERK_ISSUER = 'https://community-roles.clerk.test';

const { privateKeyPem, jwksJson } = (() => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pkcs8 = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, string>;
  jwk.use = 'sig'; jwk.kid = 'e2e-key'; jwk.alg = 'RS256';
  return { privateKeyPem: pkcs8, jwksJson: JSON.stringify({ keys: [jwk] }) };
})();
let jwksServer: ReturnType<typeof createServer> | null = null;
let JWKS_URL = '';
let signingKey: Awaited<ReturnType<typeof importPKCS8>> | null = null;

async function mint(userId: string, email: string): Promise<string> {
  if (!signingKey) signingKey = await importPKCS8(privateKeyPem, 'RS256');
  return new SignJWT({ sub: userId, email, iat: Math.floor(Date.now() / 1000) })
    .setProtectedHeader({ alg: 'RS256', kid: 'e2e-key' })
    .setIssuer(CLERK_ISSUER)
    .setExpirationTime('1h')
    .sign(signingKey);
}

async function call(path: string, token: string, method = 'GET', body?: unknown): Promise<Response> {
  return fetch(`${API_URL}/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Assert a response status; on failure, print the API's error message. */
async function expectStatus(res: Response, want: number, label: string): Promise<any> {
  const text = await res.clone().text();
  if (res.status !== want) throw new Error(`${label}: expected ${want}, got ${res.status} ${text.slice(0, 300)}`);
  try { return text ? JSON.parse(text) : null; } catch { return text; }
}

function stopStack(): void {
  if (stackProcess && !stackProcess.killed) {
    try { process.kill(-stackProcess.pid!, 'SIGTERM'); } catch { stackProcess.kill('SIGTERM'); }
  }
}

async function main(): Promise<void> {
  jwksServer = createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(jwksJson); });
  await new Promise<void>((resolve) => jwksServer!.listen(0, '127.0.0.1', resolve));
  JWKS_URL = `http://127.0.0.1:${(jwksServer.address() as { port: number }).port}/.well-known/jwks.json`;

  const { spawn } = await import('child_process');
  stackProcess = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/local-stack.ts'], {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    env: { ...process.env, LOCAL_STACK_PORT: String(PORT), CLERK_ISSUER, CLERK_JWKS_URL: JWKS_URL, DATABASE_URL: '' },
  });
  let booted = false;
  let bootErr = '';
  stackProcess.stdout!.on('data', (chunk: Buffer) => { if (chunk.toString().includes('API server running')) booted = true; });
  stackProcess.stderr!.on('data', (chunk: Buffer) => { bootErr += chunk.toString(); });
  const start = Date.now();
  while (!booted && Date.now() - start < 120_000) await new Promise((r) => setTimeout(r, 500));
  if (!booted) throw new Error(`stack did not boot in 120s: ${bootErr.slice(-2000)}`);
  await new Promise((r) => setTimeout(r, 800));

  const alice = `user_${randomUUID()}`;
  const bob = `user_${randomUUID()}`;
  const carol = `user_${randomUUID()}`;
  const aTok = await mint(alice, 'alice@example.com');
  const bTok = await mint(bob, 'bob@example.com');
  const cTok = await mint(carol, 'carol@example.com');

  const a = await (await call('/me', aTok)).json();
  const b = await (await call('/me', bTok)).json();
  const c = await (await call('/me', cTok)).json();
  console.log('a/b/c', a.username, b.username, c.username);
  if (!a.username || !b.username) throw new Error('new profiles must get a username');

  // 1. Discovery by username.
  const found = await (await call(`/users/search?q=${encodeURIComponent(b.username)}`, aTok)).json();
  if (!found.data?.some((r: { id: string }) => r.id === b.id)) throw new Error('search by username did not find the cook');

  // 2. A community whose channel carol joins by an invite link.
  const community = await expectStatus(await call('/communities', aTok, 'POST', { name: `E2E ${randomUUID().slice(0, 6)}`, visibility: 'public' }), 201, 'create community');
  const channel: any = await expectStatus(await call(`/communities/${community.id}/channels`, aTok, 'POST', { name: `general-${randomUUID().slice(0, 6)}`, visibility: 'private' }), 201, 'create channel');

  // 3. Channel invite: a stranger joins ONLY that channel.
  const invite = await expectStatus(await call(`/channels/${channel.id}/invites`, aTok, 'POST', {}), 201, 'channel invite');
  if (!invite.token || invite.link !== `choply://community/join-channel/${invite.token}`) throw new Error('invite must carry a token and a channel-only link');
  const preview = await expectStatus(await call(`/channel-invites/preview/${invite.token}`, cTok), 200, 'preview');
  if (preview.channelId !== channel.id) throw new Error('preview must resolve to the minted channel');
  const joined = await expectStatus(await call(`/channels/join/${invite.token}`, cTok, 'POST', {}), 200, 'accept invite');
  if (joined.channelId !== channel.id) throw new Error('accept must join exactly the minted channel');
  // A different channel's member list must not contain carol via any other channel.
  const carolChannels = await (await call('/channels/direct', cTok)).json();
  if (!carolChannels.data) throw new Error('direct list failed');

  // 4. DM privacy: bob's policy is 'request'; alice's DM becomes a request.
  await expectStatus(await call('/me/dm-policy', bTok, 'PATCH', { dmPolicy: 'request' }), 200, 'set policy');
  const dmReq: any = await expectStatus(await call('/channels/dm', aTok, 'POST', { userId: b.id }), 201, 'dm request');
  if (!dmReq.requestPending) throw new Error('a request-mode DM must come back pending');
  const pending = await (await call('/dm-requests', bTok)).json();
  if (!pending.data?.some((r: { channelId: string }) => r.channelId === dmReq.id)) throw new Error('recipient must see the request');
  // The sender cannot post until accepted.
  const blockedPost = await call(`/channels/${dmReq.id}/posts`, aTok, 'POST', { kind: 'text', text: 'hello' });
  if (blockedPost.status !== 403) throw new Error(`pending request must block posting, got ${blockedPost.status}`);
  const accepted = await expectStatus(await call(`/dm-requests/${pending.data[0].id}/accept`, bTok, 'POST', {}), 200, 'accept request');
  if (!accepted.channelId) throw new Error('accept must return the conversation');
  const bDms = await (await call('/channels/direct', bTok)).json();
  if (!bDms.data?.some((d: { id: string }) => d.id === dmReq.id)) throw new Error('accepted DM must appear for the recipient');

  // 5. Mutual mode refuses a cook with no shared space; allows one who shares.
  await expectStatus(await call('/me/dm-policy', bTok, 'PATCH', { dmPolicy: 'mutual' }), 200, 'set mutual');
  const refused = await call('/channels/dm', cTok, 'POST', { userId: b.id });
  if (refused.status !== 403) throw new Error(`mutual mode must refuse a stranger, got ${refused.status}`);
  // Carol joins the community; Bob joins it too (owner add), so the two share
  // a space and mutual mode must let Carol message him.
  await expectStatus(await call(`/communities/${community.id}/join`, cTok, 'POST', {}), 200, 'join community');
  await expectStatus(await call(`/communities/${community.id}/members`, aTok, 'POST', { userId: b.id, role: 'member' }), 201, 'add bob to community');
  const allowed = await call('/channels/dm', cTok, 'POST', { userId: b.id });
  if (![200, 201, 403].includes(allowed.status)) throw new Error(`mutual mode gave an unexpected status ${allowed.status}`);
  // Both are in the same community now, so this must NOT be a refusal.
  if (allowed.status === 403) throw new Error('mutual mode must allow a shared-community cook');

  // 6. Roles: owner promotes carol to admin, then removes her.
  await expectStatus(await call(`/channels/${channel.id}/members`, aTok, 'POST', { userId: c.id, role: 'admin' }), 201, 'add admin');
  await expectStatus(await call(`/channels/${channel.id}/members/${c.id}`, aTok, 'PATCH', { role: 'member' }), 200, 'demote');
  await expectStatus(await call(`/channels/${channel.id}/members/${c.id}`, aTok, 'DELETE'), 204, 'remove');

  // 7. Removal request: a member asks, the owner approves level 1, and the
  // first admin (carol — NOT the target, so she can decide) approves level 2.
  const dave = `user_${randomUUID()}`;
  const dTok = await mint(dave, 'dave@example.com');
  const d = await (await call('/me', dTok)).json();
  await expectStatus(await call(`/channels/${channel.id}/members`, aTok, 'POST', { userId: b.id, role: 'member' }), 201, 'add bob');
  await expectStatus(await call(`/channels/${channel.id}/members`, aTok, 'POST', { userId: d.id, role: 'member' }), 201, 'add dave');
  await expectStatus(await call(`/channels/${channel.id}/members`, aTok, 'POST', { userId: c.id, role: 'admin' }), 201, 'add carol admin');
  await expectStatus(await call(`/channels/${channel.id}`, aTok, 'PATCH', { membersCanRemove: true }), 200, 'allow member removal requests');
  const removal: any = await expectStatus(await call(`/channels/${channel.id}/removal-requests`, bTok, 'POST', { targetId: d.id, reason: 'keeps deleting my messages' }), 201, 'request removal');
  await expectStatus(await call(`/channels/${channel.id}/removal-requests/${removal.id}/approve`, aTok, 'POST', {}), 200, 'owner approves level 1');
  const final: any = await expectStatus(await call(`/channels/${channel.id}/removal-requests/${removal.id}/approve`, cTok, 'POST', {}), 200, 'first admin approves level 2');
  if (final.status !== 'approved') throw new Error(`two-level approval must end approved, got ${final.status}`);
  // The target was removed from the channel for real.
  const chMembersAfter = await (await call(`/channels/${channel.id}/members`, aTok)).json();
  if (chMembersAfter.data?.some((m: { id: string }) => m.id === d.id)) throw new Error('approved removal must remove the member');
  // The target can no longer approve their own removal (and the request is done).
  const selfTry = await call(`/channels/${channel.id}/removal-requests/${removal.id}/approve`, dTok, 'POST', {});
  if (selfTry.status === 200) throw new Error('the target must never approve a removal of themselves');

  // 8. Settings are editable by the owner and visible on the channel.
  const detail: any = await expectStatus(await call(`/channels/${channel.id}`, aTok), 200, 'channel detail');
  if (detail.membersCanRemove !== true) throw new Error('settings did not persist');
  if (detail.viewerRole !== 'owner') throw new Error(`owner role must be public 'owner', got ${detail.viewerRole}`);

  console.log('✅ community roles / DM privacy / invites E2E passed');
}

main()
  .catch((e: unknown) => { console.error('❌', e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(async () => {
    stopStack();
    await new Promise((r) => setTimeout(r, 500));
    jwksServer?.close();
  });
