// Surfaces and depth. Plates are flat colour with a 1px border; depth is the
// theme's hard offset shadow, emitted as `boxShadow` (iOS, Android 9+, web).
import type { ViewStyle } from 'react-native';
import { shadows, type Theme, type ThemeName } from './tokens';

export type ElevationLevel = 0 | 1 | 2 | 3;

/**
 *   0  flush: ledger rows, inline groups
 *   1  resting plate: cards, tiles (shadow-sm)
 *   2  lifted: hero plate, sticky chrome (shadow-md)
 *   3  floating: dock, sheets, dialogs, toasts (shadow-lg)
 */
export function elevation(level: ElevationLevel, _theme: Theme, mode: ThemeName): ViewStyle {
  if (level === 0) return {};
  const set = shadows[mode];
  return { boxShadow: level === 1 ? set.sm : level === 2 ? set.md : set.lg };
}

/** The lighter shadow buttons and fields cast (shadow-xs). */
export function controlShadow(mode: ThemeName): ViewStyle {
  return { boxShadow: shadows[mode].xs };
}

/** Kept for callers that ruled a plate's edge; now simply the theme border. */
export function raisedHighlight(theme: Theme, _mode: ThemeName): ViewStyle {
  return { borderWidth: 1, borderColor: theme.border };
}

/** `expo-linear-gradient` needs at least two stops. */
export type GradientStops = readonly [string, string, ...string[]];

export interface GradientRecipes {
  page: GradientStops;
  hero: GradientStops;
  ember: GradientStops;
  ai: GradientStops;
  photoScrim: GradientStops;
  shimmer: GradientStops;
  chartFill: GradientStops;
}

const flat = (color: string): GradientStops => [color, color];

/** The theme is flat. Only photo legibility and the loading sweep fade. */
export function gradients(theme: Theme, mode: ThemeName): GradientRecipes {
  return {
    page: flat(theme.bg),
    // The one dark plate on a screen; white text sits on it in both themes.
    hero: flat('#000000'),
    ember: flat(theme.primary),
    ai: flat(theme.secondary),
    photoScrim: ['rgba(0,0,0,0)', 'rgba(0,0,0,0.78)'],
    shimmer: ['rgba(255,255,255,0)', mode === 'dark' ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.80)', 'rgba(255,255,255,0)'],
    chartFill: flat(theme.primarySoft),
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
