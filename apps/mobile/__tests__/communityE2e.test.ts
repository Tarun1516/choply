// E2E crypto contracts for community messaging (lib/e2e.ts).
//
// Proves the properties the feature actually claims:
//   • a sealed conversation key opens ONLY on the device it was sealed to
//   • a message round-trips under the right key + AAD
//   • a ciphertext moved to another channel/message/author does NOT decrypt
//     (AAD binding, not just "some key")
//   • a wrong key fails closed, never returning partial plaintext
//
// The WebCrypto fallback path runs in CI (no native libsodium needed); the
// libsodium path shares the same envelope contract.
import { describe, expect, it, beforeEach, vi } from 'vitest';

// In-memory storage stands in for expo-secure-store / AsyncStorage.
// `vi.hoisted` keeps the map above the hoisted vi.mock factory.
const store = vi.hoisted(() => new Map<string, string>());
vi.mock('../lib/storage', () => ({
  storageGet: async (k: string) => store.get(k) ?? null,
  storageSet: async (k: string, v: string) => { store.set(k, v); },
}));

import {
  _resetIdentityForTests,
  decryptFile,
  decryptMessage,
  editAad,
  encryptFile,
  encryptMessage,
  ensureDeviceIdentity,
  generateConversationKey,
  openSealedKey,
  reactionTag,
  sealKeyForDevice,
  threadAad,
} from '../lib/e2e';

beforeEach(() => {
  store.clear();
  _resetIdentityForTests();
});

const aad = { channelId: 'chan-1', senderId: 'user-a', messageId: 'msg-1', kind: 'post' as const };

/** Decryption MUST fail: resolves to the thrown error, or null if it opened. */
async function mustFail(fn: () => Promise<unknown>): Promise<unknown | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    return e ?? new Error('rejected');
  }
}

describe('device identity', () => {
  it('is stable across calls and persisted', async () => {
    const first = await ensureDeviceIdentity();
    const second = await ensureDeviceIdentity();
    expect(second).toEqual(first);
    expect(store.get('choply.e2e.deviceId')).toBe(first.deviceId);
  });
});

describe('sealed conversation keys', () => {
  it('opens on the intended device and nowhere else', async () => {
    const deviceA = await ensureDeviceIdentity();
    const key = generateConversationKey();
    const sealed = await sealKeyForDevice(key, deviceA.boxPublicKey);

    // The real private key opens it.
    const privA = JSON.parse(store.get('choply.e2e.boxKeypair')!).privateKey;
    expect(await openSealedKey(sealed, { boxPublicKey: deviceA.boxPublicKey, boxPrivateKey: privA })).toBe(key);

    // A different device holds a different keypair and cannot.
    _resetIdentityForTests();
    store.clear();
    const deviceB = await ensureDeviceIdentity();
    const privB = JSON.parse(store.get('choply.e2e.boxKeypair')!).privateKey;
    expect(deviceB.boxPublicKey).not.toBe(deviceA.boxPublicKey);
    expect(await mustFail(() => openSealedKey(sealed, { boxPublicKey: deviceB.boxPublicKey, boxPrivateKey: privB }))).toBeTruthy();
  });
});

describe('message envelopes', () => {
  it('round-trips under the right key', async () => {
    const key = generateConversationKey();
    const { ciphertext } = await encryptMessage('hello kitchen', key, aad);
    expect(ciphertext).not.toContain('hello');
    expect(await decryptMessage(ciphertext, key, aad)).toBe('hello kitchen');
  });

  it('fails closed with the wrong key', async () => {
    const { ciphertext } = await encryptMessage('secret', generateConversationKey(), aad);
    expect(await mustFail(() => decryptMessage(ciphertext, generateConversationKey(), aad))).toBeTruthy();
  });

  it('refuses a ciphertext replayed into another channel', async () => {
    const key = generateConversationKey();
    const { ciphertext } = await encryptMessage('only for chan-1', key, aad);
    expect(await mustFail(() => decryptMessage(ciphertext, key, { ...aad, channelId: 'chan-2' }))).toBeTruthy();
  });

  it('refuses a ciphertext re-attributed to another author or message', async () => {
    const key = generateConversationKey();
    const { ciphertext } = await encryptMessage('as A', key, aad);
    expect(await mustFail(() => decryptMessage(ciphertext, key, { ...aad, senderId: 'user-b' }))).toBeTruthy();
    expect(await mustFail(() => decryptMessage(ciphertext, key, { ...aad, messageId: 'msg-2' }))).toBeTruthy();
  });

  it('refuses an old edit replayed as the newest version', async () => {
    const key = generateConversationKey();
    const old = await encryptMessage('v1', key, { ...aad, extra: editAad(1) });
    const newest = await encryptMessage('v2', key, { ...aad, extra: editAad(2) });
    expect(await decryptMessage(newest.ciphertext, key, { ...aad, extra: editAad(2) })).toBe('v2');
    // The old ciphertext under the newest generation fails the AAD check.
    // (WebCrypto rejects with an OperationError, not an Error.)
    expect(await mustFail(() => decryptMessage(old.ciphertext, key, { ...aad, extra: editAad(2) }))).toBeTruthy();
  });

  it('refuses a thread reply moved into another parent', async () => {
    const key = generateConversationKey();
    const reply = await encryptMessage('in thread A', key, { ...aad, extra: threadAad('parent-a') });
    expect(await decryptMessage(reply.ciphertext, key, { ...aad, extra: threadAad('parent-a') })).toBe('in thread A');
    expect(await mustFail(() => decryptMessage(reply.ciphertext, key, { ...aad, extra: threadAad('parent-b') }))).toBeTruthy();
  });
});

