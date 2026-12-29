# Uneats Mobile — Design System v6

The app follows one shadcn-style theme with a light and a dark token set: white
or near-black page, flat plates with a 1px border, square corners, hard offset
shadows, one red for the action, and JetBrains Mono throughout.

## Where the values live

- `packages/config/src/theme/tokens.ts` is the only place colours, spacing,
  radius, shadows and tracking are declared. Each colour names its oklch source;
  React Native cannot parse oklch, so the values are sRGB hex.
- `apps/mobile/lib/theme/tokens.ts` turns them into semantic tokens (`theme.*`).
  Screens read those through `useTheme()` and never write a hex themselves.

The app follows the system setting by default. Settings → Appearance offers
System, Light and Dark. The live cooking session is always dark.

## Colour

| Token | Light | Dark | Job |
| --- | --- | --- | --- |
| `bg` | `#FFFFFF` | `#050505` | page |
| `surface` | `#DCDBDB` | `#0D0D0D` | plates and cards |
| `surfaceMuted` | `#CCCCCC` | `#191919` | washes, selected fills |
| `text` | `#0D0D0D` | `#EBEBEB` | body and headings |
| `textSecondary` | `#4D4D4D` | `#848484` | meta |
| `border` | `#191919` | `#404040` | every rule |
| `primary` | `#9C1616` | `#C11615` | the action |
| `primaryText` | `#9C1616` | `#F4453C` | red used as text |
| `destructive` | `#8A0F0F` | `#790606` | destructive fills |

Two values are not in the source theme, both for legibility on the dark page:
`#F4453C` for red text (the theme red reads about 3.3:1 there) and `#848484` for
muted text (lifted to clear 4.5:1 on the muted plate). Filled plates keep the
exact theme red.

Rules:

1. **One red plate per screen.** It is the action. Everything else is a plate, a
   rule or a quiet fill.
2. **Status is not a colour.** The theme has no green or amber, so success,
   warning and missing states are drawn in the foreground colour and carried by
   a glyph and a word. Red is reserved for errors and destructive actions.
3. **AI surfaces are the neutral inverse.** The sparkle glyph says it is AI.
4. **Text on an `ink` or `ai` fill uses `onInverseSurface` or `onAi`.** `ink` is
   near-white in dark mode, so a literal white label disappears.
5. Over photographs and camera frames, use `onPhoto` and `photoScrim`, which are
   white and black in both themes.

The charts use `chart1`–`chart5`; the dock uses the `sidebar*` tokens.

## Shape and depth

Radius is `0` everywhere, including what are elsewhere pills.

Depth is a hard offset shadow emitted as `boxShadow`: 3px in light, 5px with 1px
spread in dark. `elevation(level, theme, theme.mode)` and `controlShadow(mode)`
in `lib/theme/surfaces.ts` are the only sources of shadow.

| Level | Used for |
| --- | --- |
| 0 | flush ledger rows |
| 1 | resting cards, tiles, section plates |
| 2 | the hero plate, sticky chrome |
| 3 | dock, sheets, dialogs, toasts |

Surfaces are flat. There is no glass, blur or page gradient; floating chrome is
an opaque plate. The only fades are the photo scrim and the loading sweep.

## Type

One face, JetBrains Mono, in weights 400, 600 and 700 (`lib/theme/type.ts`).
Tamil falls back to Noto Sans Tamil, which has the script.

A custom family does not synthesise weights on both platforms, so the weight
rides on the family name. Use `AppText`, which maps `fontWeight` to the matching
family. A raw `TextInput` needs `fontFamily.system` set explicitly.

Mono glyphs are wider than a proportional face, so sizes sit one step below the
usual ones and body text stays at 15pt or above. Tracking is −0.01em. Check long
labels at 390pt width and let them wrap to two lines before truncating.

Spacing is on a 4pt grid.

## The dock

The five dock glyphs are the paths from `iPhone 17.svg`, held in
`components/DockGlyphs.tsx`. Do not swap them for an icon set. The bar itself is
a square sidebar-coloured plate; a square block sits behind the active tab and
behind the red add button.

## Components

`Button` has eight variants (`action`, `support`, `ink`, `inverse`, `danger`,
`ai`, `outline`, `quiet`), defined in `lib/theme/buttonPalette.ts`. Raised
variants cast the shadow and sink into it when pressed.

**Icons:** Phosphor, via `components/Icon.tsx`, at five sizes (14/18/20/24/32).

## Illustrations and logo

The illustration family lives in `apps/mobile/assets/illustrations/`, with
masters in `assets/illustrations/new/`, mapped by meaning in
`lib/illustrations.ts`. The art is drawn in the theme red and charcoal on true
transparency. Screens pick by meaning (`Illustrations.libraryEmpty`), never by
file number.

`assets/logo/uneats.png` is the logo master. The app icon, splash, favicon,
in-app wordmark (`assets/logo-mark.png`) and Play Store art are generated from
it.

## Motion

Tokens are in `lib/motion/tokens.ts`; components are in `lib/motion/`. Use those
durations and curves only. Feedback starts on touch-down at 120ms or less, mobile
motion stays under 300ms, and every motion component reads `useReducedMotion()`.

## Charts

`components/charts/` holds `AreaChart`, `RingGauge` and `StreakStrip`. The series
colour is a theme token passed by the caller. Use a grid or a background, not
both, and give every chart an `accessibilityLabel`.

## Accessibility floors

- Body and secondary text at least 4.5:1; large text and non-text UI at least
  3:1. `__tests__/themeTokens.test.ts` checks the real pairings in both themes.
- Tap targets at least 44pt. The dock is a `tablist`; icon-only controls carry a
  label.
- No state is colour-only.

## Not this

- No eyebrow or kicker above a heading, and no uppercase mono labels.
- No glow, gradient text, glass or rounded corners.
- No nested cards and no one-sided accent bar on a box.
- No decorative badges, no arrow on a button, no emoji standing in for an icon.
- No hardcoded hex in a screen.
