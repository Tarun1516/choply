// Surfaces and depth — the "Paper & Ink" layer.
//
// Flat was v1's mistake: on a phone, a card with no elevation is
// indistinguishable from a list row. But a monochrome world cannot buy
// hierarchy with hue either, so depth and value do ALL of the lifting here.
//
// Three materials, and only three (see DESIGN.md):
//   page   — the near-white canvas, with a fixed vertical wash behind content
//   plate  — a white card on paper, hairline + a step of the elevation ramp
//   glass  — the SVG's frosted pill, for chrome that floats over content only
//
// Shadows are neutral black at low opacity. In v1 they were warm "because the
// paper is warm"; there is no warm paper any more, and a tinted shadow in a
// grey world reads as a printing error. On the dark stage the ramp opens up
// instead: a surface is lifted by a lighter fill and a top hairline, not by a
// blurred black rectangle under a black screen.
import type { ViewStyle } from 'react-native';
import { hue, ramp, svg, type Theme } from './tokens';

export type ElevationLevel = 0 | 1 | 2 | 3;

/**
 * Shadows for the four levels of the ramp.
 *
 *   0  flush with the page — ledger rows, inline groups
 *   1  a resting plate — cards, stat tiles, section panels
 *   2  lifted — the hero plate, the sticky header, a pressed card
 *   3  floating — the dock, sheets, dialogs, toasts
 *
 * Level 3's `y: 9 / blur: 13.6` are the SVG's own dock shadow (dy 9.08108,
 * stdDeviation 6.81081), so the floatiest surface in the app is traceable to
 * the base file rather than to a guess.
 *
 * Android ignores `shadow*` and uses `elevation`; both are emitted.
 */
export function elevation(level: ElevationLevel, theme: Theme, mode: 'light' | 'dark'): ViewStyle {
  if (level === 0) return {};
  const specs = {
    1: { y: 1, radius: 3, opacity: 0.05, android: 1 },
    2: { y: 4, radius: 10, opacity: 0.08, android: 3 },
    3: { y: svg.shadowY / 2, radius: svg.shadowBlur, opacity: 0.14, android: 8 },
  } as const;
  const spec = specs[level];
  return {
    shadowColor: theme.shadow,
    shadowOffset: { width: 0, height: spec.y },
    // Dark needs a stronger shadow to separate black from black; light needs
    // very little, or the paper starts to look dirty.
    shadowOpacity: mode === 'dark' ? spec.opacity + 0.22 : spec.opacity,
    shadowRadius: spec.radius,
    elevation: spec.android,
  };
}

/** A one-pixel inner highlight along the top edge — what lifts a plate on dark. */
export function raisedHighlight(theme: Theme, mode: 'light' | 'dark'): ViewStyle {
  return {
    borderWidth: 1,
    borderColor: theme.border,
    borderTopColor: mode === 'dark' ? theme.glassHighlight : theme.border,
  };
}

/** `expo-linear-gradient` needs at least two stops; the tuple keeps TS happy. */
export type GradientStops = readonly [string, string, ...string[]];

export interface GradientRecipes {
  /** Full-bleed screen wash: paper at the top, a shade deeper at the bottom. */
  page: GradientStops;
  /** The hero plate — ink, lit from the top-left (the one dark surface). */
  hero: GradientStops;
  /** The filled action plate. v2's saffron moment, now a block of ink. */
  ember: GradientStops;
  /** AI presence — a mid grey that separates from ink by value. */
  ai: GradientStops;
  /** Photo legibility scrim, bottom-up. */
  photoScrim: GradientStops;
  /** The shimmer that sweeps a generating label. */
  shimmer: GradientStops;
  /** Chart fill under a line: the series value fading out. */
  chartFill: GradientStops;
}

export function gradients(theme: Theme, mode: 'light' | 'dark'): GradientRecipes {
  if (mode === 'dark') {
    return {
      // On black the wash opens *upward* (black → charcoal → black); a wash
      // that darkened would be invisible.
      page: [theme.bg, theme.surfaceMuted, theme.bg],
      // The hero is the deep teal stage, lit from the top-left.
      hero: ['#16262E', '#0F1C22', '#0B1418'],
      // The action plate: ember, lit at the top-left corner.
      ember: ['#E8433B', hue.ember, hue.emberDeep],
      // AI presence: sage into teal, so it separates from an ember CTA.
      ai: [hue.sageOnDark, hue.sage],
      photoScrim: ['rgba(0,0,0,0)', 'rgba(4,10,12,0.82)'],
      shimmer: ['rgba(255,255,255,0)', 'rgba(255,255,255,0.22)', 'rgba(255,255,255,0)'],
      chartFill: ['rgba(140, 199, 196, 0.28)', 'rgba(140, 199, 196, 0)'],
    };
  }
  return {
    // The wash stays BELOW the plates: a page gradient that reached white
    // would erase the edge of every card on it. n100 → n150 → n100.
    page: [theme.bg, theme.surfaceMuted, theme.bg],
    // Ink, lit: the top-left corner is one ramp step lighter than the base, so
    // the plate reads as a surface catching light rather than a filled box.
    hero: [ramp.n800, ramp.n950, ramp.n1000],
    // The action plate: ember, lit at the top-left corner.
    ember: ['#E8433B', hue.ember, hue.emberDeep],
    // AI presence: teal into deep teal.
    ai: [hue.teal, hue.tealDeep],
    photoScrim: ['rgba(20,10,8,0)', 'rgba(20,10,8,0.62)'],
    shimmer: ['rgba(255,255,255,0)', 'rgba(255,255,255,0.90)', 'rgba(255,255,255,0)'],
    chartFill: ['rgba(219, 26, 26, 0.20)', 'rgba(219, 26, 26, 0)'],
  };
}

/** Where a gradient starts, as `expo-linear-gradient`'s start/end pairs. */
export const gradientDirections = {
  toBottom: { start: { x: 0, y: 0 }, end: { x: 0, y: 1 } },
  toTop: { start: { x: 0, y: 1 }, end: { x: 0, y: 0 } },
  toRight: { start: { x: 0, y: 0 }, end: { x: 1, y: 0 } },
  diagonal: { start: { x: 0, y: 0 }, end: { x: 1, y: 1 } },
  diagonalUp: { start: { x: 0, y: 1 }, end: { x: 1, y: 0 } },
} as const;
