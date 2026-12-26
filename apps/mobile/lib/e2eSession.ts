// Community E2E session logic: key bootstrap, distribution, rotation and
// message encrypt/decrypt on top of lib/e2e.ts (crypto) and the API
// (/e2e/* endpoints).
//
// Lifecycle
//   ensureKeys()            register this device's public keys once per session
//   ensureConversationKey() find-or-create the conversation key for a channel:
//                             cached → my sealed envelope → create + distribute
//   grantKeyToNewMembers()  when someone joins, seal the existing key to them
//   rotateAfterRemoval()    after a member leaves, mint a new key for the rest
//   encryptForChannel()     plaintext → envelope for POST
//   decryptPost()           envelope → plaintext for render
//
// Everything degrades honestly: if this device has no key for a channel it
// returns null rather than showing garbage, and the UI says the message is
// unreadable on this device.
import { api } from './client';
import {
  cacheConversationKey,
  decryptMessage,
  editAad,
  encryptMessage,
  ensureDeviceIdentity,
  ensureDeviceSecrets,
  generateConversationKey,
  getCachedConversationKey,
  openSealedKey,
  reactionTag,
  sealKeyForDevice,
  threadAad,
  type EncryptedEnvelope,
} from './e2e';

// File crypto lives with the rest of the primitives in ./e2e; re-exported so
// screens import one module for "how do I encrypt this thing".
export { decryptFile, encryptFile } from './e2e';

interface DeviceKeyRow { userId: string; deviceId: string; boxPublicKey: string; signPublicKey: string }
interface SealedKeyRow { deviceId: string; sealedKey: string; generation: number }

let keysRegistered: string | null = null;

// ── conversation-key cache ───────────────────────────────────────────────
// Every read of a conversation key used to go through storage (SecureStore on
// native, localStorage on web), and the feed decrypts EVERY message on every
// load. A 50-message channel therefore did 50+ keychain round-trips per
// refresh, which is the main reason the community section felt slow. The
// persisted copy stays the source of truth across launches; this map only
// saves the repeated reads inside one session.
const keyCache = new Map<string, string>();

async function cachedKey(channelId: string): Promise<string | null> {
  const hit = keyCache.get(channelId);
  if (hit) return hit;
  const stored = await getCachedConversationKey(channelId);
  if (stored) keyCache.set(channelId, stored);
  return stored;
}

async function rememberKey(channelId: string, keyB64: string): Promise<void> {
  keyCache.set(channelId, keyB64);
  await cacheConversationKey(channelId, keyB64);
}

/** The channel's conversation key on this device, opening this device's
 *  sealed envelope when the key is not cached yet.
 *
 *  This is the fix for "I sent a message and it shows as encrypted": a member
 *  who joined a channel that ALREADY had a key could never open it, because
 *  they had no envelope, and the old ensureConversationKey happily minted a
 *  SECOND key that nobody else held. Now an existing key is always preferred,
 *  and only a channel with no key at all gets a new one.
 *
 *  `coverage` (from GET /channels/:id, via the channel_key_coverage helper)
 *  tells us how many member devices exist vs. how many sealed envelopes the
 *  server holds. It lets a device distinguish three cases that used to look
 *  identical ("this device cannot read this channel yet"):
 *    - the channel has no key yet → mint one and seal it to every device;
 *    - our own envelope exists but will not open (the device was reinstalled,
 *      or storage was reset, so its keypair changed) and ours is the ONLY
 *      envelope → safe to mint a fresh key and redistribute;
 *    - other devices hold the key → do NOT mint a competing key; the device
 *      that holds it shares it (auto-share in the channel screen). */
