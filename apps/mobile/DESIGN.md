# Choply Mobile — Design System

Visual world: **The Cook's Ledger**. A pinned aesthetic derived from `iPhone 17.svg` and `.impeccable/design.json`. This replaces the green/purple "fresh-kitchen v5" world in `packages/config` for the mobile app; the SVG's ink chrome and glass pills are the base.

## Principles

- **Ink chrome, warm paper.** `#170249` ink lives in the navigation pill, dock, selected chips, and key display text. Backgrounds are warm porcelain or near-black at night, never sterile white.
- **Ink leads, saffron supports, teal marks AI.** Ink `#170249` is the lead accent for every ordinary action and selected state. Saffron `#E85D04` is the secondary accent — at most one saffron moment per screen, reserved for the start-cooking CTA and the live session's End Recipe. Teal `#0F766E` marks AI presence only. Ink and saffron never compete as equal accents on one surface.
- **Hairlines, not cards in cards.** Surfaces are flat; 1px rules separate regions. Depth only on the floating dock and pressed states.
- **The system face.** San Francisco on iOS, Inter on Android via `fontFamily: 'System'` where available. No display font, no PP Neue Montreal.
- **State as marks.** Tabular figures, checkmarks, strikethrough, icon+label status. No color-only meaning.
- **Kitchen-readable.** 17pt body, ≥44pt targets, generous line height, no uppercase tracked kicker labels.

## Color tokens (mobile authority)

Light: bg `#FBF8F4`, surface `#FFFDF9`, surfaceMuted `#F4EDE4`, text `#201B17`, textSecondary `#6E6158`, border `#E4D9CD`, primary (ink) `#170249`, inkSoft `rgba(23,2,73,0.08)`, secondary (saffron) `#E85D04`, secondaryPressed `#BB4D00`, secondarySoft `#FFF0E6`, ai `#0F766E`, aiSoft `#E6F4F1`, success `#177A43`, warning `#D18A2C`, error `#C9382B`.
Dark: bg `#16110C`, surface `#241C14`, surfaceMuted `#30261B`, text `#F3EBE1`, textSecondary `#B9A995`, border `#3E3225`, action `#F58F3E`, actionPressed `#BE6720`, ai `#38D4BE`, aiSoft `#123331`.
Glass: light `rgba(255,253,249,0.78)` with `rgba(23,2,73,0.12)` hairline; dark `rgba(23,2,73,0.42)` with `rgba(255,255,255,0.14)` hairline.
Live cooking session is always dark.

## Type

System face only. Scale: display 34/41 weight 600 tracking -0.02; title 22/28 weight 600; titleMedium 17/23 weight 600; body 16/24 weight 400; bodyLarge 17/24; caption 12/16; overline 11/14 weight 600 (sentence case only). Numerals `tabular-nums` in timers, quantities, prices.

## Geometry

4pt grid. Radii: controls 10, cards 14, sheets 20, pills 999. Screen padding 16, section gap 24, within-section gap 12. Dock: 340×60, radius 30, 5 tabs, center add action. Top bar: 37×38 back squircle radius 18.5; 88×40 action pill radius 20; 36×36 avatar. Hairline borders 1px.

## Components

`AppText` (system face, semantic tone, tabular), `Button` (action/ink/quiet/AI variants; 48pt), `IconButton` (44pt), `Card` (flat, hairline), `Chip` (selectable with check glyph), `Input` (48pt, fills), `SectionHeader`, `Screen` (scroll + safe area + dock clearance), `TopBar`, `Dock`, `EmptyState`, `StatusPill`, `SubtitleOverlay`, `TabularValue`.

## Motion

Pressed scale 0.97 in 100ms; press fade; one fade-and-rise on screen entry (optional). No looping pulses except the live mic while actually listening. Reduce-motion removes transforms.

## Anti-goals

No purple-gradient AI chrome, no PP Neue Montreal, no 800-weight headings, no "✨" or uppercase kicker labels, no stacked soft-shadow cards, no gradient CTAs, no hardcoded hex in screens.
