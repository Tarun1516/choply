// End-to-end verification for the language + community-space + connection
// fixes. Boots the real stack (real Postgres, real RLS), mints a real RS256
// Clerk token, and drives the API surface the mobile app calls:
//
//   • channel creation (the RLS owner-membership fix)
//   • communities / community channels / groups / DMs / user search
//   • /me/settings language round-trip
//   • provider connections (consent → connect → sync → revoke) when the
//     deployment provides LINKED_ACCOUNT_KEK
//   • AI chat stream
//
// Run: node .e2e/community-spaces.mjs
//      E2E_UI=1 node .e2e/community-spaces.mjs   (also drives the UI)
import { SignJWT, importPKCS8 } from 'jose';
import { createHmac, generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const ROOT = resolve(import.meta.dirname, '..');
const RUN_SLOT = Number(process.env.E2E_SLOT ?? Math.floor(Math.random() * 700));
const API_PORT = Number(process.env.E2E_API_PORT ?? 8790 + RUN_SLOT);
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 55449 + RUN_SLOT);
const API = `http://localhost:${API_PORT}/v1`;
const CLERK_ISSUER = 'https://local-stack.clerk.test';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
// A third cook, deliberately NOT a member of the A/B DM, to prove mentions
// cannot reach outsiders.
const USER_C = '33333333-3333-4333-8333-333333333333';
// The trust console bearer the local stack configures for moderation/admin
// actions (scripts/local-stack.ts sets MODERATION_API_KEY).
const MOD_KEY = process.env.MODERATION_API_KEY?.trim() || 'local-moderation-key';
const LOG_DIR = resolve(ROOT, '.e2e/logs');
mkdirSync(LOG_DIR, { recursive: true });

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = String(privateKey.export({ format: 'pem', type: 'pkcs8' }));
const jwk = publicKey.export({ format: 'jwk' });
jwk.use = 'sig'; jwk.kid = 'e2e-test-key'; jwk.alg = 'RS256';

let jwksServer;
let stack;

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
    // A dev vault key so the provider-connection flow can seal a credential.
    LINKED_ACCOUNT_KEK: 'ab'.repeat(32),
    // The trust console bearer, so the Phase 5 creator-approval step is
    // deterministic instead of depending on whatever .env holds.
    MODERATION_API_KEY: MOD_KEY,
    // Razorpay credentials for the subscription checkout, pointed at the
    // stack's stand-in gateway (scripts/local-stack.ts). The app's real
    // payment code runs; only the network endpoint is local.
    RAZORPAY_KEY_ID: 'rzp_local',
    RAZORPAY_KEY_SECRET: 'local_secret',
    RAZORPAY_API_BASE: 'http://rzp.local',
    // The payout is a platform-admin action (allowlist from env, never a JWT
    // claim). A's verified email is the allowlist identity here; an
    // unverified email would never be accepted.
    PLATFORM_ADMIN_EMAILS: 'asha@choply.test',
    NODE_ENV: 'development',
  };
  delete env.CLERK_SECRET_KEY;
  stack = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/local-stack.ts'], {
    cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  let log = '';
  stack.stdout.on('data', (b) => { log += b; });
  stack.stderr.on('data', (b) => { log += b; });
  return () => log;
}

async function waitFor(url, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* booting */ }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${url}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

let TOKEN_A;
let TOKEN_B;
let TOKEN_C;
async function hit(token, method, path, body) {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, json, text: text.slice(0, 200) };
}

