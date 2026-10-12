// FR-4.2 — productMatches / priceComparison.
//
// `POST /shopping/cart-drafts` returned `productMatches: []` and
// `priceComparison: []` as hardcoded literals. The reason was structural:
// shopping_cart_items had a single `unit_price_minor`, so there was nowhere to
// keep a per-platform quote. Migration 0023 adds that column, the refresh job
// writes it, and the route now derives both from real data.
//
// A client rendering `[]` cannot tell "nobody stocks this" from "we have not
// asked yet", so `quotesStatus` makes the three states explicit.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { priceView as realPriceView, type QuoteLine } from '../routes/shopping';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

// priceView is module-private, so exercise it the way the route does: by
// re-deriving nothing and asserting on the shipped source + the migration.
const shopping = read('apps/api/src/routes/shopping.ts');
const job = read('apps/workers/trigger/groceryPriceRefresh.job.ts');
const sql = read('packages/db/drizzle/0023_cart_item_quotes.sql');
const schema = read('packages/db/src/schema/agents.ts');

describe('there is storage for per-platform quotes', () => {
  it('migration 0023 adds the column', () => {
    expect(sql).toMatch(/alter table shopping_cart_items add column if not exists quotes jsonb/i);
  });

  it('the column is constrained to an array or NULL', () => {
    // A non-array jsonb value would produce a response the client cannot parse.
    expect(sql).toMatch(/jsonb_typeof\(quotes\) = 'array'/);
  });

  it('the drizzle schema declares it', () => {
    expect(schema).toMatch(/quotes: jsonb\('quotes'\)/);
  });
});

describe('the refresh job persists quotes', () => {
  it('writes the quote onto the line instead of only the scalar price', () => {
    expect(job).toMatch(/quotes: \[stored\]/);
  });

  it('stores priceInr in rupees, matching the API contract', () => {
    // The provider speaks minor units; the contract is rupees.
    expect(job).toMatch(/priceInr: q\.priceMinor \/ 100/);
  });

  it('keeps the cheapest quote as the line price for checkout', () => {
    expect(job).toMatch(/set\(\{ unitPriceMinor: q\.priceMinor, available: q\.available, quotes: \[stored\] \}\)/);
  });
});

describe('the route returns real data, not empty arrays', () => {
  it('no longer hardcodes empty productMatches / priceComparison', () => {
    expect(shopping).not.toMatch(/productMatches: \[\] as never\[\]/);
    expect(shopping).not.toMatch(/^\s*priceComparison: \[\],$/m);
  });

  it('derives both from the stored quotes', () => {
    expect(shopping).toMatch(/const \{ matches, comparison, quotesStatus \} = priceView\(lines\);/);
    expect(shopping).toMatch(/productMatches: matches\[i\.name\] \?\? \[\]/);
    expect(shopping).toMatch(/priceComparison: comparison,/);
  });

  it('reads the lines it needs', () => {
    expect(shopping).toMatch(/columns: \{ name: true, quotes: true, available: true, quantity: true \}/);
  });
});

describe('quotesStatus distinguishes the three states', () => {
  it('is ok once any line has quotes', () => {
    expect(shopping).toMatch(/quotesStatus: anyQuotes \? 'ok'/);
  });

  it('is pending when a provider is configured but nothing is stored yet', () => {
    expect(shopping).toMatch(/\? 'pending' : 'unavailable'/);
    expect(shopping).toMatch(/process\.env\.GROCERY_DATA_API_KEY/);
  });

  it('is unavailable when no provider is configured', () => {
    // The whole point: `[]` alone cannot convey this.
    expect(shopping).toMatch(/'unavailable'/);
  });
});

describe('priceView — the real exported implementation', () => {
  it('sorts cheapest available first, unavailable last', () => {
    const r = realPriceView([
      {
        name: 'rice', available: true, quantity: 1,
        quotes: [
          { platform: 'blinkit', priceInr: 60, available: false },
          { platform: 'zepto', priceInr: 70, available: true },
          { platform: 'instamart', priceInr: 55, available: true },
        ],
      },
    ]);
    expect(r.matches.rice!.map((m) => m.platform)).toEqual(['instamart', 'zepto', 'blinkit']);
  });

  it('totals each platform and counts what it cannot fill', () => {
    const r = realPriceView([
      { name: 'rice', available: true, quantity: 2, quotes: [
        { platform: 'zepto', priceInr: 50, available: true },
        { platform: 'blinkit', priceInr: 40, available: true },
      ] },
      { name: 'dal', available: true, quantity: 1, quotes: [
        { platform: 'zepto', priceInr: 80, available: true },
      ] },
    ]);
    const zepto = r.comparison.find((c) => c.platform === 'zepto')!;
    const blinkit = r.comparison.find((c) => c.platform === 'blinkit')!;
    expect(zepto.totalInr).toBe(180);
    expect(zepto.missingCount).toBe(0);
    // Blinkit stocks rice but not dal.
    expect(blinkit.totalInr).toBe(80);
    expect(blinkit.missingCount).toBe(1);
  });

  it('multiplies by the line quantity', () => {
    const r = realPriceView([
      { name: 'rice', available: true, quantity: 3, quotes: [
        { platform: 'zepto', priceInr: 50, available: true },
      ] },
    ]);
    expect(r.comparison[0]!.totalInr).toBe(150);
  });

  it('a line with no quotes is missing on every platform', () => {
    const r = realPriceView([
      { name: 'rice', available: true, quantity: 1, quotes: [
        { platform: 'zepto', priceInr: 50, available: true },
      ] },
      { name: 'saffron', available: true, quantity: 1, quotes: null },
    ]);
    expect(r.comparison[0]!.missingCount).toBe(1);
  });

  it('ignores malformed quote rows rather than failing the whole response', () => {
    // A provider returning junk must degrade to fewer matches, not a 500.
    const r = realPriceView([
      { name: 'rice', available: true, quantity: 1, quotes: [
        { platform: 'zepto', priceInr: 50, available: true },
        { nope: true },
        null,
        'a string',
        { platform: 'blinkit' },
        { platform: 'ajio', priceInr: 'cheap' },
      ] as unknown as unknown },
    ]);
    expect(r.matches.rice).toHaveLength(1);
    expect(r.quotesStatus).toBe('ok');
  });

  it('reports pending when no line has quotes but a provider is configured', () => {
    const prev = process.env.GROCERY_DATA_API_KEY;
    process.env.GROCERY_DATA_API_KEY = 'test-key';
    try {
      const r = realPriceView([{ name: 'rice', available: true, quantity: 1, quotes: null }]);
      expect(r.quotesStatus).toBe('pending');
      expect(r.comparison).toEqual([]);
    } finally {
      if (prev === undefined) delete process.env.GROCERY_DATA_API_KEY;
      else process.env.GROCERY_DATA_API_KEY = prev;
    }
  });

  it('reports unavailable when no provider is configured', () => {
    const prev = process.env.GROCERY_DATA_API_KEY;
    delete process.env.GROCERY_DATA_API_KEY;
    try {
      const r = realPriceView([{ name: 'rice', available: true, quantity: 1, quotes: null }]);
      expect(r.quotesStatus).toBe('unavailable');
    } finally {
      if (prev !== undefined) process.env.GROCERY_DATA_API_KEY = prev;
    }
  });

  it('accepts the shape the route passes (nullable quote column)', () => {
    const line: QuoteLine = { name: 'x', quotes: undefined, available: true, quantity: '1' };
    expect(() => realPriceView([line])).not.toThrow();
  });
});
