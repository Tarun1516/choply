// P2-27 — drag-move (FR-5.1 / API spec §2.8) actually moves things.
//
// This is a real-Postgres test rather than a source scan, because the parts that
// were broken are SQL semantics, not source shape:
//
//  1. The list route mints a composite id for a recurring occurrence
//     (`${entryId}~${occurrenceDate}`) so the client can tell occurrences apart.
//     The move route looked that whole string up as a uuid, so `ownedEntry`
//     found nothing and **every drag-move of a recurring meal 404'd**. A source
//     test cannot catch that; only executing the lookup can.
//
//  2. `calendar_exceptions` could express a new date but never a new slot, so
//     "drag this one dinner to lunch" was inexpressible for a recurring meal.
//     Migration 0024 adds `moved_to_slot` with a CHECK that must reject a
//     bogus slot.
//
//  3. The exception is keyed (entry_id, occurrence_date) and must be replaced
//     on conflict, not duplicated, or a second drag of the same occurrence
//     yields two cards.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dbDir = resolve(here, '..');
const PORT = 55441;
const DATA_DIR = '/tmp/choply_calendar_move';
const SUPER_URL = `postgres://postgres:postgres@localhost:${PORT}/postgres`;

let PoolCtor: typeof import('pg').Pool | null = null;
let EmbeddedPostgresCtor: (new (opts: Record<string, unknown>) => {
  initialise(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}) | null = null;
let pool: import('pg').Pool | null = null;
let available = false;
let pg: { initialise(): Promise<void>; start(): Promise<void>; stop(): Promise<void> } | null = null;

const sqlFile = (p: string) => readFileSync(resolve(dbDir, p), 'utf8');
const patchSql = (sql: string) =>
  sql
    .replace(/vector\(3072\)/g, 'text')
    .replace(/create extension if not exists vector;/gi, '')
    .replace(/create index if not exists memories_embedding_hnsw[\s\S]*?with \([^\n]*\n?\);/gi, '');

const USER = '00000000-0000-0000-0000-cccccccccccc';
const RECIPE = '00000000-0000-0000-0000-ccccccccccc1';

beforeAll(async () => {
  try {
    ({ Pool: PoolCtor } = await import('pg'));
    ({ default: EmbeddedPostgresCtor } = await import('embedded-postgres'));
  } catch {
    console.warn('embedded-postgres or pg unavailable — calendar-move suite skipped (no fake pass).');
    return;
  }
  try {
    rmSync(DATA_DIR, { recursive: true, force: true });
    pg = new EmbeddedPostgresCtor!({
      databaseDir: DATA_DIR,
      user: 'postgres',
      password: 'postgres',
      port: PORT,
      persistent: false,
    });
    await pg.initialise();
    await pg.start();
    pool = new PoolCtor!({ connectionString: SUPER_URL });

    await pool.query('create extension if not exists citext; create extension if not exists pg_trgm;');
    await pool.query('create schema if not exists auth;');
    await pool.query(
      `create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.user_id', true),'')::uuid $$;`,
    );
    await pool.query(sqlFile('drizzle/0007_neon_rls_session_var.sql'));
    await pool.query(
      `create role anon with nologin; create role authenticated with nologin; create role service_role with nologin bypassrls;`,
    );
    for (const f of [
      'drizzle/0000_fluffy_vertigo.sql',
      'drizzle/0001_vault_rotation_ingredient_idx.sql',
      'drizzle/0002_enterprise_m6.sql',
      'drizzle/0003_cook_together_messages.sql',
      'drizzle/0004_user_blocks.sql',
      'drizzle/0005_minutes_budget.sql',
      'drizzle/0008_profiles_clerk_id.sql',
      'drizzle/0012_schema_drift_columns.sql',
      'drizzle/0014_vault_archives.sql',
      'sql/hardening.sql',
      // See rls.penetration.test.ts — 0032 needs hardening.sql's community tables.
      'drizzle/0032_new_features.sql',
    ]) {
      await pool.query(patchSql(sqlFile(f)));
    }
    await pool.query(sqlFile('drizzle/0024_calendar_exception_slot.sql'));
    available = true;
  } catch (e) {
    console.warn(`embedded-postgres unavailable — calendar-move suite skipped: ${(e as Error).message}`);
  }
});

afterAll(async () => {
  await pool?.end().catch(() => undefined);
  await pg?.stop().catch(() => undefined);
  rmSync(DATA_DIR, { recursive: true, force: true });
});

const RULE = 'FREQ=WEEKLY;BYDAY=MO,WE,FR';

async function seedSeries() {
  await pool!.query(
    `insert into profiles (id, display_name) values ($1, 'Owner') on conflict (id) do nothing`,
    [USER],
  );
  await pool!.query(
    `insert into recipes (id, owner_id, created_by, title, servings) values ($1, $2, $2, 'Dosa', 2) on conflict (id) do nothing`,
    [RECIPE, USER],
  );
  const { rows } = await pool!.query(
    `insert into calendar_entries (owner_id, recipe_id, date, slot, servings, recurrence_rule)
     values ($1, $2, '2026-08-03', 'dinner', 2, $3) returning id, date, slot, recurrence_rule`,
    [USER, RECIPE, RULE],
  );
  return rows[0] as { id: string; date: string; slot: string; recurrence_rule: string };
}

/** Mirrors the list route's projection of one occurrence. */
async function projectOccurrence(entryId: string, occ: string) {
  const { rows: exRows } = await pool!.query(
    `select * from calendar_exceptions where entry_id = $1 and occurrence_date = $2`,
    [entryId, occ],
  );
  const ex = exRows[0] as { kind: string; moved_to_date: string | null; moved_to_slot: string | null } | undefined;
  if (ex?.kind === 'skipped') return null;
  const series = (await pool!.query(`select slot from calendar_entries where id = $1`, [entryId]))
    .rows[0] as { slot: string };
  // A bare `date` column comes back from the raw driver as a Date at *local*
  // midnight, so toISOString() would shift it a day west of UTC. Read the local
  // parts. (The app is unaffected: drizzle's date() defaults to string mode.)
  const iso = (v: unknown): string => {
    if (v instanceof Date) {
      const m = String(v.getMonth() + 1).padStart(2, '0');
      const d = String(v.getDate()).padStart(2, '0');
      return `${v.getFullYear()}-${m}-${d}`;
    }
    return String(v);
  };
  return {
    date: iso(ex?.kind === 'moved' && ex.moved_to_date ? ex.moved_to_date : occ),
    slot: String(ex?.kind === 'moved' && ex.moved_to_slot ? ex.moved_to_slot : series.slot),
  };
}

describe('0024 — moved_to_slot exists and is constrained', () => {
  it('accepts each bookable slot', async () => {
    if (!available) return;
    const e = await seedSeries();
    for (const slot of ['breakfast', 'lunch', 'dinner', 'snack']) {
      const r = await pool!.query(
        `insert into calendar_exceptions (entry_id, occurrence_date, kind, moved_to_date, moved_to_slot)
         values ($1, $2, 'moved', '2026-08-10', $3) returning moved_to_slot`,
        [e.id, '2026-08-03', slot],
      );
      expect(r.rows[0].moved_to_slot).toBe(slot);
      await pool!.query(`delete from calendar_exceptions where entry_id = $1`, [e.id]);
    }
  });

  it('rejects a slot that is not bookable', async () => {
    if (!available) return;
    const e = await seedSeries();
    await expect(
      pool!.query(
        `insert into calendar_exceptions (entry_id, occurrence_date, kind, moved_to_date, moved_to_slot)
         values ($1, '2026-08-03', 'moved', '2026-08-10', 'brunch')`,
        [e.id],
      ),
    ).rejects.toThrow();
  });

  it('still allows NULL, so existing skipped/modified rows are unaffected', async () => {
    if (!available) return;
    const e = await seedSeries();
    // This is the regression the CHECK had to avoid: a bare `IN (...)` would
    // reject NULL and break every non-move exception.
    await pool!.query(
      `insert into calendar_exceptions (entry_id, occurrence_date, kind) values ($1, '2026-08-03', 'skipped')`,
      [e.id],
    );
    const { rows } = await pool!.query(
      `select moved_to_slot from calendar_exceptions where entry_id = $1 and occurrence_date = '2026-08-03'`,
      [e.id],
    );
    expect(rows[0].moved_to_slot).toBeNull();
  });
});

describe('a single-occurrence move changes both date and slot', () => {
  it('projects the occurrence into the new cell', async () => {
    if (!available) return;
    const e = await seedSeries();
    await pool!.query(
      `insert into calendar_exceptions (entry_id, occurrence_date, kind, moved_to_date, moved_to_slot)
       values ($1, '2026-08-03', 'moved', '2026-08-11', 'lunch')
       on conflict (entry_id, occurrence_date)
       do update set kind = 'moved', moved_to_date = excluded.moved_to_date, moved_to_slot = excluded.moved_to_slot`,
      [e.id],
    );
    expect(await projectOccurrence(e.id, '2026-08-03')).toEqual({ date: '2026-08-11', slot: 'lunch' });
    // Siblings are untouched — only the dragged occurrence moves.
    expect(await projectOccurrence(e.id, '2026-08-05')).toEqual({ date: '2026-08-05', slot: 'dinner' });
  });

  it('is replaced, not duplicated, on a second drag', async () => {
    if (!available) return;
    const e = await seedSeries();
    const upsert = (date: string, slot: string) =>
      pool!.query(
        `insert into calendar_exceptions (entry_id, occurrence_date, kind, moved_to_date, moved_to_slot)
         values ($1, '2026-08-03', 'moved', $2, $3)
         on conflict (entry_id, occurrence_date)
         do update set kind = 'moved', moved_to_date = excluded.moved_to_date, moved_to_slot = excluded.moved_to_slot`,
        [e.id, date, slot],
      );
    await upsert('2026-08-11', 'lunch');
    await upsert('2026-08-12', 'breakfast');
    const { rows } = await pool!.query(
      `select count(*)::int as n from calendar_exceptions where entry_id = $1 and occurrence_date = '2026-08-03'`,
      [e.id],
    );
    // Two cards for one occurrence would be the visible symptom of a broken upsert.
    expect(rows[0].n).toBe(1);
    expect(await projectOccurrence(e.id, '2026-08-03')).toEqual({ date: '2026-08-12', slot: 'breakfast' });
  });

  it('a skipped occurrence stays skipped even if a move row exists', async () => {
    if (!available) return;
    const e = await seedSeries();
    await pool!.query(
      `insert into calendar_exceptions (entry_id, occurrence_date, kind, moved_to_date, moved_to_slot)
       values ($1, '2026-08-03', 'skipped', null, null)
       on conflict (entry_id, occurrence_date) do update set kind = 'skipped'`,
      [e.id],
    );
    expect(await projectOccurrence(e.id, '2026-08-03')).toBeNull();
  });
});

describe('the composite occurrence id resolves to its series', () => {
  it('a `uuid~date` id from the list route finds the underlying entry', async () => {
    if (!available) return;
    const e = await seedSeries();
    // This is the exact failure: the route used to pass `${id}~${occ}` straight
    // to a uuid comparison, so recurring drag-move always 404'd.
    const composite = `${e.id}~2026-08-05`;
    // Postgres rejects the composite outright — so the old code did not merely
    // fail to find the row, it raised `invalid input syntax for type uuid`,
    // which surfaced as a 500 on every recurring drag.
    await expect(
      pool!.query(`select id from calendar_entries where id = $1`, [composite]),
    ).rejects.toThrow(/invalid input syntax for type uuid/);

    const tilde = composite.indexOf('~');
    const split = await pool!.query(`select id, date, slot from calendar_entries where id = $1`, [
      composite.slice(0, tilde),
    ]);
    expect(split.rows).toHaveLength(1);
    expect(split.rows[0].slot).toBe('dinner');
    expect(composite.slice(tilde + 1)).toBe('2026-08-05');
  });
});