describe('reaction tags', () => {  it('groups identical emoji inside a conversation', async () => {
    const key = generateConversationKey();
    expect(await reactionTag(key, '🔥')).toBe(await reactionTag(key, '🔥'));
    expect(await reactionTag(key, '🔥')).not.toBe(await reactionTag(key, '❤️'));
  });

  it('does not group across conversations (the tag is keyed)', async () => {
    const a = await reactionTag(generateConversationKey(), '🔥');
    const b = await reactionTag(generateConversationKey(), '🔥');
    expect(a).not.toBe(b);
  });
});

describe('encrypted attachments', () => {
  const fileAad = { channelId: 'chan-1', senderId: 'user-a', postId: 'post-1' };

  it('round-trips file bytes under the conversation key', async () => {
    const key = generateConversationKey();
    const bytes = new TextEncoder().encode('secret recipe photo bytes');
    const { ciphertext, sealedFileKey } = await encryptFile(bytes, key, fileAad);
    // The ciphertext must not contain the plaintext.
    expect(new TextDecoder().decode(ciphertext)).not.toContain('secret');
    expect(await decryptFile(ciphertext, sealedFileKey, key, fileAad)).toEqual(bytes);
  });

  it('refuses a file moved onto another message', async () => {
    const key = generateConversationKey();
    const { ciphertext, sealedFileKey } = await encryptFile(new TextEncoder().encode('x'), key, fileAad);
    expect(await mustFail(() => decryptFile(ciphertext, sealedFileKey, key, { ...fileAad, postId: 'post-2' }))).toBeTruthy();
  });

  it('refuses another conversation\'s key', async () => {
    const { ciphertext, sealedFileKey } = await encryptFile(new TextEncoder().encode('x'), generateConversationKey(), fileAad);
    expect(await mustFail(() => decryptFile(ciphertext, sealedFileKey, generateConversationKey(), fileAad))).toBeTruthy();
  });
});

describe('framed attachments (bounded memory)', () => {
  const fileAad = { channelId: 'chan-1', senderId: 'user-a', postId: 'post-1' };

  it('round-trips a multi-frame file', async () => {
    const key = generateConversationKey();
    // Larger than one 64 KB frame, with an uneven tail.
    const bytes = new Uint8Array(64 * 1024 * 2 + 1234).map((_, i) => i % 251);
    const { ciphertext, sealedFileKey } = await encryptFile(bytes, key, fileAad);
    const out = await decryptFile(ciphertext, sealedFileKey, key, fileAad);
    expect(out).toEqual(bytes);
  });

  it('decrypts from a streamed source, one small chunk at a time', async () => {
    const key = generateConversationKey();
    const bytes = new Uint8Array(64 * 1024 * 3 + 7).map((_, i) => (i * 7) % 253);
    const { ciphertext, sealedFileKey } = await encryptFile(bytes, key, fileAad);
    // Yield the ciphertext in 1000-byte chunks, like a network body.
    async function* slowStream() {
      for (let at = 0; at < ciphertext.length; at += 1000) yield ciphertext.slice(at, at + 1000);
    }
    expect(await decryptFile(slowStream(), sealedFileKey, key, fileAad)).toEqual(bytes);
  });

  it('rejects a truncated stream (never partial plaintext)', async () => {
    const key = generateConversationKey();
    const { ciphertext, sealedFileKey } = await encryptFile(new Uint8Array(200_000), key, fileAad);
    const cut = ciphertext.slice(0, Math.floor(ciphertext.length / 2));
    expect(await mustFail(() => decryptFile(cut, sealedFileKey, key, fileAad))).toBeTruthy();
  });

  it('rejects a frame moved to another message', async () => {
    const key = generateConversationKey();
    const { ciphertext, sealedFileKey } = await encryptFile(new TextEncoder().encode('x'), key, fileAad);
    expect(await mustFail(() => decryptFile(ciphertext, sealedFileKey, key, { ...fileAad, postId: 'post-2' }))).toBeTruthy();
  });
});
