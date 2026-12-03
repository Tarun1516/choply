# Choply Mobile — Design System v4 · "Pantry Warmth"

The base file is `iPhone 17.svg`. Everything about surface, geometry, motion and
density comes from it. What changed in v4 is colour.

## The world comes from one file

The artwork is a white 402×874 canvas with one floating frosted pill: 340×60,
radius 30, a 1.36pt `#E0E0E0` hairline at 20%, a soft shadow (dy 9.08 / blur
6.81) and five glyphs inside it. Those numbers are exported verbatim as `svg`
in `lib/theme/tokens.ts` and drive the navigation bar, the top bar and level 3
of the elevation ramp. **The navigation bar is the artwork, not a redrawing of
it**: `components/DockGlyphs.tsx` carries the five glyph paths extracted from
the file, and the dock renders them inside `viewBox="30 780 340 60"`, so every
glyph lands exactly where the artwork puts it. Do not swap those glyphs for an
icon set.

## v4: warm paper with four jobs for colour

v3 was strictly monochrome. It was disciplined and it failed in practice for two
measured reasons: with no hue at all, a red/green/amber status family has to be
faked with greys, so "expiring soon" and "expired" look alike; and every
interface built from one grey ramp reads as a wireframe no matter how carefully
the values are tuned.

v4 keeps v3's structure and adds one colour family per job:

| Swatch | Value | Job | Never |
| --- | --- | --- | --- |
| Ember | `#DB1A1A` | the action: primary CTA, destructive confirm | more than one filled ember plate per screen |
| Teal | `#2C687B` | information: AI, links, secondary emphasis | as a success signal |
| Sage | `#8CC7C4` | confirmation: success, fresh, done | as text on light paper (1.78:1) |
| Ochre | `#8A5200` | caution: expiring, low stock, warning | as the primary action |

Four rules keep that from becoming a rainbow:

1. **One ember plate per screen.** Everything else is paper, a rule, or a quiet
   outline. If two things on a screen are ember, neither is the action.
2. **Colour never carries meaning alone.** Every state also carries a glyph and
   a word. This is what makes the interface survive colour blindness, sunlight,
   and a screenshot printed in black and white.
3. **Paper is warmed, not tinted.** The neutral ramp carries ~12° of hue at very
   low chroma (warm grey pencil, not pink paper).
4. **The dark stage is teal-neutral, not black**, and colours shift value for
   it: `#DB1A1A` reads 3.21:1 on a dark plate, so dark mode uses `#F2594F` for
   ember *text*. This is the specific failure that made the previous palette
   collapse at night.

## The warm neutral ramp

`ramp.n0` is paper, `ramp.n1000` is ink, and the steps are monotonic in value.
Anything text-bearing must clear 4.5:1 against the surface it sits on — the
numbers are asserted, not eyeballed: `__tests__/themeTokens.test.ts` recomputes
every real pairing in both themes on every run, composites the translucent tints
over their plate first, and fails on a hand-edited value that would be
unreadable in the field.

Measured anchors (light · dark):

- body text on plate — 18.9:1 · 14.6:1
- secondary text on plate — 6.3:1 · 7.2:1
- white on ember — 5.0:1 · 5.0:1
- teal as text on paper — 6.2:1 · 8.6:1
- teal on sage fill — 5.8:1 (that is why sage takes `#12424C`, not the teal)


## Materials

Three, and only three.

1. **Paper** — the page, carrying a fixed wash that never scrolls. The wash
   stays *below* the plates: one that reached white would erase every edge.
2. **Plate** — a white card, 1px hairline, one step of the elevation ramp.
3. **Glass** — `BlurView` + `glassFill`, for **floating chrome only** (the dock,
   the top bar, sheets). Never a content surface: text over a blur has
   unpredictable contrast, and stacking a light translucent surface on another
   collapses legibility.

## Elevation ramp

`elevation(level, theme, theme.mode)` — the only source of shadow in the app.

| Level | y / blur / opacity (light) | Used for |
|---|---|---|
| 0 | none | flush ledger rows |
| 1 | 1 / 3 / 0.05 | resting cards, tiles, section plates |
| 2 | 4 / 10 / 0.08 | the hero plate, a lifted card |
| 3 | 9.08 / 6.81 / 0.14 | the dock (the SVG's own shadow), sheets, toasts |

Dark adds +0.22 opacity: a black shadow under a black screen needs the help.
Shadows are neutral black. v2 tinted them "because the paper is warm"; a tinted
shadow in a grey world reads as a printing error.

## Type

Two faces, one voice each (`lib/theme/type.ts`):

- **Fraunces** — display, title, titleMedium. The product's voice. Display
  34/39 with −0.6 tracking; tracking tightens as size grows and stays near 0
  for body, never a single value for all sizes.
- **System face** — body, bodyLarge, caption, captionStrong, overline, timer,
  subtitle. Everything read at length, at 16–17pt in the kitchen.

Tabular figures wherever numbers change or align. Uppercase is a size-and-tracking
decision for one small date line, never a hierarchy device above a heading.

## Motion

Tokens in `lib/motion/tokens.ts`; components in `lib/motion/`.

The house spring is Apple's designer-facing pair — **response** (how fast it
reaches target) and **damping ratio** (overshoot):

