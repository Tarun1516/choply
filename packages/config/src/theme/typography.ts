// Type scale from docs/11 §3.2, set in the SYSTEM face — San Francisco on iOS,
// the platform default (Roboto) on Android. The HIG is explicit
// (typography.md › Using system fonts): San Francisco is the system typeface
// and you don't embed system fonts — in React Native, omitting `fontFamily`
// is what produces SF, and the system's dynamic optical sizes then adapt each
// glyph to its point size. Weights ride `fontWeight` per entry so the system
// face never synthesises a fake bold, and SF Symbols-weight matching carries
// over to the lucide glyphs (stroke 2 ≈ regular weight).
//
// `fontFamily` is kept as an export for compatibility but every entry is
// undefined: the face is applied centrally by the mobile app (AppText and the
// shared Input apply the system family first — San Francisco on iOS via
// `fontFamily: 'System'`, sans-serif/Roboto on Android). A style that spreads
// this object sets no family, so the central default always wins.
export const fontFamily = {
  display: undefined,
  body: undefined,
  bodyMedium: undefined,
  bodyStrong: undefined,
  bodyBold: undefined,
  indic: undefined,
  indicMedium: undefined,
  indicStrong: undefined,
} as const;

export const typeScale = {
  displayXL: { fontSize: 34, lineHeight: 40, fontWeight: '600' },
  displayL: { fontSize: 28, lineHeight: 34, fontWeight: '600' },
  titleL: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  titleM: { fontSize: 17, lineHeight: 24, fontWeight: '600' },
  titleS: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
  bodyL: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  body: { fontSize: 14, lineHeight: 20, fontWeight: '400' },
  bodyStrong: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
  captionStrong: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  overline: { fontSize: 11, lineHeight: 14, fontWeight: '600', letterSpacing: 0.8 },
  timerNumeral: {
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '600',
    fontVariant: ['tabular-nums'] as ('tabular-nums')[],
  },
  // docs/11 §3.2 live-session subtitle: 18/500/26, above the base scale.
  liveSubtitle: { fontSize: 18, lineHeight: 26, fontWeight: '500' },
} as const;

export type TypeStyleName = keyof typeof typeScale;
