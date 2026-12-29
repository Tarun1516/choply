// Type scale. One face, JetBrains Mono, in three weights.
//
// A custom family does not synthesise weights on both platforms, so the weight
// rides on the family name and `fontWeight` stays '400'. AppText converts a
// caller's `fontWeight` into the matching family.
//
// Mono glyphs are about 15% wider than a proportional face, so sizes sit one
// step below the usual ones and body text stays at 15pt or above.
import { Platform, StyleSheet, type TextStyle } from 'react-native';
import { fontNames, trackingEm } from '@uneats/config/theme';

export const fontFamily = {
  display: fontNames.bold,
  displayItalic: fontNames.bold,
  system: fontNames.regular,
  strong: fontNames.semibold,
  bold: fontNames.bold,
  /** JetBrains Mono has no Tamil block; Noto Sans Tamil does. */
  tamil: 'NotoSansTamil_400Regular',
  fallback: Platform.select({ ios: 'Menlo', android: 'monospace', default: '"JetBrains Mono", ui-monospace, monospace' }),
} as const;

/** The bundled family that renders a given CSS weight. */
export function familyForWeight(weight: TextStyle['fontWeight']): string | undefined {
  if (weight === undefined) return undefined;
  const n = weight === 'bold' ? 700 : weight === 'normal' ? 400 : Number(weight);
  if (n >= 700) return fontFamily.bold;
  return n >= 500 ? fontFamily.strong : fontFamily.system;
}

/** True once the font files are registered with the font manager. */
let displayReady = false;
export function markDisplayReady(value: boolean): void {
  displayReady = value;
}
export const displayFontReady = (): boolean => displayReady;

function style(fontSize: number, lineHeight: number, family: string): TextStyle {
  return { fontSize, lineHeight, fontWeight: '400', letterSpacing: fontSize * trackingEm, fontFamily: family };
}

export const typeScale = StyleSheet.create({
  display: style(28, 36, fontFamily.display),
  title: style(20, 28, fontFamily.display),
  titleMedium: style(16, 23, fontFamily.strong),
  bodyLarge: style(16, 25, fontFamily.system),
  body: style(15, 23, fontFamily.system),
  caption: style(13, 19, fontFamily.system),
  captionStrong: style(13, 19, fontFamily.strong),
  overline: style(12, 17, fontFamily.strong),
  timer: { ...style(16, 21, fontFamily.strong), fontVariant: ['tabular-nums'] },
  subtitle: style(17, 26, fontFamily.strong),
});

export type TypeStyleName = keyof typeof typeScale;
