// Add-on crediting (P1-22 / 0021).
//
// Three defects lived in creditAddon() and none was covered by a test:
//
//   1. `extra_workspace` had no branch at all — the buyer was charged ₹2,499
//      and `applied` came back empty.
//   2. The function returned `addonPurchaseId: addonId` (the string
//      'extra_workspace') where the invoice endpoint looks the purchase up by
//      the `uuid` `addon_purchases.id` column, so every add-on invoice missed.
//   3. No idempotency guard and the provider reference was ignored, so a
//      replayed request double-charged and double-credited.
//
// These use a recording fake db so the assertions are about the queries
// issued and the value returned, not about Postgres.
import { describe, it, expect } from 'vitest';
import { creditAddon, extraWorkspaceBalance, consumeExtraWorkspaceSlot } from '../services/billingService';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import type { AddonType } from '@choply/shared';
import type { EntitlementSource } from '../services/billingService';

const USER = 'user-1';

/** Minimal fake db that records insert/update calls and returns fixed rows. */
function fakeDb(opts: { existing?: any[] | null; inserted?: any[] } = {}) {
  const inserts: any[] = [];
  const updates: any[] = [];
  const existing = opts.existing ?? [];
  const inserted = opts.inserted ?? [{ id: 'purchase-uuid-1' }];

  const chain = (kind: string, table: unknown) => {
    // Drizzle hands us the table object, not a name — keep the object and let
    // assertions compare identity against the schema exports.
    const rec: any = { table, values: undefined, onConflict: undefined, set: undefined };
    const self: any = {
      values(v: any) {
        rec.values = v;
        return self;
      },
      onConflictDoNothing(o: any) {
        rec.onConflict = { kind: 'nothing', ...o };
        return self;
      },
      onConflictDoUpdate(o: any) {
        rec.onConflict = { kind: 'update', ...o };
        return self;
      },
      set(v: any) {
        rec.set = v;
        return self;
      },
      where() {
        return self;
      },
      returning() {
        if (kind === 'insert') return Promise.resolve(inserted);
        return Promise.resolve([]);
      },
      then(res: any) {
        const out = Promise.resolve(kind === 'insert' ? [] : []).then(res);
        return out;
      },
    };
    (kind === 'insert' ? inserts : updates).push(rec);
    return self;
  };

  const db: any = {
    query: new Proxy(
      {},
      {
        get(_t, p: string) {
          if (p === 'addonPurchases') {
            return {
              findFirst: async () => existing[0] ?? null,
              findMany: async () => existing,
            };
          }
          if (p === 'usageCounters') {
            return { findFirst: async () => existing[0] ?? null };
          }
          if (p === 'workspaces') {
            return { findFirst: async () => ({ id: 'ws-1', seatsIncluded: 2, createdAt: new Date() }) };
          }
          return { findFirst: async () => null, findMany: async () => [] };
        },
      },
    ),
    insert: (table: unknown) => chain('insert', table),
    update: (table: unknown) => chain('update', table),
  };
  return { db: db as DbClient, inserts, updates };
}

const call = (db: DbClient, addon: AddonType, ref = 'rc-ref-1', rail: EntitlementSource = 'revenuecat') =>
  creditAddon(db, USER, addon, rail, ref);

describe('creditAddon — extra_workspace actually credits (0021)', () => {
  it('credits one workspace slot instead of returning applied: {}', async () => {
    const { db } = fakeDb();
    const res = await call(db, 'extra_workspace');

    // The whole point of the fix: something is now applied.
    expect(res.applied.workspacesAdded).toBe(1);
    expect(res.addon).toBe('extra_workspace');
  });

  it('writes the balance onto usage_counters.extra.extraWorkspaces', async () => {
    const { db, inserts } = fakeDb();
    await call(db, 'extra_workspace');

    const counters = inserts.filter((i) => i.table === s.usageCounters);
    expect(counters).toHaveLength(1);
    // The jsonb upsert targets the extraWorkspaces key. The value is a drizzle
    // SQL object (circular), so assert on which columns the write names rather
    // than stringifying it.
    expect(counters[0].onConflict.kind).toBe('update');
    expect(Object.keys(counters[0].onConflict.set ?? {})).toEqual(['extra']);
  });

  it('still charges the ledger row at the catalogue price', async () => {
    const { db, inserts } = fakeDb();
    await call(db, 'extra_workspace');
    const purchase = inserts.find((i) => i.table === s.addonPurchases);
    expect(purchase.values.priceMinor).toBe(2499 * 100);
    expect(purchase.values.addon).toBe('extra_workspace');
  });
});

