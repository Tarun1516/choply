// Type scale — The Cook's Ledger. System face only: San Francisco on iOS,
// Roboto/Inter on Android. No display face loaded.
import { Platform, StyleSheet, type TextStyle } from 'react-native';

// On native, an undefined fontFamily resolves to the platform system face.
// Naming "San Francisco" explicitly preserves the iOS system face where the
// platform exposes it, which is the pinned brand decision.
const face: string | undefined = Platform.OS === 'ios' ? 'System' : undefined;

export const typeScale = StyleSheet.create({
  display: {
    fontSize: 34, lineHeight: 41, fontWeight: '600',
    letterSpacing: -0.68, fontFamily: face,
  },
  title: {
    fontSize: 22, lineHeight: 28, fontWeight: '600',
    letterSpacing: -0.32, fontFamily: face,
  },
  titleMedium: {
    fontSize: 17, lineHeight: 23, fontWeight: '600',
    letterSpacing: -0.17, fontFamily: face,
  },
  bodyLarge: { fontSize: 17, lineHeight: 25, fontWeight: '400', fontFamily: face },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400', fontFamily: face },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400', fontFamily: face },
  captionStrong: { fontSize: 12, lineHeight: 16, fontWeight: '600', fontFamily: face },
  overline: {
    fontSize: 11, lineHeight: 15, fontWeight: '600',
    letterSpacing: 0.2, fontFamily: face,
  },
  timer: {
    fontSize: 16, lineHeight: 20, fontWeight: '600',
    fontVariant: ['tabular-nums'], fontFamily: face,
  },
  subtitle: { fontSize: 18, lineHeight: 26, fontWeight: '500', fontFamily: face },
} satisfies Record<string, TextStyle>);

export type TypeStyleName = keyof typeof typeScale;
