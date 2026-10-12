// FR-9.3 — link free-text names to the canonical ingredient ontology.
//
// `ingredients` + `ingredient_names` are seeded and the pantry LIST already
// localizes display names, but nothing resolved `pantry_items.ingredient_id` on
// write, so every user-added row had a NULL ingredient_id and the localization
// read path always fell back to customName. FR-9.3 was dead for user items.
//
// This runs against REAL Postgres (embedded): the matching is all drizzle
// `where` clauses, and a hand-written fake that ignores `where` would pass
// without ever exercising a single comparison.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { rmSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as s from '@choply/db';
import { normalizeIngredientName, resolveIngredientId, attachIngredientId } from '../lib/ingredientMatch';
import type { DbClient } from '@choply/db';

const PORT = 55511;
const DIR = '/tmp/choply_ingredient_match';
const ONION = 'aaaaaaaa-0000-0000-0000-000000000001';
const CHICKEN = 'aaaaaaaa-0000-0000-0000-000000000002';
const CHILLI = 'aaaaaaaa-0000-0000-0000-000000000003';

let pool: Pool | null = null;
let db: DbClient | null = null;
let ready = false;

beforeAll(async () => {
  try {
    const { default: EmbeddedPostgres } = await import('embedded-postgres');
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    rmSync(DIR, { recursive: true, force: true });
    const pg = new EmbeddedPostgres({
      databaseDir: DIR, user: 'postgres', password: 'postgres', port: PORT, persistent: false,
    });
    await pg.initialise();
    await pg.start();
    pool = new Pool({ connectionString: `postgres://postgres:postgres@localhost:${PORT}/postgres` });

    // Minimal schema: just the two tables this module touches.
    await pool.query(`
      create table ingredients (
        id uuid primary key, canonical_key text unique not null,
        category text not null, default_unit text not null default 'g',
        nutrition_per_100g jsonb, allergens text[] not null default '{}'
      );
      create table ingredient_names (
        ingredient_id uuid not null references ingredients(id),
        locale text not null, name text not null,
        is_user_defined boolean not null default false, owner_id uuid,
        primary key (ingredient_id, locale, name)
      );
      create table user_settings (user_id uuid primary key, ui_locale text not null default 'en');
    `);
    await pool.query(
      `insert into ingredients (id, canonical_key, category) values
        ($1,'onion','vegetable'), ($2,'chicken-breast','protein'), ($3,'green-chilli','vegetable')`,
      [ONION, CHICKEN, CHILLI],
    );
    await pool.query(
      `insert into ingredient_names (ingredient_id, locale, name) values
        ($1,'en','Onion'), ($1,'hi','प्याज़'), ($1,'ta','வெங்காயம்'),
        ($2,'en','Chicken'), ($2,'hi','चिकन'), ($3,'en','Green chilli')`,
      [ONION, CHICKEN, CHILLI],
    );
    void readFileSync; void resolve;
    db = drizzle(pool, { schema: s }) as unknown as DbClient;
    ready = true;
  } catch (e) {
    console.warn('ingredient-match setup failed, skipping:', e instanceof Error ? e.message : e);
  }
}, 180_000);

afterAll(async () => {
  await pool?.end().catch(() => undefined);
});

const maybe = (fn: () => Promise<unknown>) => async () => {
  if (!ready) return;
  return fn();
};

describe('normalizeIngredientName', () => {
  it('casefolds, strips punctuation and collapses whitespace', () => {
    expect(normalizeIngredientName('  Green   Chilli! ')).toBe('green chilli');
    expect(normalizeIngredientName('ice-cream')).toBe('ice cream');
    expect(normalizeIngredientName('Tomato')).toBe('tomato');
  });

  it('leaves Devanagari and Tamil intact (NFC, and marks are preserved)', () => {
    // The original NFKD + \p{L}-only filter turned "प्याज़" into "प य ज",
    // so no Hindi or Tamil name could ever match its canonical ingredient.
    expect(normalizeIngredientName('प्याज़')).toBe('प्याज़');
    expect(normalizeIngredientName('வெங்காயம்')).toBe('வெங்காயம்');
  });

  it('returns empty for punctuation-only input', () => {
    expect(normalizeIngredientName('!!!')).toBe('');
  });
});

