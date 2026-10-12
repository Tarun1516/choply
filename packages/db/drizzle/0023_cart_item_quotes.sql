-- 0023_cart_item_quotes.sql
--
-- FR-4.2 — product matches and price comparison.
--
-- `POST /shopping/cart-drafts` returned `productMatches: []` and
-- `priceComparison: []` as hardcoded literals. The reason was structural, not an
-- oversight: `shopping_cart_items` had a single `unit_price_minor` per line, so
-- there was nowhere to record a quote from each quick-commerce platform, and
-- nothing to aggregate a per-platform comparison from.
--
-- A client rendering `[]` cannot tell "no platform carries this item" from
-- "we have not asked yet" — both look identical. This adds the storage for
-- real per-platform quotes so the response can carry actual data and an
-- explicit status instead of a misleading empty array.
--
-- Shape mirrors the API contract in packages/shared/src/types/api.ts:
--   { platform, title, priceInr, available, deepLink? }

alter table shopping_cart_items add column if not exists quotes jsonb;

-- Guard the shape. `jsonb_typeof(quotes) = 'array'` is null-safe: NULL is
-- allowed (no quotes fetched yet) and anything that is not an array of objects
-- is rejected, so a bad write cannot produce a response the client cannot parse.
alter table shopping_cart_items
  add constraint shopping_cart_items_quotes_shape_guard
  check (quotes is null or jsonb_typeof(quotes) = 'array') not valid;

comment on column shopping_cart_items.quotes is
  'Per-platform quotes for this line: [{platform,title,priceInr,available,deepLink?}]. NULL means not fetched yet.';
