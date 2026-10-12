// PowerSync driver-resolution tests — mocked SDK/driver modules prove
// real-client-preferred / stub-fallback behavior without native code.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Schema, Table, column } from '@powersync/common';
import {
  OFFLINE_SCHEMA,
  POWERSYNC_DB_FILENAME,
  SQLITE_DRIVER_SPECIFIER,
  __resetPowerSyncForTests,
  buildPowerSyncSchema,
  getPowerSync,
} from '../lib/powersync';

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => {}),
  deleteItemAsync: vi.fn(async () => {}),
}));

interface ConstructedOpts {
  schema: unknown;
  database: unknown;
}

interface ExecutedStmt {
  sql: string;
  params?: unknown[];
}

function makeFakePowerSyncModule() {
  const constructed: ConstructedOpts[] = [];
  const executed: ExecutedStmt[] = [];
  class FakePowerSyncDatabase {
    constructor(opts: ConstructedOpts) {
      constructed.push(opts);
    }
    async connect(): Promise<void> {}
    async disconnect(): Promise<void> {}
    async get<T>(sql: string, params?: unknown[]): Promise<T | null> {
      executed.push({ sql, params });
      return null;
    }
    async writeTransaction(cb: (tx: unknown) => Promise<void>): Promise<void> {
      const tx = {
        async execute(sql: string, params?: unknown[]): Promise<void> {
          executed.push({ sql, params });
        },
      };
      await cb(tx);
    }
  }
  return {
    module: { PowerSyncDatabase: FakePowerSyncDatabase, Schema, Table, column },
    constructed,
    executed,
  };
}

beforeEach(() => {
  __resetPowerSyncForTests();
});

describe('PowerSync driver wiring', () => {
  it('uses the documented quick-sqlite driver specifier + on-device filename', () => {
    expect(SQLITE_DRIVER_SPECIFIER).toBe('@journeyapps/react-native-quick-sqlite');
    expect(POWERSYNC_DB_FILENAME).toBe('choply.db');
  });

  it('builds a valid Schema covering every OFFLINE_SCHEMA table (no custom id)', () => {
    const schema = buildPowerSyncSchema({ Schema, Table, column }) as Schema;
    const json = schema.toJSON() as {
      tables: { name: string; columns: { name: string }[] }[];
    };
    expect(json.tables.map((t) => t.name).sort()).toEqual(
      OFFLINE_SCHEMA.map((t) => t.name).sort(),
    );
    for (const t of json.tables) {
      // PowerSync auto-adds the id primary key — a custom id column throws.
      expect(t.columns.map((c) => c.name)).not.toContain('id');
    }
    expect(() => schema.validate()).not.toThrow();
  });
});

describe('getPowerSync driver resolution (mocked modules)', () => {
  it('prefers the real client when the SDK + SQLite driver both load', async () => {
    const fake = makeFakePowerSyncModule();
    const client = await getPowerSync({
      loadPowerSyncModule: async () => fake.module,
      loadSQLiteDriver: async () => ({ open: () => ({}) }),
    });

    // new PowerSyncDatabase({ schema, database }) opened a real on-device DB.
    expect(fake.constructed).toHaveLength(1);
    expect(fake.constructed[0]!.database).toEqual({ dbFilename: POWERSYNC_DB_FILENAME });
    const schema = fake.constructed[0]!.schema as Schema;
    expect(typeof schema.toJSON).toBe('function');
    expect(() => schema.validate()).not.toThrow();

    // Same public API as the stub: connect/disconnect/queueWrite/flush/getCached.
    await client.connect({} as never);
    await client.queueWrite('recipes', 'insert', { id: 'r1', title: 'Soup' });
    expect(
      fake.executed.some((s) => s.sql.includes('INSERT OR REPLACE INTO "recipes"')),
    ).toBe(true);
    expect(fake.executed.some((s) => s.sql.includes('_payload'))).toBe(false);
    await expect(client.flush()).resolves.toBe(0);
    await expect(client.getCached('recipes', 'missing')).resolves.toBeNull();
    await client.disconnect();
  });

  it('still guards server-only tables on the real client', async () => {
    const fake = makeFakePowerSyncModule();
    const client = await getPowerSync({
      loadPowerSyncModule: async () => fake.module,
      loadSQLiteDriver: async () => ({}),
    });
    await expect(
      client.queueWrite('billing_events', 'insert', { id: 'b1' }),
    ).rejects.toThrow('server-only');
  });

  it('falls back to the stub when the SQLite driver is absent (Expo Go)', async () => {
    const fake = makeFakePowerSyncModule();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const client = await getPowerSync({
        loadPowerSyncModule: async () => fake.module,
        loadSQLiteDriver: async () => {
          throw new Error('Base quick-sqlite module not found');
        },
      });
      // The real DB is never opened.
      expect(fake.constructed).toHaveLength(0);
      expect(warn).toHaveBeenCalled();
      // Stub keeps the identical API: writes queue, flush is safe, reads miss.
      await expect(
        client.queueWrite('recipes', 'insert', { id: 'r1' }),
      ).resolves.toBeUndefined();
      await expect(client.flush()).resolves.toBe(0);
      await expect(client.getCached('recipes', 'r1')).resolves.toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('falls back to the stub when the PowerSync SDK module is missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const client = await getPowerSync({
        loadPowerSyncModule: async () => null,
        loadSQLiteDriver: async () => ({}),
      });
      expect(warn).toHaveBeenCalled();
      await expect(
        client.queueWrite('recipes', 'insert', { id: 'r1' }),
      ).resolves.toBeUndefined();
      await expect(client.flush()).resolves.toBe(0);
    } finally {
      warn.mockRestore();
    }
  });

  it('falls back to the stub when the DB cannot open despite both modules', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      class BrokenDatabase {
        constructor() {
          throw new Error('Could not resolve @journeyapps/react-native-quick-sqlite');
        }
      }
      const client = await getPowerSync({
        loadPowerSyncModule: async () => ({
          PowerSyncDatabase: BrokenDatabase,
          Schema,
          Table,
          column,
        }),
        loadSQLiteDriver: async () => ({}),
      });
      expect(warn).toHaveBeenCalled();
      await expect(client.flush()).resolves.toBe(0);
      await expect(client.getCached('recipes', 'r1')).resolves.toBeNull();
    } finally {
      warn.mockRestore();
    }
  });
});
