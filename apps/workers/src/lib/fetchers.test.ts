// ONDC subscriber auth + Beckn sequence — mocked fetch, no network.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import {
  signBeckn,
  ondcSearch,
  ondcSelect,
  ondcInit,
  ondcConfirm,
  ondcStatus,
} from './fetchers';

const SAVED_ENV = { ...process.env };

function validSeedB64(): string {
  return Buffer.from(randomBytes(32)).toString('base64');
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  process.env = { ...SAVED_ENV };
  vi.restoreAllMocks();
});

describe('signBeckn subscriber auth', () => {
  it('uses the Ed25519 path when ONDC_SIGNING_KEY is set', async () => {
    process.env.ONDC_SUBSCRIBER_ID = 'test-bap';
    process.env.ONDC_UNIQUE_KEY_ID = 'key-1';
    process.env.ONDC_SIGNING_KEY = validSeedB64();
    delete process.env.ONDC_DEV;
    const header = await signBeckn({ hello: 'world' });
    expect(header).toContain('algorithm="ed25519"');
    expect(header).toContain('keyId="test-bap|key-1|ed25519"');
    expect(header).toContain('headers="(created) (expires) digest"');
    const sig = header.match(/signature="([^"]+)"/)?.[1] ?? '';
    // Ed25519 signatures are 64 bytes → 88 base64 chars.
    expect(Buffer.from(sig, 'base64').length).toBe(64);
  });

  it('keeps the dev HMAC path only when ONDC_DEV=1', async () => {
    delete process.env.ONDC_SIGNING_KEY;
    process.env.ONDC_DEV = '1';
    process.env.ONDC_SUBSCRIBER_ID = 'dev-bap';
    process.env.ONDC_SIGNING_PRIVATE_KEY = 'dev-secret';
    const header = await signBeckn({ hello: 'world' });
    expect(header).toContain('algorithm="hmac-sha256"');
    expect(header).toContain('dev-bap');
  });

  it('fails closed without creds (never a fake bearer)', async () => {
    delete process.env.ONDC_SIGNING_KEY;
    delete process.env.ONDC_DEV;
    delete process.env.ONDC_SIGNING_PRIVATE_KEY;
    await expect(signBeckn({ hello: 'world' })).rejects.toThrow(/ONDC signing key/);
  });

  it('rejects malformed ONDC_SIGNING_KEY instead of signing', async () => {
    process.env.ONDC_SIGNING_KEY = 'not-a-key';
    delete process.env.ONDC_DEV;
    await expect(signBeckn({ a: 1 })).rejects.toThrow(/ONDC_SIGNING_KEY/);
  });
});

describe('Beckn helpers fail closed without creds', () => {
  it('ondcSearch throws when gateway/subscriber are missing', async () => {
    delete process.env.ONDC_REGISTRY_URL;
    delete process.env.ONDC_REGISTRY_LOOKUP_URL;
    delete process.env.ONDC_SUBSCRIBER_ID;
    process.env.ONDC_SIGNING_KEY = validSeedB64();
    const spy = vi.spyOn(globalThis, 'fetch');
    await expect(ondcSearch({ city: 'std:080', q: 'Tomato' })).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });

  it('ondcConfirm never returns a fake DRAFT order without creds', async () => {
    delete process.env.ONDC_REGISTRY_URL;
    delete process.env.ONDC_REGISTRY_LOOKUP_URL;
    delete process.env.ONDC_SUBSCRIBER_ID;
    delete process.env.ONDC_SIGNING_KEY;
    delete process.env.ONDC_DEV;
    await expect(ondcConfirm({ transactionId: 'tx-1', bppId: 'bpp-1', items: [] })).rejects.toThrow();
  });
});

describe('Beckn full sequence (mocked fetch)', () => {
  function mockGateway() {
    const calls: Array<{ url: string; auth: string; body: unknown }> = [];
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: unknown, init?: unknown) => {
      const url = String(input);
      const initRec = init as { body?: string; headers?: Record<string, string> };
      const auth = initRec?.headers?.['Authorization'] ?? initRec?.headers?.['authorization'] ?? '';
      const body = initRec?.body ? JSON.parse(String(initRec.body)) : {};
      calls.push({ url, auth: String(auth), body });
      const json = (payload: unknown) =>
        new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/search')) {
        return json({
          context: { message_id: 'msg-1', transaction_id: 'tx-1' },
          message: {
            catalog: {
              providers: [
                {
                  id: 'prov-1',
                  items: [
                    { id: 'item-tomato', descriptor: { name: 'Tomato' }, price: { value: '40', currency: 'INR' } },
                  ],
                },
              ],
            },
          },
        });
      }
      if (url.endsWith('/select') || url.endsWith('/init')) {
        return json({ context: { message_id: 'msg-x', transaction_id: 'tx-1' }, message: { order: {} } });
      }
      if (url.endsWith('/confirm')) {
        return json({ context: { message_id: 'msg-c' }, message: { order: { id: 'order-123', state: 'Confirmed' } } });
      }
      if (url.endsWith('/status')) {
        return json({ context: { message_id: 'msg-s' }, message: { order: { id: 'order-123', state: 'Completed' } } });
      }
      return new Response('not found', { status: 404 });
    });
    return { calls, spy };
  }

  it('runs search→select→init→confirm→status with Ed25519 auth', async () => {
    process.env.ONDC_REGISTRY_URL = 'https://gateway.test';
    process.env.ONDC_SUBSCRIBER_ID = 'test-bap';
    process.env.ONDC_SUBSCRIBER_URL = 'https://bap.test';
    process.env.ONDC_UNIQUE_KEY_ID = '1';
    process.env.ONDC_SIGNING_KEY = validSeedB64();
    delete process.env.ONDC_DEV;
    const { calls } = mockGateway();

    const search = await ondcSearch({ city: 'std:080', q: 'Tomato' });
    expect(search.items.length).toBe(1);
    expect(search.items[0]!.provider.id).toBe('prov-1');

    const select = await ondcSelect({ transactionId: search.transactionId, providerId: 'prov-1', items: [{ itemId: 'item-tomato', quantity: 2 }] });
    expect(select.transactionId).toBe('tx-1');

    const init = await ondcInit({ transactionId: search.transactionId, providerId: 'prov-1', items: [{ itemId: 'item-tomato', quantity: 2 }] });
    expect(init.transactionId).toBe('tx-1');

    const confirm = await ondcConfirm({ transactionId: search.transactionId, bppId: 'prov-1', items: [{ itemId: 'item-tomato', quantity: 2 }] });
    expect(confirm.orderId).toBe('order-123');

    const status = await ondcStatus({ transactionId: search.transactionId, orderId: confirm.orderId });
    expect(status.state).toBe('Completed');

    expect(calls.map((c) => c.url)).toEqual([
      'https://gateway.test/search',
      'https://gateway.test/select',
      'https://gateway.test/init',
      'https://gateway.test/confirm',
      'https://gateway.test/status',
    ]);
    for (const c of calls) {
      expect(c.auth).toContain('algorithm="ed25519"');
    }
  });
});
