// The creator-payment split must be exact to the paisa: a rounding drift
// here is money, and the invariant (parts sum to the amount paid) is the
// contract the ledger and the checkout screen both rely on.
import { describe, expect, it } from 'vitest';
import { splitCreatorPayment, DEFAULT_PLATFORM_FEE_BPS, DEFAULT_GATEWAY_FEE_BPS } from '../creatorSplit';

describe('splitCreatorPayment', () => {
  it('splits the agreed example exactly: 200 → 20 + 4 + 176', () => {
    // ₹200.00 = 20000 paise
    expect(splitCreatorPayment({ amountMinor: 20_000 })).toEqual({
      amountMinor: 20_000,
      platformMinor: 2_000, // 10%
      gatewayMinor: 400,    // 2%
      creatorMinor: 17_600, // 176
    });
  });

  it('always sums to what the user paid', () => {
    for (let amount = 1; amount <= 500_000; amount += 7) {
      const s = splitCreatorPayment({ amountMinor: amount });
      expect(s.platformMinor + s.gatewayMinor + s.creatorMinor).toBe(amount);
      expect(s.creatorMinor).toBeGreaterThanOrEqual(0);
    }
  });

  it('rounds half up on both fees', () => {
    // 5 paise at 10% = 0.5 → 1; at 2% = 0.1 → 0.
    const s = splitCreatorPayment({ amountMinor: 5 });
    expect(s.platformMinor).toBe(1);
    expect(s.gatewayMinor).toBe(0);
    expect(s.creatorMinor).toBe(4);
  });

  it('honours a per-plan rate override', () => {
    const s = splitCreatorPayment({ amountMinor: 20_000, feeBps: 500, gatewayBps: 0 });
    expect(s.platformMinor).toBe(1_000); // 5%
    expect(s.gatewayMinor).toBe(0);
    expect(s.creatorMinor).toBe(19_000);
  });

  it('never lets fees exceed the payment', () => {
    const s = splitCreatorPayment({ amountMinor: 100, feeBps: 9_000, gatewayBps: 9_000 });
    expect(s.creatorMinor).toBe(0);
  });

  it('documents the defaults', () => {
    expect(DEFAULT_PLATFORM_FEE_BPS).toBe(1_000);
    expect(DEFAULT_GATEWAY_FEE_BPS).toBe(200);
  });
});
