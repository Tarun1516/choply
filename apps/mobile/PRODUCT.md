# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

Choply ships as one Expo app to iOS and Android. The visual world is shared (it
is derived from a single 402×874 iPhone frame), so the design language does not
fork per OS; only the platform affordances do (system back gesture, share sheet,
notifications, audio session).

## Stack

Existing codebase, confirmed from the repo — not a greenfield decision:

- `apps/mobile` — Expo SDK 57, React Native 0.86, Expo Router 57, TypeScript.
- Styling: StyleSheet objects fed by a semantic theme provider
  (`lib/theme/ThemeProvider.tsx`), not utility classes, so every screen reads
  values by role (`theme.text`) and never by hex.
- Motion: `react-native-reanimated` 4 + `react-native-worklets`, with
  `react-native-gesture-handler` and `expo-haptics`.
- Data: `apps/api` (Fastify) over `packages/db` (Postgres + Drizzle), shared
  schemas in `packages/shared`.

## Users

Home cooks who cook several times a week and keep their own recipe collection.
They are in one of three situations:

1. **Planning** — at a table or on a sofa, deciding what to eat this week.
2. **Shopping** — in a shop, phone in one hand, checking what the pantry lacks.
3. **Cooking** — at the hob, hands wet or busy, needing the next step without
   touching the screen.

The job: turn the recipes they already have (saved from the web, written by
hand, dictated by voice) into meals they actually cook, without losing track of
what is in the kitchen.

## Product Purpose

A personal recipe tracker that closes the loop from *saving* a recipe to
*cooking* it: capture from nearly any source, keep the pantry honest, plan the
week, then cook with a hands-free partner. Success is a cook who stops
re-searching for a recipe they already saved, and throws less food away.

## Positioning

The loop is the product. Most recipe apps are a nicer web bookmark: they save
and search. Choply connects the saved recipe to stock you actually have
(pantry), to a slot in the week (calendar), and to a live session that reads the
steps aloud — so the same data answers "what can I cook tonight", "what do I
need to buy", and "what do I do next" without the cook re-entering anything.

## Operating Context

- Capture sources that matter: web links, voice notes (transcribed), manual
  entry, and community channels.
- Units are regional and must be shown in the cook's system (metric/imperial),
  with quantities scaling when servings change.
- The kitchen is loud, and hands-free is not optional; audio cues and a large
  timer matter more than density.
- The app is used offline in shops and kitchens; cached reads are a feature.
- Money: unit costs, savings per meal, and a streak live beside the recipes.

## Capabilities and Constraints

Confirmed by the codebase and preserved in this work:

- Screens: home, library (search/filter/folders/bulk), pantry (stock, quality,
  expiry), calendar (month/week/day), community channels + creators, AI
  discovery chat with citations, recipe detail/edit/voice/share, cooking
  partner session, savings, cooking IQ, and ~15 settings/utility screens.
- AI surfaces are chat-shaped, streaming, and cite their sources.
- Vault-encrypted recipes exist; a recipe may legitimately have no cover image.
- Terminology is fixed and product-specific: pantry, cooking partner, cooking
  IQ, streak, savings, channels.
- Constraint from this round: **warm paper plus one colour family per job** —
  ember for the action, teal for information, sage for confirmation, ochre for
  caution, on a neutral ramp warmed by ~12° of hue. Chosen by the owner after
  v3's strict monochrome proved unreadable in dark mode.

## Brand Commitments

- **The base file is `iPhone 17.svg`** (repo root). Its geometry, hairline,
  material and shadow are the visual authority, and its five dock glyphs are
  rendered verbatim — the navigation bar is the artwork, not a redrawing.
  DESIGN.md v4 records the exact numbers.
- **Four colour jobs, never more.** Ember `#DB1A1A` (action), teal `#2C687B`
  (information), sage `#8CC7C4` (confirmation), ochre `#8A5200` (caution) on
  warm paper. One ember plate per screen; colour never carries meaning without
  a glyph and a word; every pairing clears 4.5:1 in both themes.
- Copy is plain-spoken and second person; the app says "What's cooking?", not
  "Dashboard".

## Evidence on Hand

- Real screens and flows exist for every route listed above, backed by a live API
  and Postgres; the Playwright suite (`.e2e/browser.mjs`) drives them.
- Design authority: `apps/mobile/DESIGN.md` (v3) and
  `apps/mobile/lib/theme/tokens.ts`, both written from the SVG.
- No customer testimonials, benchmarks, press or pricing claims exist. Future
  work must not invent them.
- Cover photography is user-provided; there is no owned image library.

## Product Principles

1. **Close the loop or cut the feature.** Anything that does not help save →
   plan → shop → cook has to justify itself.
2. **The kitchen sets the constraints.** Bigger targets, fewer decisions, and
   never a gesture that requires dry hands.
3. **State as a mark.** Status is an icon plus a word — never colour alone,
   never a number the cook has to interpret.
4. **The cook's own data is the only content.** No invented recipes, no filler.
5. **Restraint is the brand.** One filled control per screen, one strong moment
   per view — and in this world, that moment is contrast, not colour.

## Accessibility & Inclusion

- WCAG AA for text (4.5:1 body, 3:1 large) and 3:1 for non-text UI, asserted by
  a static contrast test rather than by eye.
- Reduce Motion is handled in every motion primitive, not at the screen level.
- Tap targets ≥ 44pt; the dock exposes itself as a tablist to assistive tech.
- Units and language are localised; ingredient names resolve through a synced
  translation table so an English-authored recipe reads correctly in Hindi.
