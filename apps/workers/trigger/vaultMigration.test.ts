// Smoke test for the AES-GCM seal/open helpers used by the vault migration
// job. The actual serverSeal is an internal function; the test exercises the
// same construction in isolation so a future change can't silently break
// envelope round-trip.

import { describe, it, expect } from 'vitest';
import { webcrypto } from 'node:crypto';

// Cast through `any` for the subtle crypto buffer types because Node's
// webcrypto typings intersect with DOM lib's BufferSource in surprising ways.
// The runtime behavior is correct.
const subtle = (webcrypto as unknown as { subtle: { importKey: (...a: any[]) => Promise<any>; encrypt: (...a: any[]) => Promise<ArrayBuffer>; decrypt: (...a: any[]) => Promise<ArrayBuffer> } }).subtle;

async function seal(key: Uint8Array, plaintext: Uint8Array): Promise<string> {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ck = await subtle.importKey('raw', key, { name: 'AES-GCM' }, false, ['encrypt']);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, ck, plaintext));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv); out.set(ct, iv.length);
  return Buffer.from(out).toString('base64');
}

async function open(key: Uint8Array, envelopeB64: string): Promise<Uint8Array> {
  const buf = Uint8Array.from(Buffer.from(envelopeB64, 'base64'));
  const iv = buf.slice(0, 12);
  const ct = buf.slice(12);
  const ck = await subtle.importKey('raw', key, { name: 'AES-GCM' }, false, ['decrypt']);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv }, ck, ct));
}

describe('vault migration seal round-trip', () => {
  it('round-trips a JSON body', async () => {
    const dek = webcrypto.getRandomValues(new Uint8Array(32));
    const rck = webcrypto.getRandomValues(new Uint8Array(32));
    const body = Buffer.from(JSON.stringify({ title: 'Palak Paneer', ingredients: ['spinach', 'paneer'] }), 'utf8');

    const sealedBody = await seal(rck, body);
    const rckWrapped = await seal(dek, rck);

    // Reconstruct: rckWrapped → rck → body
    const rck2 = await open(dek, rckWrapped);
    expect(rck2.length).toBe(32);
    const body2 = await open(rck2, sealedBody);
    expect(new TextDecoder().decode(body2)).toBe(JSON.stringify({ title: 'Palak Paneer', ingredients: ['spinach', 'paneer'] }));
  });

  it('detects tampering via GCM auth tag', async () => {
    const key = webcrypto.getRandomValues(new Uint8Array(32));
    const sealed = await seal(key, Buffer.from('hello'));
    // Flip a bit in the middle
    const buf = Uint8Array.from(Buffer.from(sealed, 'base64'));
    const mid = Math.floor(buf.length / 2);
    buf[mid] = (buf[mid]! ^ 1) & 0xff;
    const tampered = Buffer.from(buf).toString('base64');
    await expect(open(key, tampered)).rejects.toThrow();
  });
});