export async function getChannelKey(
  channelId: string,
  memberIds: string[] = [],
  coverage?: { memberDevices: number; sealedDevices: number },
): Promise<string | null> {
  const cached = await cachedKey(channelId);
  if (cached) return cached;
  // Register this device's public keys BEFORE looking for an envelope: a
  // fresh install that opened a channel before ever sending a message had no
  // server-side device row, so devicesFor() returned nothing and the key was
  // never sealed to it — the "cannot read this channel yet" banner.
  await ensureKeys().catch(() => undefined);
  const identity = await ensureDeviceSecrets();
  const existing = await openMyKey(channelId, identity);
  if (existing) {
    await rememberKey(channelId, existing);
    return existing;
  }
  // No envelope for this device (or one that will not open with this keypair).
  const sealed = await mySealedKeys(channelId);
  if (sealed.length > 0) {
    // A stale envelope we cannot open. When every sealed envelope in the
    // channel belongs to this cook (sealedDevices <= our own envelope count),
    // none of our devices can open it either, so a fresh key is the repair;
    // otherwise another cook's device holds the key and minting a competing
    // one would split the channel — ask a device that holds it instead.
    if (coverage && coverage.sealedDevices <= sealed.length) {
      forgetChannelKey(channelId);
      return ensureConversationKey(channelId, memberIds, { forceNew: true });
    }
    return null;
  }
  // Another member's device already has an envelope: wait for them to share.
  if (coverage && coverage.sealedDevices > 0) return null;
  return ensureConversationKey(channelId, memberIds);
}

/** Forget a cached key (after rotation, or when decryption says it is wrong). */
export function forgetChannelKey(channelId: string): void {
  keyCache.delete(channelId);
}

/** Register this device's public keys (idempotent per device per session). */
export async function ensureKeys(): Promise<{ deviceId: string; boxPublicKey: string }> {
  const identity = await ensureDeviceIdentity();
  if (keysRegistered !== identity.deviceId) {
    await api.post('/e2e/devices', {
      deviceId: identity.deviceId,
      boxPublicKey: identity.boxPublicKey,
      signPublicKey: identity.signPublicKey,
    });
    keysRegistered = identity.deviceId;
  }
  return identity;
}

/** This cook's registered devices (no key material, just ids and dates). */
export async function listMyDevices(): Promise<Array<{ deviceId: string; createdAt: string; current: boolean }>> {
  const res = await api.get<{ data: Array<{ deviceId: string; createdAt: string; current: boolean }> }>('/e2e/my-devices');
  return res.data ?? [];
}

/** Revoke one device: its public keys and sealed conversation keys are
 *  deleted, so it can no longer open anything written afterwards. */
export async function revokeMyDevice(deviceId: string): Promise<void> {
  await api.del(`/e2e/my-devices/${encodeURIComponent(deviceId)}`);
}

/** Every member device's public key for the given cooks. */
async function devicesFor(userIds: string[]): Promise<DeviceKeyRow[]> {
  const unique = [...new Set(userIds)].filter(Boolean);
  if (unique.length === 0) return [];
  const res = await api.get<{ data: DeviceKeyRow[] }>(`/e2e/devices?userIds=${encodeURIComponent(unique.join(','))}`);
  return res.data ?? [];
}

async function mySealedKeys(channelId: string): Promise<SealedKeyRow[]> {
  const res = await api.get<{ data: SealedKeyRow[] }>(`/e2e/keys/${channelId}`);
  return res.data ?? [];
}

async function grant(channelId: string, rows: Array<{ userId: string; deviceId: string; sealedKey: string; generation: number }>): Promise<void> {
  const identity = await ensureDeviceIdentity();
  for (const row of rows) {
    await api.post('/e2e/keys/grant', {
      channelId,
      userId: row.userId,
      deviceId: row.deviceId,
      sealedKey: row.sealedKey,
      authorDeviceId: identity.deviceId,
      generation: row.generation,
    });
  }
}

/** Try to open any of MY sealed envelopes for a channel. */
async function openMyKey(channelId: string, identity: { boxPublicKey: string; boxPrivateKey: string }): Promise<string | null> {
  const sealed = await mySealedKeys(channelId);
  for (const row of sealed) {
    // The server returns only rows for this cook; every device row is tried
    // because the device id is not part of the client request.
    try {
      const key = await openSealedKey(row.sealedKey, identity);
      return key;
    } catch {
      /* not sealed to this device */
    }
  }
  return null;
}

/**
 * The conversation key for a channel on this device, creating and
 * distributing one when the channel has none yet.
 *
 * `memberIds` is who should be able to read: for a public channel every
 * current member; for a DM both participants. Only members can grant keys
 * (the API checks), so passing non-members is harmless.
 */
