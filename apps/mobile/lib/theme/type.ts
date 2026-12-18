// Type scale — The Cook's Ledger.
//
// One face, two weights: Inter (SF-alike, tall x-height, holds at 13pt).
//   display  Inter SemiBold, tracked tight — headings and the big number.
//   text     Inter Regular — everything read for length.
// A custom family does not synthesise weights on both platforms, so the weight
// rides on the family name and `fontWeight` stays '400' throughout. Adding a
// a numeric font weight here would be a no-op at best and a fake bold at worst.
//
// Loading lives in ThemeProvider (fontGate) so the very first paint already
// has the right metrics; until the font resolves `display` falls back to the
// system face rather than flashing blank text.
import { Platform, StyleSheet, type TextStyle } from 'react-native';

/** Family names registered by useDisplayFont(). */
export const fontFamily = {
  /** Headings. Same face as body, one weight up, tracked tighter. */
  display: 'Inter_600SemiBold',
  /** Kept for callers that ask for an italic; Inter's upright is used since
   *  the italic file is not vendored. */
  displayItalic: 'Inter_600SemiBold',
  /** Body copy at 400. */
  system: 'Inter_400Regular',
  /** Anything the scale marks semibold. */
  strong: 'Inter_600SemiBold',
  /** Tamizh face shipped with the product. Noto Sans Tamil covers the Tamil
   *  block and carries the GSUB shaping Tamil needs; the face previously
   *  shipped under this name had no Tamil glyphs at all, so every character
   *  rendered as a missing-glyph box. */
  tamil: 'NotoSansTamil_400Regular',
  /** Last-resort chain, used only if the font files fail to register. */
  fallback: Platform.select({ ios: 'System', android: 'sans-serif', default: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }),
} as const;

/** True once the Fraunces files are registered with the font manager. */
let displayReady = false;
export function markDisplayReady(value: boolean): void {
  displayReady = value;
}
export const displayFontReady = (): boolean => displayReady;

export const typeScale = StyleSheet.create({
  // Headings — Fraunces. Positive tracking at display sizes is deliberate for
  // a serif; negative tracking only on the very largest line.
  display: {
    fontSize: 34, lineHeight: 39, fontWeight: '400',
    letterSpacing: -0.7, fontFamily: fontFamily.display,
  },
  title: {
    fontSize: 22, lineHeight: 28, fontWeight: '400',
    letterSpacing: -0.4, fontFamily: fontFamily.display,
  },
  // `titleMedium` is the card/row heading voice: serif too, but small enough
  // that it reads as a label rather than a headline.
  titleMedium: {
    fontSize: 17, lineHeight: 23, fontWeight: '400',
    letterSpacing: -0.2, fontFamily: fontFamily.display,
  },
  // Body — system face. 17pt is the kitchen-readable floor (DESIGN.md).
  bodyLarge: { fontSize: 17, lineHeight: 25, fontWeight: '400', fontFamily: fontFamily.system },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400', fontFamily: fontFamily.system },
  // Small text never carries negative tracking; readability on small text is
  // size, not tightening.
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400', fontFamily: fontFamily.system },
  captionStrong: { fontSize: 13, lineHeight: 18, fontWeight: '400', fontFamily: fontFamily.strong },
  overline: {
    fontSize: 12, lineHeight: 16, fontWeight: '400',
    letterSpacing: 0.2, fontFamily: fontFamily.strong,
  },
  timer: {
    fontSize: 16, lineHeight: 20, fontWeight: '400',
    fontVariant: ['tabular-nums'], fontFamily: fontFamily.strong,
  },
  subtitle: { fontSize: 18, lineHeight: 26, fontWeight: '400', fontFamily: fontFamily.strong },
} satisfies Record<string, TextStyle>);

export type TypeStyleName = keyof typeof typeScale;
