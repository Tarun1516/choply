// team write ownership pins: the worker runs as service role (no RLS), so a
// model-chosen id must be re-validated against the run owner/workspace before
// anything is written.
import { describe, it, expect } from 'vitest';
import { execTeamWrite } from './agentRun.job';

const RUN = { id: 'run-1', ownerId: 'owner-1', workspaceId: 'ws-1' };

function fakeDb(seed: { members?: unknown[]; pantry?: unknown[] }) {
  const inserts: unknown[] = [];
  const d = {
    select: () => ({
      from: (table: { _: { name: string } } | unknown) => {
        const name = (table as { _?: { name?: string } })?._?.name ?? '';
        const rows = name.includes('workspace_members') ? seed.members ?? [] : name.includes('pantry_items') ? seed.pantry ?? [] : [];
        const p = Promise.resolve(rows) as Promise<unknown[]> & { where: () => Promise<unknown[]> };
        p.where = async () => rows;
        return { where: p.where };
      },
    }),
    insert: () => ({ values: async (v: unknown) => { inserts.push(v); return []; } }),
  };
  return { d: d as never, inserts };
}

// Drizzle table objects expose their SQL name via getTableName on the symbol;
// the fake db above only needs a stable marker, so match on the object identity.
import * as schema from '@choply/db';
const marker = (table: unknown) =>
  table === schema.workspaceMembers ? 'workspace_members' : table === schema.pantryItems ? 'pantry_items' : 'other';

describe('execTeamWrite ownership pins', () => {
  it('rejects a task assignee who is not a member of the run workspace', async () => {
    const db = {
      select: () => ({
        from: (table: unknown) => ({
          where: async () => (marker(table) === 'workspace_members' ? [] : []),
        }),
      }),
      insert: () => ({ values: async () => { throw new Error('must not write'); } }),
    };
    const r = await execTeamWrite(db as never, RUN, 'team.assignTask', { assigneeId: 'stranger', label: 'prep' });
    expect(r.detail).toContain('rejected');
    expect(r.detail).not.toContain('assigned');
  });

  it('rejects wastage for a pantry item owned by someone else', async () => {
    const db = {
      select: () => ({
        from: (table: unknown) => ({
          where: async () =>
            marker(table) === 'pantry_items'
              ? [{ id: 'item-1', ownerId: 'someone-else', workspaceId: 'other-ws' }]
              : [],
        }),
      }),
      insert: () => ({ values: async () => { throw new Error('must not write'); } }),
    };
    const r = await execTeamWrite(db as never, RUN, 'team.logWastage', { pantryItemId: 'item-1', quantity: 2 });
    expect(r.detail).toContain('rejected');
  });

  it('allows wastage for the owner’s own pantry item', async () => {
    let written: unknown = null;
    const db = {
      select: () => ({
        from: (table: unknown) => ({
          where: async () =>
            marker(table) === 'pantry_items'
              ? [{ id: 'item-1', ownerId: RUN.ownerId, workspaceId: null }]
              : [],
        }),
      }),
      insert: () => ({ values: async (v: unknown) => { written = v; return []; } }),
    };
    const r = await execTeamWrite(db as never, RUN, 'team.logWastage', { pantryItemId: 'item-1', quantity: 2 });
    expect(r.detail).toContain('wastage');
    expect(written).toMatchObject({ pantryItemId: 'item-1' });
  });
});