export async function ensureConversationKey(
  channelId: string,
  memberIds: string[] = [],
  opts: { forceNew?: boolean; selfId?: string } = {},
): Promise<string | null> {
  if (!opts.forceNew) {
    const cached = await getCachedConversationKey(channelId);
    if (cached) return cached;
  }
  const identity = await ensureDeviceSecrets();
  if (!opts.forceNew) {
    const existing = await openMyKey(channelId, identity);
    if (existing) {
      await cacheConversationKey(channelId, existing);
      return existing;
    }
  }
  // No key on this device: mint one and seal it to every member device
  // (including this one). Register our own device first, otherwise a caller
  // whose device row is missing seals the key to everyone but themselves.
  await ensureKeys().catch(() => undefined);
  // The sender id is usually known to the caller already; taking it as an
  // argument saves a /me round-trip on the first send and means a failing
  // /me can no longer abort key creation.
  const myId = opts.selfId ?? (await api.get<{ id: string }>('/me')).id;
  let devices = await devicesFor([...memberIds, myId]).catch(() => [] as DeviceKeyRow[]);
  if (devices.length === 0) {
    // The server has no device row for us yet (the registration above can fail
    // on a fresh/offline device). Still mint the conversation key and seal it
    // to THIS device's local identity so the author can post immediately
    // instead of seeing "this conversation has no encryption key yet".
    const self = await ensureDeviceIdentity();
    devices = [{
      userId: myId,
      deviceId: self.deviceId,
      boxPublicKey: self.boxPublicKey,
      signPublicKey: self.signPublicKey,
    }];
  }
  const key = generateConversationKey();
  const rows = await Promise.all(
    devices.map(async (d) => ({
      userId: d.userId,
      deviceId: d.deviceId,
      sealedKey: await sealKeyForDevice(key, d.boxPublicKey),
      generation: 1,
    })),
  );
  // Best-effort grant: even if the server cannot store the envelope for one
  // device (e.g. registration is still pending), keep this device's key and
  // let the author post now instead of failing with "no encryption key".
  try {
    await grant(channelId, rows);
  } catch {
    /* local key is still cached below */
  }
  await cacheConversationKey(channelId, key);
  return key;
}

/** Seal an EXISTING conversation key to devices that do not have it yet
 *  (a member joined, or they signed in on a new device). */
export async function grantKeyToNewMembers(channelId: string, userIds: string[], generation = 1): Promise<number> {
  const key = await getCachedConversationKey(channelId);
  if (!key) return 0;
  const devices = await devicesFor(userIds);
  if (devices.length === 0) return 0;
  const rows = await Promise.all(
    devices.map(async (d) => ({
      userId: d.userId,
      deviceId: d.deviceId,
      sealedKey: await sealKeyForDevice(key, d.boxPublicKey),
      generation,
    })),
  );
  await grant(channelId, rows);
  return rows.length;
}

/**
 * After a member is removed: the API drops their envelopes, and the remaining
 * members mint a NEW key so the removed member's copy opens nothing that is
 * written afterwards.
 *
 * This is the one operation that needs a member online at removal time; if
 * none is, their old key still opens messages written until the next member
 * opens the channel and rotation runs.
 */
export async function rotateAfterRemoval(channelId: string, removedUserId: string, remainingMemberIds: string[]): Promise<string | null> {
  await api.post(`/e2e/keys/${channelId}/rotate`, { userId: removedUserId });
  return ensureConversationKey(channelId, remainingMemberIds, { forceNew: true });
}

/** Encrypt a message for a channel. Returns null when no key is available
 *  (the caller should show "encryption key unavailable" rather than send).
 *
 *  `extra` binds context into the AAD: a thread parent (threadAad) or an edit
 *  generation (editAad). The reader must rebuild the same value. */
export async function encryptForChannel(
  channelId: string,
  senderId: string,
  messageId: string,
  plaintext: string,
  kind: 'post' | 'comment' | 'lesson',
  memberIds: string[] = [],
  extra?: string,
): Promise<EncryptedEnvelope | null> {
  await ensureKeys();
  const key = await ensureConversationKey(channelId, memberIds, { selfId: senderId });
  if (!key) return null;
  return encryptMessage(plaintext, key, { channelId, senderId, messageId, kind, extra });
}

/** Encrypt an edit of an existing message (binds the new edit count). */
export async function encryptEdit(
  channelId: string,
  senderId: string,
  messageId: string,
  plaintext: string,
  editCount: number,
  memberIds: string[] = [],
): Promise<EncryptedEnvelope | null> {
  return encryptForChannel(channelId, senderId, messageId, plaintext, 'post', memberIds, editAad(editCount));
}