describe('creditAddon — returns the row uuid, not the add-on string', () => {
  it('addonPurchaseId is the inserted row id so GET /billing/invoice/:runId can find it', async () => {
    const { db } = fakeDb({ inserted: [{ id: '11111111-2222-4333-8444-555555555555' }] });
    const res = await call(db, 'extra_workspace');
    expect(res.addonPurchaseId).toBe('11111111-2222-4333-8444-555555555555');
    // Not the string that used to be returned.
    expect(res.addonPurchaseId).not.toBe('extra_workspace');
  });

  it('persists the provider reference so the unique index can dedupe', async () => {
    const { db, inserts } = fakeDb();
    await call(db, 'partner_min_60', 'rc-ref-xyz');
    const purchase = inserts.find((i) => i.table === s.addonPurchases);
    expect(purchase.values.providerReference).toBe('rc-ref-xyz');
  });
});

describe('creditAddon — idempotency', () => {
  it('a replayed purchase with the same provider reference does not re-credit', async () => {
    // Existing row for this (user, addon, reference) -> short-circuit.
    const { db, inserts } = fakeDb({
      existing: [{ id: 'already-credited', userId: USER, addon: 'extra_workspace', createdAt: new Date() }],
    });
    const res = await call(db, 'extra_workspace', 'rc-ref-1');

    expect(res.alreadyApplied).toBe(true);
    expect(res.addonPurchaseId).toBe('already-credited');
    // No balance write, so the slot is not granted twice.
    expect(inserts.filter((i) => i.table === s.usageCounters)).toHaveLength(0);
  });

  it('refuses a provider reference already credited to another account', async () => {
    const { db } = fakeDb({
      existing: [{ id: 'other-account-credit', userId: 'user-2', addon: 'partner_min_300', createdAt: new Date() }],
    });
    await expect(call(db, 'partner_min_300', 'pay_shared')).rejects.toThrow(/already in use/);
  });

  it('a fresh provider reference credits normally', async () => {
    const { db } = fakeDb({ existing: [] });
    const res = await call(db, 'extra_workspace', 'rc-ref-2');
    expect(res.alreadyApplied).toBe(false);
    expect(res.applied.workspacesAdded).toBe(1);
  });
});

describe('extra workspace balance helpers', () => {
  it('reads the balance from usage_counters.extra', async () => {
    const { db } = fakeDb({ existing: [{ extra: { extraWorkspaces: 3 } }] });
    await expect(extraWorkspaceBalance(db, USER)).resolves.toBe(3);
  });

  it('treats a missing or malformed balance as zero', async () => {
    const none = fakeDb({ existing: [] });
    await expect(extraWorkspaceBalance(none.db, USER)).resolves.toBe(0);
    const junk = fakeDb({ existing: [{ extra: { extraWorkspaces: 'nope' } }] });
    await expect(extraWorkspaceBalance(junk.db, USER)).resolves.toBe(0);
    const negative = fakeDb({ existing: [{ extra: { extraWorkspaces: -2 } }] });
    await expect(extraWorkspaceBalance(negative.db, USER)).resolves.toBe(0);
  });

  it('refuses to spend an empty balance', async () => {
    const { db, updates } = fakeDb({ existing: [{ extra: {} }] });
    await expect(consumeExtraWorkspaceSlot(db, USER)).resolves.toBe(false);
    expect(updates).toHaveLength(0);
  });

  it('spends one unit when a slot is available', async () => {
    const { db, updates } = fakeDb({ existing: [{ extra: { extraWorkspaces: 1 } }] });
    await expect(consumeExtraWorkspaceSlot(db, USER)).resolves.toBe(true);
    expect(updates).toHaveLength(1);
    expect(Object.keys(updates[0].set ?? {})).toEqual(['extra']);
  });
});
