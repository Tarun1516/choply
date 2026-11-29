// Choply Mobile — "The Cook's Ledger" design tokens.
// Authority: apps/mobile/DESIGN.md (derived from iPhone 17.svg + .impeccable/design.json).
// This file is intentionally handwritten: do not regenerate from @choply/config,
// whose v5 fresh-kitchen palette belongs to a different visual world.
// Screens import semantic values through useTheme(); never raw hex.

export const palette = {
  // Ink #170249 is the LEAD brand color from iPhone 17.svg: buttons,
  // selected states, chrome. Saffron is the SECONDARY, supporting accent —
  // at most one saffron moment per screen. Teal is reserved for AI presence.
  ink: '#170249',
  inkSoft: 'rgba(23, 2, 73, 0.08)',
  inkBorder: 'rgba(23, 2, 73, 0.14)',
  inkBright: '#B7A6F0', // dark-mode lead, same hue family

  // Supporting accent — saffron
  saffron: '#E85D04',
  saffronPressed: '#BB4D00',
  saffronSoft: '#FFF0E6',

  // AI presence — curry leaf teal
  teal: '#0F766E',
  tealPressed: '#0B5E58',
  tealSoft: '#E6F4F1',

  // Warm porcelain light ramp
  flour: '#FBF8F4',
  cream: '#FFFDF9',
  muted: '#F4EDE4',
  hairline: '#E4D9CD',
  castIron: '#201B17',
  cocoa: '#6E6158',

  // Status
  herb: '#177A43',
  herbSoft: '#E0F2E8',
  ghee: '#B4680C',
  gheeSoft: '#F9EBD5',
  chili: '#B93A2C',
  chiliSoft: '#F9DDD9',
  steam: '#146C96',

  // Dark stage
  stage: '#16110C',
  stageSurface: '#241C14',
  stageRaised: '#30261B',
  stageBorder: '#443629',
  stageText: '#F3EBE1',
  stageTextSub: '#B9A995',
  emberBright: '#F58F3E',
  emberPressed: '#BE6720',
  tealBright: '#38D4BE',
  tealStageSoft: '#123331',

  inverse: '#FFFDF9',
  scrim: 'rgba(0,0,0,0.70)',
  overlay: 'rgba(26,20,14,0.52)',
  glassLight: 'rgba(255,253,249,0.78)',
  glassDark: 'rgba(23,2,73,0.42)',
  glassBorderLight: 'rgba(23,2,73,0.12)',
  glassBorderDark: 'rgba(255,255,255,0.14)',
} as const;

/** Semantic light theme. Every screen consumes these names, never palette hex. */
export const light = {
  bg: palette.flour,
  surface: palette.cream,
  surfaceMuted: palette.muted,
  border: palette.hairline,
  text: palette.castIron,
  textSecondary: palette.cocoa,
  textInverse: palette.inverse,
  ink: palette.ink,
  inkSoft: palette.inkSoft,
  inkBorder: palette.inkBorder,
  // Lead accent: ink. Every ordinary action and selected state uses this.
  primary: palette.ink,
  primaryPressed: palette.ink,
  primarySoft: palette.inkSoft,
  onPrimary: '#FFFFFF',
  primaryText: palette.ink,
  // Supporting accent: saffron. Reserved for one CTA per screen.
  secondary: palette.saffron,
  secondaryPressed: palette.saffronPressed,
  secondarySoft: palette.saffronSoft,
  onSecondary: '#FFFFFF',
  secondaryText: palette.saffronPressed,
  ai: palette.teal,
  aiPressed: palette.tealPressed,
  aiSoft: palette.tealSoft,
  onAi: '#FFFFFF',
  success: palette.herb,
  successSoft: palette.herbSoft,
  warning: palette.ghee,
  warningSoft: palette.gheeSoft,
  warningText: '#7A4A08',
  error: palette.chili,
  errorSoft: palette.chiliSoft,
  info: palette.steam,
  onScrim: '#FFFFFF',
  photoScrim: 'rgba(20,15,10,0.46)',
  onPhoto: 'rgba(255,255,255,0.90)',
  scrim: palette.scrim,
  overlay: palette.overlay,
  glassFill: palette.glassLight,
  glassBorder: palette.glassBorderLight,
  glassHighlight: 'rgba(255,255,255,0.72)',
  inverseSurface: palette.ink,
  onInverseSurface: '#FFFFFF',
  onInverseSurfaceMuted: 'rgba(255,255,255,0.70)',
  shadow: 'rgba(32,27,23,0.10)',
} as const;

/** Dark theme. Live cooking session forces these values at screen level. */
export const dark = {
  bg: palette.stage,
  surface: palette.stageSurface,
  surfaceMuted: palette.stageRaised,
  border: palette.stageBorder,
  text: palette.stageText,
  textSecondary: palette.stageTextSub,
  textInverse: palette.stage,
  ink: palette.ink,
  inkSoft: 'rgba(23,2,73,0.24)',
  inkBorder: 'rgba(255,255,255,0.14)',
  // Lead accent: a light ink for dark surfaces (deep ink is invisible here).
  primary: palette.inkBright,
  primaryPressed: palette.inkBright,
  primarySoft: palette.inkSoft,
  onPrimary: palette.stage,
  primaryText: palette.inkBright,
  // Supporting accent: saffron, used once — timer and End Recipe in session.
  secondary: palette.emberBright,
  secondaryPressed: palette.emberPressed,
  secondarySoft: '#3B1E0E',
  onSecondary: palette.stage,
  secondaryText: palette.emberBright,
  ai: palette.tealBright,
  aiPressed: palette.teal,
  aiSoft: palette.tealStageSoft,
  onAi: palette.stage,
  success: palette.herb,
  successSoft: '#0D2C1B',
  warning: palette.ghee,
  warningSoft: '#3A2605',
  warningText: '#F2B25E',
  error: palette.chili,
  errorSoft: '#3A100C',
  info: palette.steam,
  onScrim: '#FFFFFF',
  photoScrim: 'rgba(0,0,0,0.60)',
  onPhoto: 'rgba(255,255,255,0.90)',
  scrim: palette.scrim,
  overlay: 'rgba(0,0,0,0.62)',
  glassFill: palette.glassDark,
  glassBorder: palette.glassBorderDark,
  glassHighlight: 'rgba(255,255,255,0.10)',
  inverseSurface: palette.ink,
  onInverseSurface: '#FFFFFF',
  onInverseSurfaceMuted: 'rgba(255,255,255,0.70)',
  shadow: 'rgba(0,0,0,0.50)',
} as const;

export const spacing = { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48, 16: 64 } as const;
export const radius = { sm: 8, md: 10, input: 12, card: 14, sheet: 20, pill: 999, chip: 999 } as const;

export type Theme = { readonly [K in keyof typeof light]: string };
export type ThemeName = 'light' | 'dark';
