// consumeQuota unit tests (T008a) — the atomic gate-and-consume primitive.
// Drizzle's query chain is stubbed at the same surface billingService uses
// (insert → values → onConflictDoUpdate → where → returning), so the cap
// decision logic is exercised without a live Postgres. The SQL-level race
// guarantee itself is enforced by ON CONFLICT … WHERE in the database.
import { describe, it, expect } from 'vitest';
import type { DbClient } from '@choply/db';
import { consumeQuota } from '../services/billingService';

interface ChainState {
  returningResult: Array<Record<string, unknown>>;
  counterRow: Record<string, unknown> | null;
  touched: boolean;
}

function makeDb(state: ChainState): DbClient {
  return {
    insert: () => ({
      values: () => ({
        // Drizzle API: onConflictDoUpdate({ target, set, where? }) → builder
        // with .returning(). The WHERE lives in the options object.
        onConflictDoUpdate: (_opts: unknown) => ({
          returning: async () => {
            state.touched = true;
            return state.returningResult;
          },
        }),
      }),
    }),
    query: {
      usageCounters: {
        findFirst: async () => state.counterRow,
      },
    },
  } as unknown as DbClient;
}

describe('consumeQuota — atomic gate-and-consume', () => {
  it('unlimited (-1) returns immediately without touching the DB', async () => {
    const state: ChainState = { returningResult: [], counterRow: null, touched: false };
    const used = await consumeQuota(makeDb(state), 'u1', 'importsCount', -1);
    expect(used).toBe(0);
    expect(state.touched).toBe(false);
  });

  it('under cap → consumes and returns the new count', async () => {
    const state: ChainState = { returningResult: [{ used: 4 }], counterRow: null, touched: false };
    const used = await consumeQuota(makeDb(state), 'u1', 'importsCount', 10, 'monthly', 'pro');
    expect(used).toBe(4);
    expect(state.touched).toBe(true);
  });

  it('fresh period row (insert path) returns the inserted amount', async () => {
    const state: ChainState = { returningResult: [{ used: 1 }], counterRow: null, touched: false };
    const used = await consumeQuota(makeDb(state), 'u1', 'chatMsgsCount', 15, 'daily');
    expect(used).toBe(1);
  });

  it('cap exhausted (conflict WHERE false → empty returning) throws §1.7 ENTITLEMENT_LIMIT', async () => {
    const resetsAt = new Date('2026-09-01T00:00:00Z').toISOString();
    const state: ChainState = {
      returningResult: [],
      counterRow: { importsCount: 10 },
      touched: false,
    };
    const promise = consumeQuota(
      makeDb({ ...state, counterRow: { ...(state.counterRow ?? {}), periodResetHint: resetsAt } }),
      'u1',
      'importsCount',
      10,
      'monthly',
      'pro',
    );
    await expect(promise).rejects.toMatchObject({
      code: 'ENTITLEMENT_LIMIT',
      details: { limit: 10, used: 10, upgradePlan: 'pro' },
    });
  });

  it('missing counter row on cap-hit reports used = cap (fail-closed)', async () => {
    const state: ChainState = { returningResult: [], counterRow: null, touched: false };
    await expect(
      consumeQuota(makeDb(state), 'u1', 'voiceNotesCount', 5),
    ).rejects.toMatchObject({
      code: 'ENTITLEMENT_LIMIT',
      details: { limit: 5, used: 5 },
    });
  });
});