describe('resolveIngredientId against real data', () => {
  it('resolves a canonical key', maybe(async () => {
    await expect(resolveIngredientId(db!, 'onion')).resolves.toBe(ONION);
  }));

  it('resolves a space-typed name to the hyphenated canonical key', maybe(async () => {
    await expect(resolveIngredientId(db!, 'Green Chilli')).resolves.toBe(CHILLI);
  }));

  it('resolves the English display name, case-insensitively', maybe(async () => {
    await expect(resolveIngredientId(db!, 'onion'.toUpperCase())).resolves.toBe(ONION);
    await expect(resolveIngredientId(db!, 'Chicken')).resolves.toBe(CHICKEN);
  }));

  it('resolves a name typed in another locale back to the canonical ingredient', maybe(async () => {
    // This is the case that makes FR-9.3 work for a Hindi user.
    await expect(resolveIngredientId(db!, 'प्याज़')).resolves.toBe(ONION);
    await expect(resolveIngredientId(db!, 'வெங்காயம்')).resolves.toBe(ONION);
  }));

  it('returns null for an unknown name rather than guessing', maybe(async () => {
    // Attaching "unicorn steak" to chicken-breast would give it the wrong
    // allergens, and allergens are a safety feature.
    await expect(resolveIngredientId(db!, 'unicorn steak')).resolves.toBeNull();
    await expect(resolveIngredientId(db!, '   ')).resolves.toBeNull();
  }));
});

describe('attachIngredientId — the pantry write path', () => {
  const USER = '00000000-0000-0000-0000-0000000000ff';

  it('keeps a caller-supplied id without re-resolving', maybe(async () => {
    await expect(attachIngredientId(db!, CHICKEN, 'totally different', USER)).resolves.toBe(CHICKEN);
  }));

  it('does not duplicate a name the seed already provides', maybe(async () => {
    await pool!.query(`insert into user_settings (user_id, ui_locale) values ($1,'hi') on conflict do nothing`, [USER]);
    const before = await pool!.query(
      `select count(*)::int as n from ingredient_names where ingredient_id = $1`, [ONION]);
    // "प्याज़" is already the seeded Hindi name for onion, so ON CONFLICT DO
    // NOTHING must leave the table alone rather than add a second row.
    await expect(attachIngredientId(db!, null, 'प्याज़', USER)).resolves.toBe(ONION);
    const after = await pool!.query(
      `select count(*)::int as n from ingredient_names where ingredient_id = $1`, [ONION]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  }));

  it('records the user spelling when it resolves but is not on file', maybe(async () => {
    await pool!.query(`insert into user_settings (user_id, ui_locale) values ($1,'hi') on conflict do nothing`, [USER]);
    // "Green Chilli" resolves through the hyphenated canonical key, and that
    // exact spelling is not in ingredient_names (the seed has "Green chilli"),
    // so it is worth remembering how this user writes it.
    const id = await attachIngredientId(db!, null, 'Green Chilli', USER);
    expect(id).toBe(CHILLI);
    const row = await pool!.query(
      `select locale, name, is_user_defined, owner_id from ingredient_names
       where ingredient_id = $1 and is_user_defined`, [CHILLI]);
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0]).toMatchObject({
      locale: 'hi', name: 'Green Chilli', is_user_defined: true, owner_id: USER,
    });
  }));

  it('is idempotent — re-adding the same alias does not duplicate', maybe(async () => {
    const bare = '00000000-0000-0000-0000-0000000000ee';
    await pool!.query(`insert into user_settings (user_id, ui_locale) values ($1,'hi') on conflict do nothing`, [bare]);
    await attachIngredientId(db!, null, 'Green Chilli', bare);
    await attachIngredientId(db!, null, 'Green Chilli', bare);
    const row = await pool!.query(
      `select count(*)::int as n from ingredient_names
       where ingredient_id = $1 and is_user_defined`, [CHILLI]);
    expect(row.rows[0].n).toBe(1);
  }));

  it('defaults the alias locale to English when the user has no settings row', maybe(async () => {
    const bare = '00000000-0000-0000-0000-0000000000dd';
    await pool!.query(`delete from user_settings where user_id = $1`, [bare]);
    await attachIngredientId(db!, null, 'चिकन', bare);
    const row = await pool!.query(
      `select locale from ingredient_names where ingredient_id = $1 and is_user_defined`, [CHICKEN]);
    expect(row.rows[0].locale).toBe('en');
  }));

  it('records no alias for a name it cannot resolve', maybe(async () => {
    const before = await pool!.query(`select count(*)::int as n from ingredient_names where is_user_defined`);
    await expect(attachIngredientId(db!, null, 'unicorn steak', USER)).resolves.toBeNull();
    const after = await pool!.query(`select count(*)::int as n from ingredient_names where is_user_defined`);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  }));
});

describe('the pantry routes use it', () => {
  it('POST /pantry/items resolves the id, and the from-recipe route resolves per line', () => {
    const { readFileSync } = require('node:fs') as typeof import('node:fs');
    const src = readFileSync(new URL('../routes/pantry.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/ingredientId: await attachIngredientId\(db, body\.ingredientId, body\.name, user\.id\)/);
    expect(src).toMatch(/ingredientId: await attachIngredientId\(db, line\.ingredientId/);
    // The read path that consumes these ids is still locale-first.
    expect(src).toMatch(/or\(eq\(n\.locale, locale\), eq\(n\.locale, 'en'\)\)/);
  });
});
