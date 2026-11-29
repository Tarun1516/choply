// Type scale for the fresh-kitchen world, set in the SYSTEM face — San
// Francisco on iOS, Inter on Android. The scale is bolder and larger than the
// previous ledger: generous display titles, confident section heads, and a
// comfy body. Hierarchy comes from size AND weight.
//
// `fontFamily` is kept as an export for compatibility but every entry is
// undefined: the face is applied centrally by the mobile app (AppText and the
// shared Input apply the system family first).

export const fontFamily = {
  display: 'PP Neue Montreal',
  body: 'PP Neue Montreal',
  bodyMedium: 'PP Neue Montreal',
  bodyStrong: 'PP Neue Montreal',
  bodyBold: 'PP Neue Montreal',
  indic: 'PP Neue Montreal',
  indicMedium: 'PP Neue Montreal',
  indicStrong: 'PP Neue Montreal',
} as const;

export const typeScale = {
  displayXL: { fontSize: 34, lineHeight: 41, fontWeight: '800', letterSpacing: -0.68 },
  displayL: { fontSize: 28, lineHeight: 34, fontWeight: '800', letterSpacing: -0.56 },
  titleL: { fontSize: 22, lineHeight: 28, fontWeight: '800', letterSpacing: -0.44 },
  titleM: { fontSize: 20, lineHeight: 26, fontWeight: '600', letterSpacing: -0.4 },
  titleS: { fontSize: 17, lineHeight: 23, fontWeight: '600', letterSpacing: -0.34 },
  bodyL: { fontSize: 16, lineHeight: 23, fontWeight: '400' },
  // Handoff scale (choply-base.css): body = 17px, caption = 12px, foot = 13px.
  body: { fontSize: 17, lineHeight: 24, fontWeight: '400' },
  bodyStrong: { fontSize: 17, lineHeight: 24, fontWeight: '600' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
  captionStrong: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  overline: { fontSize: 11, lineHeight: 14, fontWeight: '700', letterSpacing: 0.6 },
  timerNumeral: {
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '600',
    fontVariant: ['tabular-nums'] as ('tabular-nums')[],
  },
  liveSubtitle: { fontSize: 17, lineHeight: 25, fontWeight: '500' },
} as const;

export type TypeStyleName = keyof typeof typeScale;