/** Decrypt one fetched post/comment. Returns null when this device cannot
 *  read it (no key, or the envelope is not ours). */
export async function decryptRow(
  channelId: string,
  row: { id: string; senderId: string; ciphertext: string | null | undefined },
  kind: 'post' | 'comment' | 'reaction' | 'lesson',
  memberIds: string[] = [],
  extra?: string,
): Promise<string | null> {
  if (!row.ciphertext) return null;
  const key = await getCachedConversationKey(channelId) ?? await ensureConversationKey(channelId, memberIds);
  if (!key) return null;
  try {
    return await decryptMessage(row.ciphertext, key, { channelId, senderId: row.senderId, messageId: row.id, kind, extra });
  } catch {
    return null;
  }
}

/** Decrypt a thread reply (AAD binds its parent). */
export async function decryptReply(
  channelId: string,
  parentId: string,
  row: { id: string; senderId: string; ciphertext: string | null | undefined },
  memberIds: string[] = [],
): Promise<string | null> {
  return decryptRow(channelId, row, 'post', memberIds, threadAad(parentId));
}

/** Encrypt a reaction: the emoji is sealed under the conversation key and its
 *  tag lets the server group identical chips without reading them. */
export async function encryptReaction(
  channelId: string,
  userId: string,
  postId: string,
  emoji: string,
  memberIds: string[] = [],
): Promise<{ emojiTag: string; emojiCiphertext: string } | null> {
  await ensureKeys();
  const key = await ensureConversationKey(channelId, memberIds, { selfId: userId });
  if (!key) return null;
  const tag = await reactionTag(key, emoji);
  const { ciphertext } = await encryptMessage(emoji, key, { channelId, senderId: userId, messageId: postId, kind: 'reaction' });
  return { emojiTag: tag, emojiCiphertext: ciphertext };
}

/** Decrypt a reaction chip's emoji. */
export async function decryptReaction(
  channelId: string,
  userId: string,
  postId: string,
  emojiCiphertext: string,
  memberIds: string[] = [],
): Promise<string | null> {
  return decryptRow(channelId, { id: postId, senderId: userId, ciphertext: emojiCiphertext }, 'reaction', memberIds);
}

// ── live updates ─────────────────────────────────────────────────────────

export interface ChannelStreamEvent {
  id: string;
  parentId: string | null;
  createdAt: string;
}

/**
 * Subscribe to one channel's Server-Sent Events stream.
 *
 * Replaces 10-second polling: the server pushes ids (never content) as new
 * messages land, and the caller refetches + decrypts. Reconnects automatically
 * with `after` = the last id seen, because the server closes each stream after
 * ~2 minutes. Returns an unsubscribe function.
 *
 * Uses expo/fetch on native (the global fetch has no streaming body there);
 * on web the browser fetch streams natively.
 */
export function subscribeToChannel(
  channelId: string,
  handlers: { onEvent: (e: ChannelStreamEvent) => void; onError?: () => void },
): () => void {
  let closed = false;
  let after = '';
  let controller: AbortController | null = null;

  const run = async () => {
    while (!closed) {
      controller = new AbortController();
      try {
        const res = await api.requestRaw(`/channels/${channelId}/stream${after ? `?after=${encodeURIComponent(after)}` : ''}`, {
          headers: { Accept: 'text/event-stream' },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error(String(res.status));
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done || closed) break;
          buffer += decoder.decode(value, { stream: true });
          // SSE frames are separated by a blank line.
          let split: number;
          while ((split = buffer.indexOf('\n\n')) >= 0) {
            const frame = buffer.slice(0, split);
            buffer = buffer.slice(split + 2);
            const event = /^event: (.+)$/m.exec(frame)?.[1];
            const data = /^data: (.+)$/m.exec(frame)?.[1];
            if (event === 'message' && data) {
              const parsed = JSON.parse(data) as ChannelStreamEvent;
              after = parsed.id;
              handlers.onEvent(parsed);
            }
          }
        }
      } catch {
        if (closed) return;
        handlers.onError?.();
        // Back off before reconnecting (server restart, offline, 401…).
        await new Promise((r) => setTimeout(r, 5_000));
      }
    }
  };
  void run();
  return () => {
    closed = true;
    controller?.abort();
  };
}