- Settle: damping `1.0`, response `0.3–0.4` — the default for anything that
  just arrives.
- Snap: damping `0.8`, response `0.3` — sheets, the segmented pill, a flick.

Feedback lives on touch-**down**, at ≤120ms; a press that waits for release
feels dead. Motion components read `useReducedMotion()` and land on the finished
state immediately — `AnimatedNumber` renders its final value rather than ticking.

Apple's other laws that this app follows: animate from the *presentation* value
so a reversal never jumps; keep one authored moment per screen rather than one
identical entrance on every section; and let the exit follow the entrance path.

Reanimated 4 defaults spring `mass` to 4 — pin `mass: 1` when porting a
stiffness/damping pair from a web library or the spring reads as molasses.

## Data visualization

`components/charts/` — `AreaChart`, `RingGauge`, `StreakStrip`, geometry from
`lib/charts/geometry.ts` (monotone cubic, no overshoot).

- One decorative layer per chart: grid **or** background, never both.
- The series colour is a **theme token** passed by the caller, never a literal.
- Grid: 1px dashed `4,4` at `theme.border`; labels 12px tabular, muted.
- Area fill fades 0.4 → 0; the line stays 2px solid on top of it.
- Rings are one `Circle` with an animated `strokeDashoffset`.
- Gradient and clip ids are per-instance (`useId`) — SVG ids are
  document-global and two charts on one screen would otherwise collide.
- Every chart carries an `accessibilityLabel`; a ring is also a `progressbar`.

In monochrome a chart's series must separate from its grid by **value**, so the
stroke is `theme.ink` and the grid is the hairline two steps lighter. A chart
whose series is `theme.border` is a chart with no line.

## Components

`Button` (eight variants, hierarchy **fill → rule → quiet**; exactly one ember
plate per screen), `Card` (`level` 0–3), `Chip`/`Tag` (34pt visual, 44pt touch
via slop), `SegmentedControl` (spring pill, cross-fading labels), `Input`,
`AppText`, `EmptyState` (haloed mark, rises into place), `Skeleton`,
`ChoplyTopBar` (glass, 44×44 targets), `FloatingDock` (the artwork's 340×60
frosted pill and its five verbatim glyphs), `Screen`, `SectionHeader`,
`StatusPill` (value-ranked: `bad` is the filled ember pill, `ok` a sage wash),
`Meta`, `IconButton`, `ProfileAvatar` (provider photo, initials fallback).

**Icons:** one family — Phosphor, via `components/Icon.tsx` — with weight
tracking optical size (14pt `fill`/`regular`, 24pt+ `bold`), and five legal
sizes (14/18/20/24/32). The navigation bar is the sole exception: its glyphs are
the artwork's paths, not an icon set.

## Accessibility floors

- Body and secondary text ≥ 4.5:1; large text ≥ 3:1; non-text UI ≥ 3:1.
- Plate vs page ≥ 1.05:1 and hairline vs plate ≥ 1.1:1, asserted in both themes.
- Tap targets ≥ 44pt; the dock is a `tablist` of `tab`s with
  `accessibilityState.selected`; icon-only controls carry a label.
- No state is colour-only: every state carries a glyph and a word as well, so
  the interface still reads for a colourblind user and in black-and-white print.

## Anti-goals

**Superseded worlds:** *any* hex outside the four sanctioned families, and
specifically v1's saffron and espresso, v2's indigo/violet, and v3's pure greys.
A brand hex from an earlier world reaching a screen is a bug; a test fails on
every known one, and a second test fails if a fifth accent family appears.

**Craft bans:**

- No kicker or eyebrow above a heading. The heading carries its own weight.
- No gradient text; emphasis is weight or size.
- No nested cards; a card inside a card is always wrong.
- No one-sided "left bar" border on a rounded box.
- No glass as a content surface, and no glass as decoration.
- No hard offset (zero-blur) shadows outside a neobrutalist world.
- No emoji or Unicode glyph standing in for an icon.
- No hardcoded hex in a screen. Everything comes from `theme.*`.
- No light/dark picked by category — it is picked by the use scene.
- No chart without an accessibility label, and no two charts sharing an SVG id.