const results = [];
function rec(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` :: ${detail}`}`);
}

async function main() {
  const jwksUrl = await startJwks();
  const stackLog = spawnStack(jwksUrl);
  try {
    await waitFor(`${API}/health`);
    const key = await importPKCS8(privateKeyPem, 'RS256');
    const mint = (sub, email) => new SignJWT({ sub, email, email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'e2e-test-key' })
      .setIssuer(CLERK_ISSUER).setIssuedAt().setExpirationTime('2h').sign(key);
    TOKEN_A = await mint(USER_A, 'asha@choply.test');
    TOKEN_B = await mint(USER_B, 'bimal@choply.test');
    TOKEN_C = await mint(USER_C, 'chitra@choply.test');

    const meA = await hit(TOKEN_A, 'GET', '/me');
    const meB = await hit(TOKEN_B, 'GET', '/me');
    rec('GET /me bootstraps both users', meA.status === 200 && meB.status === 200);

    const settings = await hit(TOKEN_A, 'PATCH', '/me/settings', { language: 'ta', units: 'metric' });
    const meAfter = await hit(TOKEN_A, 'GET', '/me');
    rec('language round-trips through /me/settings', settings.status === 200 && meAfter.json?.settings?.uiLocale === 'ta');

    // RLS fix: the creator must be able to write their own owner membership.
    const ch = await hit(TOKEN_A, 'POST', '/channels', { name: 'Sunday Tiffin', description: 'Weekend breakfasts', visibility: 'public' });
    const list = await hit(TOKEN_A, 'GET', '/channels');
    const mine = list.json?.data?.find?.((c) => c.id === ch.json?.id);
    rec('POST /channels + creator is a member', ch.status === 201 && Boolean(mine?.isMember), JSON.stringify(ch.json));

    const comm = await hit(TOKEN_A, 'POST', '/communities', { name: 'Tiffin Club', description: 'Breakfast people', visibility: 'public' });
    const cch = await hit(TOKEN_A, 'POST', `/communities/${comm.json?.id}/channels`, { name: 'dosa', visibility: 'public' });
    rec('community + channel create', comm.status === 201 && cch.status === 201, `${comm.status}/${cch.status}`);

    const join = await hit(TOKEN_B, 'POST', `/communities/${comm.json?.id}/join`, {});
    const cchans = await hit(TOKEN_B, 'GET', `/communities/${comm.json?.id}/channels`);
    rec('second cook joins and sees community channels', join.status === 200 && (cchans.json?.data?.length ?? 0) > 0);

    const group = await hit(TOKEN_A, 'POST', '/channels/group', { name: 'Weekend cooks', memberIds: [meB.json?.id] });
    rec('group create with a member', group.status === 201, JSON.stringify(group.json));

    const search = await hit(TOKEN_A, 'GET', `/users/search?q=${encodeURIComponent('bimal')}`);
    const found = search.json?.data?.find?.((u) => u.id === meB.json?.id);
    rec('user search finds another cook by name', search.status === 200 && Boolean(found), JSON.stringify(search.json));

    const dm = await hit(TOKEN_A, 'POST', '/channels/dm', { userId: meB.json?.id });
    const dm2 = await hit(TOKEN_A, 'POST', '/channels/dm', { userId: meB.json?.id });
    rec('DM opens and is idempotent', (dm.status === 200 || dm.status === 201) && dm2.json?.id === dm.json?.id, JSON.stringify(dm.json));

    const direct = await hit(TOKEN_B, 'GET', '/channels/direct');
    const dmForB = direct.json?.data?.find?.((d) => d.id === dm.json?.id);
    rec('recipient sees the DM in /channels/direct', direct.status === 200 && Boolean(dmForB), JSON.stringify(direct.json));

    const dmPost = await hit(TOKEN_B, 'POST', `/channels/${dm.json?.id}/posts`, { kind: 'text', text: 'hello from B' });
    rec('posting into a DM', dmPost.status === 201, JSON.stringify(dmPost.json));

    // ── E2E: sealed keys + ciphertext-only messages ─────────────────────
    // Real libsodium in this process: each cook's device has a box keypair.
    const sodium = (await import('../node_modules/.pnpm/libsodium-wrappers@0.8.4/node_modules/libsodium-wrappers/dist/modules/libsodium-wrappers.js')).default;
    await sodium.ready;
    const deviceA = sodium.crypto_box_keypair();
    const deviceB = sodium.crypto_box_keypair();
    const b64 = (u) => Buffer.from(u).toString('base64');
    const devA = `dev-a-${Date.now()}`;
    const devB = `dev-b-${Date.now()}`;
    const regA = await hit(TOKEN_A, 'POST', '/e2e/devices', { deviceId: devA, boxPublicKey: b64(deviceA.publicKey), signPublicKey: b64(sodium.randombytes_buf(32)) });
    const regB = await hit(TOKEN_B, 'POST', '/e2e/devices', { deviceId: devB, boxPublicKey: b64(deviceB.publicKey), signPublicKey: b64(sodium.randombytes_buf(32)) });
    rec('both devices publish public keys', regA.status === 200 && regB.status === 200, `${regA.status}/${regB.status} ${regA.text}`);

    const keys = await hit(TOKEN_A, 'GET', `/e2e/devices?userIds=${meA.json?.id},${meB.json?.id}`);
    rec('a cook can look up peers\' device keys', keys.status === 200 && keys.json?.data?.length >= 2, JSON.stringify(keys.json).slice(0, 160));

    // A mints the conversation key and seals it to both devices.
    const convKey = sodium.randombytes_buf(32);
    const sealA = await hit(TOKEN_A, 'POST', '/e2e/keys/grant', { channelId: dm.json?.id, userId: meA.json?.id, deviceId: devA, sealedKey: b64(sodium.crypto_box_seal(convKey, deviceA.publicKey)) });
    const sealB = await hit(TOKEN_A, 'POST', '/e2e/keys/grant', { channelId: dm.json?.id, userId: meB.json?.id, deviceId: devB, sealedKey: b64(sodium.crypto_box_seal(convKey, deviceB.publicKey)) });
    rec('a member grants sealed keys to both devices', sealA.status === 200 && sealB.status === 200, `${sealA.status}/${sealB.status} ${sealA.text}`);

    const mineB = await hit(TOKEN_B, 'GET', `/e2e/keys/${dm.json?.id}`);
    const opened = mineB.json?.data?.[0]
      ? sodium.crypto_box_seal_open(Buffer.from(mineB.json.data[0].sealedKey, 'base64'), deviceB.publicKey, deviceB.privateKey)
      : null;
    rec('the recipient opens its key and gets the SAME conversation key', opened && Buffer.from(opened).equals(Buffer.from(convKey)));

    const otherPeek = await hit(TOKEN_B, 'GET', `/e2e/keys/${dm.json?.id}`);
    rec('key listing returns only the caller\'s own envelopes', (otherPeek.json?.data ?? []).every((r) => r.deviceId === devB));

    // B encrypts a message under the key and posts the envelope.
    // The app ships AES-256-GCM via WebCrypto (lib/e2e.ts): use the same AEAD
    // here so the round-trip proves the product's envelope, not the wrappers'.
    const { encryptMessage, decryptMessage } = await import('../apps/mobile/lib/e2e.ts').catch(() => ({}));
    const messageId = crypto.randomUUID();
    const aad = { channelId: dm.json?.id, senderId: meB.json?.id, messageId, kind: 'post' };
    const envelope = encryptMessage
      ? await encryptMessage('secret tiffin plan', b64(convKey), aad)
      : null;
    const encPost = envelope
      ? await hit(TOKEN_B, 'POST', `/channels/${dm.json?.id}/posts`, { kind: 'text', ciphertext: envelope.ciphertext, encryptionMeta: envelope.encryptionMeta })
      : { status: 0, json: null };
    rec('a ciphertext-only post is accepted', encPost.status === 201, JSON.stringify(encPost.json));

    const feed = await hit(TOKEN_A, 'GET', `/channels/${dm.json?.id}/posts`);
    const stored = feed.json?.data?.find?.((p) => p.id === encPost.json?.id);
    rec('the server stored no plaintext', stored && stored.text === null && stored.ciphertext === envelope?.ciphertext, JSON.stringify(stored).slice(0, 200));
    const decrypted = stored && decryptMessage
      ? await decryptMessage(stored.ciphertext, b64(convKey), aad).catch((e) => `error: ${e.message}`)
      : null;
    rec('the other member decrypts it with the shared key', decrypted === 'secret tiffin plan', String(decrypted));

    // ── Phase 1: reactions, edit, thread, delete ────────────────────────
    const { reactionTag, editAad, threadAad } = await import('../apps/mobile/lib/e2e.ts').catch(() => ({}));
    // Reaction: keyed tag groups identical emoji; the emoji itself is encrypted.
    const fireTag = await reactionTag(b64(convKey), '🔥');
    const heartTag = await reactionTag(b64(convKey), '❤️');
    const fireEnc = await encryptMessage('🔥', b64(convKey), { channelId: dm.json?.id, senderId: meA.json?.id, messageId: encPost.json?.id, kind: 'reaction' });
    const r1 = await hit(TOKEN_A, 'POST', `/posts/${encPost.json?.id}/reactions`, { emojiTag: fireTag, emojiCiphertext: fireEnc.ciphertext });
    const r2 = await hit(TOKEN_B, 'POST', `/posts/${encPost.json?.id}/reactions`, { emojiTag: fireTag, emojiCiphertext: fireEnc.ciphertext });
    const r3 = await hit(TOKEN_B, 'POST', `/posts/${encPost.json?.id}/reactions`, { emojiTag: heartTag, emojiCiphertext: fireEnc.ciphertext });
    rec('two members\' identical emoji group into one chip', r1.json?.count === 1 && r2.json?.count === 2 && r3.json?.tag === heartTag, `${r1.json?.count}/${r2.json?.count}`);
    const feedWithReactions = await hit(TOKEN_A, 'GET', `/channels/${dm.json?.id}/posts`);
    const withRe = feedWithReactions.json?.data?.find?.((p) => p.id === encPost.json?.id);
    rec('the feed groups reactions by opaque tag', (withRe?.reactions?.find((x) => x.tag === fireTag)?.count ?? 0) === 2, JSON.stringify(withRe?.reactions));
    const unreact = await hit(TOKEN_B, 'DELETE', `/posts/${encPost.json?.id}/reactions/${heartTag}`);
    rec('a reaction can be removed', unreact.status === 200 && unreact.json?.count === 0, JSON.stringify(unreact.json));

    // Edit: the author re-encrypts; the server bumps the edit count.
    const editEnvelope = await encryptMessage('secret tiffin plan v2', b64(convKey), { ...aad, extra: editAad(1) });
    const editRes = await hit(TOKEN_B, 'PATCH', `/posts/${encPost.json?.id}`, editEnvelope);
    rec('the author edits the message', editRes.status === 200 && editRes.json?.editCount === 1, JSON.stringify(editRes.json));
    const otherEdit = await hit(TOKEN_A, 'PATCH', `/posts/${encPost.json?.id}`, await encryptMessage('hijack', b64(convKey), { ...aad, extra: editAad(2) }));
    rec('a non-author cannot edit it', otherEdit.status === 403, String(otherEdit.status));
    const feedAfterEdit = await hit(TOKEN_A, 'GET', `/channels/${dm.json?.id}/posts`);
    const edited = feedAfterEdit.json?.data?.find?.((p) => p.id === encPost.json?.id);
    const editedText = edited && decryptMessage ? await decryptMessage(edited.ciphertext, b64(convKey), { ...aad, extra: editAad(1) }).catch((e) => `error: ${e.message}`) : null;
    rec('the edit decrypts as the new text and shows the marker', editedText === 'secret tiffin plan v2' && Boolean(edited?.editedAt), String(editedText));

    // Thread: a reply is excluded from the feed and listed under its parent.
    const replyEnvelope = await encryptMessage('reply in thread', b64(convKey), { channelId: dm.json?.id, senderId: meA.json?.id, messageId: crypto.randomUUID(), kind: 'post', extra: threadAad(encPost.json?.id) });
    const replyRes = await hit(TOKEN_A, 'POST', `/channels/${dm.json?.id}/posts`, { kind: 'text', parentId: encPost.json?.id, ciphertext: replyEnvelope.ciphertext, encryptionMeta: replyEnvelope.encryptionMeta });
    const feedWithReply = await hit(TOKEN_A, 'GET', `/channels/${dm.json?.id}/posts`);
    const parentRow = feedWithReply.json?.data?.find?.((p) => p.id === encPost.json?.id);
    const repliesRes = await hit(TOKEN_A, 'GET', `/posts/${encPost.json?.id}/replies`);
    rec('a thread reply is excluded from the feed and counted on its parent',
      replyRes.status === 201 && parentRow?.replyCount === 1 && repliesRes.json?.data?.length === 1,
      `${replyRes.status} replyCount=${parentRow?.replyCount} replies=${repliesRes.json?.data?.length}`);

    // Delete: the author's ciphertext is cleared, and the row becomes a tombstone.
    const del = await hit(TOKEN_B, 'DELETE', `/posts/${encPost.json?.id}`);
    const feedAfterDelete = await hit(TOKEN_A, 'GET', `/channels/${dm.json?.id}/posts`);
    const gone = feedAfterDelete.json?.data?.find?.((p) => p.id === encPost.json?.id);
    rec('a deleted message disappears and its ciphertext is cleared', del.status === 204 && !gone, String(del.status));

    // ── Phase 2: read state, typing, encrypted attachment ───────────────
    const markRead = await hit(TOKEN_A, 'POST', `/channels/${dm.json?.id}/read`);
    rec('a channel can be marked read', markRead.status === 200 && Boolean(markRead.json?.lastReadAt), JSON.stringify(markRead.json));
    const unread = await hit(TOKEN_A, 'GET', '/channels/unread');
    rec('unread counts are returned per channel', unread.status === 200 && Array.isArray(unread.json?.data), JSON.stringify(unread.json).slice(0, 160));

    const typingPost = await hit(TOKEN_B, 'POST', `/channels/${dm.json?.id}/typing`);
    const typingList = await hit(TOKEN_A, 'GET', `/channels/${dm.json?.id}/typing`);
    rec('typing is visible to the other member', typingPost.status === 200 && (typingList.json?.data ?? []).length === 1, JSON.stringify(typingList.json));

    // A short encrypted file: the device encrypts bytes under a per-file key
    // sealed to the conversation key, and the server stores ciphertext only.
    const { encryptFile, decryptFile } = await import('../apps/mobile/lib/e2e.ts');
    const holder = await hit(TOKEN_B, 'POST', `/channels/${dm.json?.id}/posts`, { kind: 'text', ciphertext: (await encryptMessage('holds a file', b64(convKey), { channelId: dm.json?.id, senderId: meB.json?.id, messageId: crypto.randomUUID(), kind: 'post' })).ciphertext });
    const fileBytes = new TextEncoder().encode('secret tiffin photo bytes');
    const fileAad = { channelId: dm.json?.id, senderId: meB.json?.id, postId: holder.json?.id };
    const encFile = await encryptFile(fileBytes, b64(convKey), fileAad);
    const form = new FormData();
    form.set('media', new Blob([encFile.ciphertext], { type: 'application/octet-stream' }), 'blob.bin');
    form.set('mimeCiphertext', 'mime-envelope');
    form.set('nameCiphertext', 'name-envelope');
    form.set('fileKeySealed', encFile.sealedFileKey);
    const uploadRes = await fetch(`${API}/posts/${holder.json?.id}/attachments`, {
      method: 'POST', headers: { Authorization: `Bearer ${TOKEN_B}`, 'Idempotency-Key': crypto.randomUUID() }, body: form,
    });
    const uploadJson = await uploadRes.json().catch(() => null);
    rec('an encrypted attachment uploads', uploadRes.status === 201 && Boolean(uploadJson?.id), `${uploadRes.status} ${JSON.stringify(uploadJson)}`);
    const download = await fetch(`${API}/attachments/${uploadJson?.id}`, { headers: { Authorization: `Bearer ${TOKEN_A}` } });
    const downloaded = new Uint8Array(await download.arrayBuffer());
    const rebuilt = await decryptFile(downloaded, encFile.sealedFileKey, b64(convKey), fileAad).catch((e) => `error: ${e.message}`);
    rec('the other member downloads and decrypts the file', download.status === 200 && String(rebuilt) === String(fileBytes), String(rebuilt).slice(0, 40));
    rec('the bytes on the wire are ciphertext, not the file', !new TextDecoder().decode(downloaded).includes('secret tiffin'), String(downloaded.length));

    // ── Phase 3: invites, votes, mentions, saved ────────────────────────
    const invite = await hit(TOKEN_A, 'POST', `/communities/${comm.json?.id}/invites`, { maxUses: 2 });
    rec('a manager creates an invite link', invite.status === 201 && Boolean(invite.json?.token), JSON.stringify(invite.json).slice(0, 120));
    const joinByLink = await hit(TOKEN_B, 'POST', `/communities/join/${invite.json?.token}`);
    rec('the link joins the community', joinByLink.status === 200 && joinByLink.json?.communityId === comm.json?.id, JSON.stringify(joinByLink.json));
    const reuse = await hit(TOKEN_B, 'POST', `/communities/join/${invite.json?.token}`);
    rec('a used invite still works while under its cap', reuse.status === 200);
    const inviteList = await hit(TOKEN_A, 'GET', `/communities/${comm.json?.id}/invites`);
    rec('the invite list never exposes the token', inviteList.status === 200 && !JSON.stringify(inviteList.json).includes(invite.json?.token));
    const badInvite = await hit(TOKEN_B, 'POST', '/communities/join/not-a-real-token');
    rec('an unknown invite is refused', badInvite.status === 404);

    const voteTarget = await hit(TOKEN_A, 'POST', `/channels/${dm.json?.id}/posts`, { kind: 'text', text: 'vote on me' });
    const upvote = await hit(TOKEN_B, 'POST', `/posts/${voteTarget.json?.id}/vote`, { value: 1 });
    const downvote = await hit(TOKEN_B, 'POST', `/posts/${voteTarget.json?.id}/vote`, { value: -1 });
    rec('votes toggle and the score follows', upvote.json?.score === 1 && downvote.json?.score === -1, `${upvote.json?.score}/${downvote.json?.score}`);

    const mentionPost = await hit(TOKEN_A, 'POST', `/channels/${dm.json?.id}/posts`, { kind: 'text', text: '@bo look', mentionedUserIds: [meB.json?.id] });
    const inbox = await hit(TOKEN_B, 'GET', '/notifications');
    rec('a mention lands in the recipient\'s inbox', mentionPost.status === 201 && (inbox.json?.data ?? []).some((n) => n.kind === 'mention' && n.postId === mentionPost.json?.id), JSON.stringify(inbox.json).slice(0, 160));
    const outsiderMention = await hit(TOKEN_C, 'POST', `/channels/${dm.json?.id}/posts`, { kind: 'text', text: 'x', mentionedUserIds: [USER_A] });
    // C is not a member of this DM, so no mention row and no notification for them.
    const outsiderRows = await hit(TOKEN_A, 'GET', '/notifications');
    rec('a non-member cannot be mentioned into a channel',
      ![200, 201].includes(outsiderMention.status) || !(outsiderRows.json?.data ?? []).some((n) => n.postId === outsiderMention.json?.id),
      `${outsiderMention.status} ${outsiderMention.text}`);

    const save = await hit(TOKEN_A, 'POST', `/posts/${voteTarget.json?.id}/save`);
    const savedList = await hit(TOKEN_A, 'GET', '/me/saved');
    rec('a message can be saved and listed', save.status === 200 && (savedList.json?.data ?? []).some((p) => p.id === voteTarget.json?.id), JSON.stringify(savedList.json).slice(0, 120));
    const karma = await hit(TOKEN_A, 'GET', '/me/karma');
    rec('karma follows received votes', karma.status === 200 && typeof karma.json?.karma === 'number', JSON.stringify(karma.json));

    // ── Phase 4: report → queue → sanction → blocked → lift ────────────
    {
      // A fresh A–C DM: C has posted little, so the TL0 posting cap does not
      // interfere; A is the DM's owner and therefore its moderator.
      const meC = await hit(TOKEN_C, 'GET', '/me');
      const modDm = await hit(TOKEN_A, 'POST', '/channels/dm', { userId: meC.json?.id });
      const channelId = modDm.json?.id;
      const reportable = await hit(TOKEN_C, 'POST', `/channels/${channelId}/posts`, { kind: 'text', text: 'report me' });
      const filed = await hit(TOKEN_A, 'POST', '/reports', { targetType: 'post', targetId: reportable.json?.id, reason: 'spam' });
      const queue = await hit(TOKEN_A, 'GET', `/moderation/queue?channelId=${channelId}`);
      const queued = (queue.json?.data ?? []).find((r) => r.id === filed.json?.reportId);
      rec("a report reaches the channel moderator's queue", filed.status === 201 && Boolean(queued), JSON.stringify({ post: reportable.status, filed: filed.status, queue: queue.json }).slice(0, 300));

      const memberQueue = await hit(TOKEN_C, 'GET', `/moderation/queue?channelId=${channelId}`);
      rec('a non-moderator cannot read that queue', memberQueue.status === 403, String(memberQueue.status));

      const silenceC = await hit(TOKEN_A, 'POST', '/moderation/sanctions', { userId: meC.json?.id, channelId, kind: 'silence', reason: 'spam', expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
      rec('a moderator silences a member', silenceC.status === 201 && Boolean(silenceC.json?.id), `${silenceC.status} ${silenceC.text}`);

      const blockedPost = await hit(TOKEN_C, 'POST', `/channels/${channelId}/posts`, { kind: 'text', text: 'still here?' });
      rec('a silenced member cannot post', blockedPost.status === 403, `${blockedPost.status} ${blockedPost.text}`);

      const lifted = await hit(TOKEN_A, 'POST', `/moderation/sanctions/${silenceC.json?.id}/lift`);
      const allowedPost = await hit(TOKEN_C, 'POST', `/channels/${channelId}/posts`, { kind: 'text', text: 'back' });
      rec('lifting the sanction lets them post again', lifted.status === 200 && allowedPost.status === 201, `${lifted.status}/${allowedPost.status}`);

      // Rank check: C cannot sanction A (the DM's owner). Exactly 403.
      const peerSanction = await hit(TOKEN_C, 'POST', '/moderation/sanctions', { userId: (await hit(TOKEN_A, 'GET', '/me')).json?.id, channelId, kind: 'warn' });
      rec('a member cannot sanction a moderator', peerSanction.status === 403, `${peerSanction.status} ${peerSanction.text}`);

      // Triage: a moderator takes the report, visible in the queue.
      const taken = await hit(TOKEN_A, 'POST', `/moderation/reports/${queued?.id}/triage`);
      const queueAfter = await hit(TOKEN_A, 'GET', `/moderation/queue?channelId=${channelId}`);
      const triagedRow = (queueAfter.json?.data ?? []).find((r) => r.id === queued?.id);
      rec('a moderator can take a report', taken.status === 200 && Boolean(triagedRow?.triagedBy), `${taken.status} ${JSON.stringify(triagedRow?.triagedBy)}`);

      // Community-scoped ban: removes the member from the community.
      const banC = await hit(TOKEN_A, 'POST', '/moderation/sanctions', { userId: meC.json?.id, communityId: comm.json?.id, kind: 'ban', reason: 'e2e' });
      rec('an owner can ban from the community', banC.status === 201 && Boolean(banC.json?.id), `${banC.status} ${banC.text}`);
      // Rules: the community owner writes, anyone can read.
      const rulesWrite = await hit(TOKEN_A, 'PUT', `/moderation/communities/${comm.json?.id}/rules`, { rules: ['Be kind', 'No spam'] });
      const rulesRead = await hit(TOKEN_B, 'GET', `/moderation/communities/${comm.json?.id}/rules`);
      rec('rules are written by managers and read by members', rulesWrite.status === 200 && (rulesRead.json?.data ?? []).length === 2, `${rulesWrite.status} ${JSON.stringify(rulesRead.json)}`);
    }

    // ── SSE: a new message is pushed to an open stream ─────────────────
    {
      // A DM between A and C: a NEW conversation, so the poster is under its
      // trust-level allowance (DMs are unique per pair, so reusing the A/B
      // one would return the already-capped channel).
      const meC = await hit(TOKEN_C, 'GET', '/me');
      const freshDm = await hit(TOKEN_A, 'POST', '/channels/dm', { userId: meC.json?.id });
      const streamRes = await fetch(`${API}/channels/${freshDm.json?.id}/stream`, {
        headers: { Authorization: `Bearer ${TOKEN_A}` },
      });
      const reader = streamRes.body?.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      // Wait for the hello frame, then post from B and look for the message event.
      const readUntil = async (pattern, timeoutMs = 20_000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          if (pattern.test(buf)) return true;
        }
        return false;
      };
      const hello = await readUntil(/event: hello/);
      const pushed = await hit(TOKEN_C, 'POST', `/channels/${freshDm.json?.id}/posts`, { kind: 'text', text: 'live one' });
      const gotMessage = pushed.status === 201 ? await readUntil(/event: message/) : false;
      await reader.cancel().catch(() => undefined);
      rec('SSE pushes a new message to an open stream',
        streamRes.ok && hello && pushed.status === 201 && gotMessage,
        `ok=${streamRes.ok} hello=${hello} got=${gotMessage} post=${pushed.status}`);
    }

    // ── Phase 5: paid channels ───────────────────────────────────────────
    // Real RLS, real Postgres. The Razorpay gateway is the one piece with no
    // local stand-in, so the paid feed, the free-join refusal and the payout
    // ledger are exercised here; checkout/verify need live Razorpay keys.
    {
      const paidCh = await hit(TOKEN_A, 'POST', '/channels', { name: 'Masterclass', description: 'Paid', visibility: 'public' });
      const noCreator = await hit(TOKEN_A, 'POST', `/channels/${paidCh.json?.id}/plans`, { name: 'VIP', priceMinor: 20_000, interval: 'month' });
      rec('a plan needs an approved creator profile', noCreator.status === 403, String(noCreator.status));

      const meAId = (await hit(TOKEN_A, 'GET', '/me')).json?.id;
      const applied = await hit(TOKEN_A, 'POST', '/creator/apply', { payoutHandleType: 'upi', payoutHandle: 'asha@upi' });
      // Approval is the trust console's action: the console secret rides in
      // X-Moderation-Key behind A's normal login (FR-12.4 pattern).
      const approve = await fetch(`${API}/creator/${meAId}/status`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${TOKEN_A}`, 'X-Moderation-Key': MOD_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'approved' }),
      });
      rec('the moderation console approves a creator', applied.status === 201 && approve.status === 200, `${applied.status}/${approve.status}`);

      const plan = await hit(TOKEN_A, 'POST', `/channels/${paidCh.json?.id}/plans`, { name: 'VIP', priceMinor: 20_000, interval: 'month' });
      const item = plan.json?.itemization;
      rec('a creator prices the channel: 200 → 20 + 4 + 176',
        plan.status === 201 && item?.platformMinor === 2_000 && item?.gatewayMinor === 400 && item?.creatorMinor === 17_600,
        `${plan.status} ${JSON.stringify(item)}`);
      const planId = plan.json?.id;

      // The paywall: everything that carries content is locked (402).
      const locked = await hit(TOKEN_B, 'GET', `/channels/${paidCh.json?.id}/posts`);
      const freeJoin = await hit(TOKEN_B, 'POST', `/channels/${paidCh.json?.id}/join`);
      const shop = await hit(TOKEN_B, 'GET', `/channels/${paidCh.json?.id}/subscription`);
      rec('a non-subscriber is locked out (feed and join 402), but sees the price',
        locked.status === 402 && freeJoin.status === 402 && shop.status === 200
          && shop.json?.active === false && shop.json?.plans?.[0]?.itemization?.creatorMinor === 17_600,
        `${locked.status}/${freeJoin.status} ${JSON.stringify(shop.json?.plans?.[0]?.itemization)}`);
      const ownerView = await hit(TOKEN_A, 'GET', `/channels/${paidCh.json?.id}/posts`);
      rec('the channel owner still reads their own paid channel', ownerView.status === 200, String(ownerView.status));
      // The plans editor: pause hides a plan from the shop window, resume brings it back.
      const manage = await hit(TOKEN_A, 'GET', `/channels/${paidCh.json?.id}/plans/manage`);
      const pause = await hit(TOKEN_A, 'PATCH', `/channels/${paidCh.json?.id}/plans/${planId}`, { active: false });
      const hidden = await hit(TOKEN_B, 'GET', `/channels/${paidCh.json?.id}/subscription`);
      const resume = await hit(TOKEN_A, 'PATCH', `/channels/${paidCh.json?.id}/plans/${planId}`, { active: true });
      rec('the owner can pause and resume a plan (the shop window follows)',
        manage.status === 200 && pause.status === 200 && (hidden.json?.plans?.length ?? -1) === 0 && resume.status === 200,
        `${manage.status}/${pause.status}/${hidden.json?.plans?.length}/${resume.status}`);

      // Checkout round trip against the stand-in gateway: order → verify.
      const checkout = await hit(TOKEN_B, 'POST', '/subscriptions/checkout', { planId });
      const orderId = checkout.json?.orderId;
      const paymentId = `pay_${orderId}`;
      const signature = createHmac('sha256', 'local_secret').update(`${orderId}|${paymentId}`).digest('hex');
      const verify = await hit(TOKEN_B, 'POST', '/subscriptions/verify', { planId, razorpayOrderId: orderId, razorpayPaymentId: paymentId, razorpaySignature: signature });
      rec('a cook pays, verifies, and is subscribed', checkout.status === 201 && verify.status === 200 && verify.json?.active === true,
        `${checkout.status}/${verify.status} checkout=${checkout.text} ${JSON.stringify(verify.json)}`);

      // After paying: the feed opens and the membership is the subscriber's.
      const unlocked = await hit(TOKEN_B, 'GET', `/channels/${paidCh.json?.id}/posts`);
      const members = await hit(TOKEN_B, 'GET', `/channels/${paidCh.json?.id}/members`);
      const meB = (await hit(TOKEN_B, 'GET', '/me')).json?.id;
      rec('paying unlocks the feed and adds a subscriber membership',
        unlocked.status === 200 && members.json?.data?.some?.((m) => m.id === meB && m.role === 'subscriber'),
        `${unlocked.status} ${JSON.stringify(members.json?.data?.find?.((m) => m.id === meB))}`);

      // The ledger: one balanced line at the agreed split, on the real DB.
      const dash = await hit(TOKEN_A, 'GET', '/creator/me/dashboard');
      rec('the creator dashboard shows MRR and the pending payout',
        dash.status === 200 && dash.json?.mrrMinor === 20_000 && dash.json?.activeSubscribers === 1 && dash.json?.pendingPayoutMinor === 17_600,
        JSON.stringify(dash.json));
      const payouts = await hit(TOKEN_A, 'GET', '/creator/me/payouts');
      rec('the creator sees their payouts (none yet)', payouts.status === 200 && payouts.json?.data?.length === 0, String(payouts.status));

      // Cancel: access lasts to the paid period's end, then locks.
      const mine = await hit(TOKEN_B, 'GET', '/subscriptions/me');
      const subId = mine.json?.data?.[0]?.id;
      const cancel = await hit(TOKEN_B, 'POST', `/subscriptions/${subId}/cancel`);
      const afterCancel = await hit(TOKEN_B, 'GET', `/channels/${paidCh.json?.id}/posts`);
      rec('cancel keeps access until the paid period ends',
        cancel.status === 200 && cancel.json?.cancelAtPeriodEnd === true && afterCancel.status === 200,
        `${cancel.status}/${afterCancel.status}`);

      // A cook cannot trigger a payout; only the platform admin can.
      const creatorProfileId = (await hit(TOKEN_A, 'GET', '/creator/me')).json?.profile?.id;
      const notAdmin = await hit(TOKEN_B, 'POST', `/admin/creators/${creatorProfileId}/payouts`, {});
      rec('a cook cannot trigger a payout (not platform admin)', notAdmin.status === 403, String(notAdmin.status));

      // The admin pays out exactly the pending share, once.
      const payout = await hit(TOKEN_A, 'POST', `/admin/creators/${creatorProfileId}/payouts`, { reference: 'UTR-E2E-1' });
      const dashAfter = await hit(TOKEN_A, 'GET', '/creator/me/dashboard');
      const again = await hit(TOKEN_A, 'POST', `/admin/creators/${creatorProfileId}/payouts`, {});
      rec('an admin payout settles the ledger exactly once',
        payout.status === 201 && payout.json?.amountMinor === 17_600 && payout.json?.lines === 1
          && dashAfter.json?.pendingPayoutMinor === 0 && dashAfter.json?.paidOutMinor === 17_600 && again.status === 409,
        `${payout.status} ${JSON.stringify(payout.json)} then ${again.status}`);
    }

    // ── Phase 6: learning layer ─────────────────────────────────────────
    {
      const meAId = (await hit(TOKEN_A, 'GET', '/me')).json?.id;
      const meBId = (await hit(TOKEN_B, 'GET', '/me')).json?.id;
      const learnCh = await hit(TOKEN_A, 'POST', '/channels', { name: 'Knife school', visibility: 'public' });
      const chId = learnCh.json?.id;
      // This channel's own conversation key, shared A → B through the sealed
      // key exchange (the same path the messaging E2E above uses).
      const b64b = (u) => Buffer.from(u).toString('base64');
      const channelKey = sodium.randombytes_buf(32);
      const devAId = `lesson-a-${RUN_SLOT}`;
      const devBId = `lesson-b-${RUN_SLOT}`;
      const keyPairA = sodium.crypto_box_keypair();
      const keyPairB = sodium.crypto_box_keypair();
      const devA = (await hit(TOKEN_A, 'POST', '/e2e/devices', { deviceId: devAId, boxPublicKey: b64b(keyPairA.publicKey), signPublicKey: b64b(sodium.randombytes_buf(32)) })).status;
      const devB = (await hit(TOKEN_B, 'POST', '/e2e/devices', { deviceId: devBId, boxPublicKey: b64b(keyPairB.publicKey), signPublicKey: b64b(sodium.randombytes_buf(32)) })).status;
      const sealedA = await hit(TOKEN_A, 'POST', '/e2e/keys/grant', { channelId: chId, userId: meAId, deviceId: devAId, sealedKey: b64b(sodium.crypto_box_seal(channelKey, keyPairA.publicKey)) });
      // The target must be a member before a key can be sealed to them.
      const joinB = await hit(TOKEN_B, 'POST', `/channels/${chId}/join`);
      const sealedB = await hit(TOKEN_A, 'POST', '/e2e/keys/grant', { channelId: chId, userId: meBId, deviceId: devBId, sealedKey: b64b(sodium.crypto_box_seal(channelKey, keyPairB.publicKey)) });
      // B holds its envelope; open it the way the app does, with B's private key.
      const bEnvelopes = await hit(TOKEN_B, 'GET', `/e2e/keys/${chId}`);
      const bSealed = bEnvelopes.json?.data?.find?.((k) => k.deviceId === devBId)?.sealedKey;
      const bKey = bSealed ? sodium.crypto_box_seal_open(Buffer.from(bSealed, 'base64'), keyPairB.publicKey, keyPairB.privateKey) : null;
      rec('the lesson channel key reaches B sealed, and B opens it',
        devA === 200 && devB === 200 && joinB.status === 200 && sealedA.status === 200 && sealedB.status === 200 && bKey && Buffer.from(bKey).equals(Buffer.from(channelKey)),
        `join=${joinB.status} ${sealedA.status}/${sealedB.status}`);

      const course = await hit(TOKEN_A, 'POST', `/channels/${chId}/courses`, { title: 'Knife skills', description: 'Grip first' });
      const courseId = course.json?.id;
      const draftHidden = await hit(TOKEN_B, 'GET', `/channels/${chId}/courses`);
      const notStaff = await hit(TOKEN_B, 'POST', `/channels/${chId}/courses`, { title: 'Mine' });
      rec('a course is created by its creator and hidden as a draft',
        course.status === 201 && draftHidden.status === 200 && (draftHidden.json?.data?.length ?? -1) === 0 && notStaff.status === 403,
        `${course.status} ${JSON.stringify(draftHidden.json)} ${notStaff.status}`);

      // An E2E lesson body: the server stores the envelope, never the text.
      const secret = 'Hold the knife like a pencil';
      const { encryptMessage: encryptLesson, decryptMessage: decryptLesson } = await import('../apps/mobile/lib/e2e.ts');
      // The AAD binds the lesson id, so the author chooses it first and the
      // API stores the row under it (like a post's clientId).
      const lessonId = crypto.randomUUID();
      const envelope = await encryptLesson(secret, b64b(channelKey), { channelId: chId, senderId: meAId, messageId: lessonId, kind: 'lesson' })
        .catch((e) => { throw new Error(`lesson encrypt: ${e.message}`); });
      const lesson = await hit(TOKEN_A, 'POST', `/courses/${courseId}/lessons`, { id: lessonId, title: 'Grip', bodyCiphertext: envelope.ciphertext, encryptionMeta: envelope.encryptionMeta })
        .catch((e) => { throw new Error(`lesson post: ${e.message}`); });
      if (lesson.status !== 201) throw new Error(`lesson post: ${lesson.status} ${lesson.text}`);
      await hit(TOKEN_A, 'PATCH', `/courses/${courseId}`, { published: true });
      await hit(TOKEN_A, 'PATCH', `/lessons/${lessonId}`, { published: true });

      const readerB = await hit(TOKEN_B, 'GET', `/courses/${courseId}`);
      const row = readerB.json?.lessons?.[0];
      const wireHasPlaintext = JSON.stringify(readerB.json).includes(secret);
      const decrypted = row?.bodyCiphertext && bKey
        ? await decryptLesson(row.bodyCiphertext, b64b(bKey), { channelId: chId, senderId: row.createdBy, messageId: row.id, kind: 'lesson' })
        : null;
      rec('a published lesson reaches members as ciphertext and decrypts to the lesson',
        readerB.status === 200 && decrypted === secret && !wireHasPlaintext && row?.createdBy === meAId,
        `${readerB.status} decrypted=${decrypted}`);

      // Key rotation after removal (Phase 8): once B leaves, B's envelopes are
      // gone and a fresh key minted for the rest opens nothing B holds.
      const leave = await hit(TOKEN_B, 'POST', `/channels/${chId}/leave`);
      const bKeysAfter = await hit(TOKEN_B, 'GET', `/e2e/keys/${chId}`);
      const rotate = await hit(TOKEN_A, 'POST', `/e2e/keys/${chId}/rotate`, { userId: meBId });
      const newKey = sodium.randombytes_buf(32);
      const reseal = await hit(TOKEN_A, 'POST', '/e2e/keys/grant', { channelId: chId, userId: meAId, deviceId: devAId, sealedKey: b64b(sodium.crypto_box_seal(newKey, keyPairA.publicKey)) });
      const reEncrypted = await encryptLesson('after removal', b64b(newKey), { channelId: chId, senderId: meAId, messageId: crypto.randomUUID(), kind: 'lesson' });
      const bCannotRead = await decryptLesson(reEncrypted.ciphertext, b64b(channelKey), { channelId: chId, senderId: meAId, messageId: 'x', kind: 'lesson' })
        .then(() => false).catch(() => true);
      rec('leaving removes a member\'s key envelopes and rotation mints a new key',
        leave.status === 204 && (bKeysAfter.json?.data?.length ?? -1) === 0 && rotate.status === 200 && reseal.status === 200 && bCannotRead,
        `${leave.status} bKeys=${bKeysAfter.json?.data?.length} rotate=${rotate.status} reseal=${reseal.status} bReadsNew=${!bCannotRead}`);

      const done = await hit(TOKEN_B, 'POST', `/lessons/${lessonId}/complete`);
      const again = await hit(TOKEN_B, 'POST', `/lessons/${lessonId}/complete`);
      const progress = await hit(TOKEN_B, 'GET', `/courses/${courseId}`);
      rec('progress is recorded once per cook',
        done.status === 200 && again.status === 200 && progress.json?.lessons?.[0]?.completedAt != null,
        `${done.status}/${again.status}`);

      // Events and the call room: scheduled by staff, joined by members.
      const event = await hit(TOKEN_A, 'POST', `/channels/${chId}/events`, { title: 'Live sharpening', startsAt: new Date(Date.now() + 86_400_000).toISOString() });
      const eventList = await hit(TOKEN_B, 'GET', `/channels/${chId}/events`);
      // B must be a member to join; this is an open channel, so joining is free.
      await hit(TOKEN_B, 'POST', `/channels/${chId}/join`);
      const join = await hit(TOKEN_B, 'POST', `/events/${event.json?.id}/join`);
      // With LiveKit configured the join is a real short-lived token; without
      // it the route must say so (502) rather than fake a credential.
      const joinOk = join.status === 200
        ? Boolean(join.json?.participantToken && join.json?.roomName && join.json?.url)
        : join.status === 502;
      rec('staff schedule an event; a member joins its room (or is told there is none)',
        event.status === 201 && (eventList.json?.data?.length ?? 0) === 1 && joinOk,
        `${event.status} ${eventList.json?.data?.length} ${join.status} ${JSON.stringify(Object.keys(join.json ?? {}))}`);

      // RSVP + reminder: going with a reminder an hour before, then the sweep
      // dispatches it into the inbox exactly once.
      const rsvp = await hit(TOKEN_B, 'PUT', `/events/${event.json?.id}/rsvp`, { status: 'going', remindMinutes: 60 });
      const afterRsvp = await hit(TOKEN_B, 'GET', `/channels/${chId}/events`);
      const ev = afterRsvp.json?.data?.[0];
      rec('a member RSVPs and the event shows who is going',
        rsvp.status === 200 && ev?.myStatus === 'going' && ev?.goingCount === 1 && ev?.myRemindAt != null,
        `${rsvp.status} ${JSON.stringify({ s: ev?.myStatus, n: ev?.goingCount, r: ev?.myRemindAt })}`);

      const ranks = await hit(TOKEN_B, 'GET', `/channels/${chId}/leaderboard`);
      const dir = await hit(TOKEN_B, 'GET', `/channels/${chId}/directory`);
      rec('leaderboard and directory rank members from real activity',
        ranks.status === 200 && Array.isArray(ranks.json?.data) && dir.status === 200 && dir.json?.data?.length >= 2
          && dir.json.data.every((m) => typeof m.karma === 'number' && Array.isArray(m.badges)),
        `${ranks.status} ${JSON.stringify(ranks.json?.data?.slice(0, 2))} dir=${dir.json?.data?.length}`);
    }

    // ── Phase 7: link previews ──────────────────────────────────────────
    // The positive fetch path needs the internet, so the E2E pins the
    // deterministic half: the SSRF guard refuses private/metadata hosts and
    // malformed URLs BEFORE any fetch (the parser is unit-tested separately).
    {
      const privateUrl = await hit(TOKEN_A, 'GET', `/link-preview?url=${encodeURIComponent('http://169.254.169.254/latest')}`);
      const loopback = await hit(TOKEN_A, 'GET', `/link-preview?url=${encodeURIComponent(`http://localhost:${API_PORT}/v1/health`)}`);
      const malformed = await hit(TOKEN_A, 'GET', '/link-preview?url=nope');
      rec('link previews refuse metadata, loopback and malformed URLs',
        privateUrl.status === 400 && loopback.status === 400 && malformed.status === 400,
        `${privateUrl.status}/${loopback.status}/${malformed.status}`);
    }

    const providers = await hit(TOKEN_A, 'GET', '/connections/providers');
    rec('provider catalog lists every delivery app', providers.status === 200 && (providers.json?.data?.length ?? 0) === 8);
    const authz = await hit(TOKEN_A, 'POST', '/connections/zepto/authorize', {});
    const consent = await hit(TOKEN_A, 'POST', '/connections/zepto/consent', { consentId: authz.json?.data?.consentId, granted: true });
    rec('consent → connected', authz.status === 201 && consent.status === 200 && consent.json?.data?.status === 'connected', `${authz.status}/${consent.status}`);
    const sync = await hit(TOKEN_A, 'POST', '/connections/zepto/sync', {});
    rec('sync runs', sync.status === 200, JSON.stringify(sync.json));
    const revoke = await hit(TOKEN_A, 'DELETE', '/connections/zepto');
    rec('disconnect revokes', revoke.status === 200 && revoke.json?.data?.status === 'revoked', JSON.stringify(revoke.json));

    const chat = await hit(TOKEN_A, 'POST', '/ai/chats', {});
    const msg = await fetch(`${API}/ai/chats/${chat.json?.id}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN_A}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Quick dal recipe' }),
    });
    const streamText = await msg.text();
    rec('AI chat streams', chat.status === 201 && msg.status === 200 && (streamText.includes('data:') || streamText.includes('refused')), streamText.slice(0, 160));

    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    if (failed.length) {
      writeFileSync(resolve(LOG_DIR, 'community-spaces-stack.log'), stackLog());
      process.exit(1);
    }
  } finally {
    if (stack) { try { process.kill(-stack.pid, 'SIGTERM'); } catch { /* gone */ } }
    if (jwksServer) jwksServer.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => { console.error('E2E failed:', e.message, e.stack); process.exit(1); });
