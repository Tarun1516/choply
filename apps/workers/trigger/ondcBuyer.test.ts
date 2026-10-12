// ONDC buyer job — full Beckn sequence + fail-closed no-creds path.
// Uses the exported `runOndcBuyer` with an injected fake db + mocked fetch
// (no DATABASE_URL, no network).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { shoppingCarts, shoppingCartItems } from '@choply/db';
import { runOndcBuyer } from './ondcBuyer.job';

const SAVED_ENV = { ...process.env };

function validSeedB64(): string {
  return Buffer.from(randomBytes(32)).toString('base64');
}

function makeFakeDb() {
  const updates: Array<{ table: unknown; values: Record<string, unknown> }> = [];
  const cartRow = { id: 'cart-1', state: 'checkout', subtotalMinor: 50000 };
  const itemRows = [
    { name: 'Tomato', quantity: '2', unit: 'kg' },
    { name: 'Onion', quantity: '1', unit: 'kg' },
  ];
  const client = {
    select: (_fields: unknown) => ({
      from: (table: unknown) => ({
        where: async (..._args: unknown[]) => {
          if (table === shoppingCarts) return [cartRow];
          if (table === shoppingCartItems) return itemRows;
          return [];
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (vals: Record<string, unknown>) => ({
        where: async (..._args: unknown[]) => {
          updates.push({ table, values: vals });
          return [];
        },
      }),
    }),
  };
  return { client: client as never, updates, cartRow, itemRows };
}

function becknGatewayMock() {
  const calls: Array<{ url: string; auth: string }> = [];
  const fetchFn = (async (input: unknown, init?: unknown) => {
    const url = String(input);
    const headers = (init as { headers?: Record<string, string> })?.headers ?? {};
    const auth = headers['Authorization'] ?? headers['authorization'] ?? '';
    calls.push({ url, auth: String(auth) });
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
                  { id: 'item-onion', descriptor: { name: 'Onion' }, price: { value: '30', currency: 'INR' } },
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
  }) as typeof fetch;
  return { calls, fetchFn };
}

function setCreds() {
  process.env.ONDC_REGISTRY_URL = 'https://gateway.test';
  delete process.env.ONDC_REGISTRY_LOOKUP_URL;
  process.env.ONDC_DEFAULT_BPP_ID = 'test-bpp';
  process.env.ONDC_SUBSCRIBER_ID = 'test-bap';
  process.env.ONDC_SUBSCRIBER_URL = 'https://bap.test';
  process.env.ONDC_UNIQUE_KEY_ID = '1';
  process.env.ONDC_SIGNING_KEY = validSeedB64();
  delete process.env.ONDC_DEV;
}

function clearOndcEnv() {
  delete process.env.ONDC_REGISTRY_URL;
  delete process.env.ONDC_REGISTRY_LOOKUP_URL;
  delete process.env.ONDC_DEFAULT_BPP_ID;
  delete process.env.ONDC_SUBSCRIBER_ID;
  delete process.env.ONDC_SUBSCRIBER_URL;
  delete process.env.ONDC_SIGNING_KEY;
  delete process.env.ONDC_SIGNING_PRIVATE_KEY;
  delete process.env.ONDC_UNIQUE_KEY_ID;
  delete process.env.ONDC_DEV;
}

beforeEach(() => vi.restoreAllMocks());
afterEach(() => {
  process.env = { ...SAVED_ENV };
  vi.restoreAllMocks();
});

describe('ondcBuyer full Beckn sequence (mocked fetch)', () => {
  it('runs search→select→init→confirm→status and confirms with the real order id', async () => {
    setCreds();
    const { client, updates } = makeFakeDb();
    const { calls, fetchFn } = becknGatewayMock();

    const out = await runOndcBuyer({ cartId: 'cart-1' }, { dbClient: client, fetchFn });

    expect(out.state).toBe('confirmed');
    expect(out.ondcOrderId).toBe('order-123');
    expect(out.bppId).toBe('test-bpp');
    expect(out.reason).toBeUndefined();
    expect(calls.map((c) => c.url)).toEqual([
      'https://gateway.test/search',
      'https://gateway.test/select',
      'https://gateway.test/init',
      'https://gateway.test/confirm',
      'https://gateway.test/status',
    ]);
    for (const c of calls) expect(c.auth).toContain('algorithm="ed25519"');
    const lastUpdate = updates[updates.length - 1]!;
    expect(lastUpdate.values).toMatchObject({ ondcOrderId: 'order-123', state: 'confirmed' });
  });

  it('fails closed when /search errors (never a fake confirmation)', async () => {
    setCreds();
    const { client, updates } = makeFakeDb();
    const fetchFn = (async (input: unknown) => {
      if (String(input).endsWith('/search')) return new Response('bad gateway', { status: 502 });
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const out = await runOndcBuyer({ cartId: 'cart-1' }, { dbClient: client, fetchFn });

    expect(out.state).toBe('failed');
    expect(out.ondcOrderId).toBeNull();
    expect(out.reason).toMatch(/\/search failed/);
    expect(updates[updates.length - 1]!.values).toMatchObject({ state: 'failed' });
  });
});

describe('ondcBuyer no-creds path (fail closed)', () => {
  it('fails with a clear reason when registry/BPP are missing and never calls the network', async () => {
    clearOndcEnv();
    const { client, updates } = makeFakeDb();
    const fetchFn = vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;

    const out = await runOndcBuyer({ cartId: 'cart-1' }, { dbClient: client, fetchFn });

    expect(out.state).toBe('failed');
    expect(out.ondcOrderId).toBeNull();
    expect(out.reason).toMatch(/No ONDC registry URL/);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(updates[updates.length - 1]!.values).toMatchObject({ state: 'failed' });
  });

  it('fails with a signing-key reason when the gateway is set but no key (and not DEV)', async () => {
    clearOndcEnv();
    process.env.ONDC_REGISTRY_URL = 'https://gateway.test';
    process.env.ONDC_DEFAULT_BPP_ID = 'test-bpp';
    process.env.ONDC_SUBSCRIBER_ID = 'test-bap';
    const { client } = makeFakeDb();
    const fetchFn = vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;

    const out = await runOndcBuyer({ cartId: 'cart-1' }, { dbClient: client, fetchFn });

    expect(out.state).toBe('failed');
    expect(out.ondcOrderId).toBeNull();
    expect(out.reason).toMatch(/signing key/i);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
