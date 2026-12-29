// Uneats Mobile — "Pantry Warmth" design tokens.
// Authority: apps/mobile/DESIGN.md (v4, warm paper + colour).
//
// ── The world ─────────────────────────────────────────────────────────────
// The base file is `iPhone 17.svg` at the repo root: a white 402×874 canvas
// with one floating frosted pill (340×60, radius 30) carrying black glyphs,
// a 1.36pt #E0E0E0 hairline at 20% and a soft shadow (dy 9.08 / blur 6.81).
// That frosted pill is the navigation bar and it does not change: its values
// live in `svg` below and are used verbatim, in both themes.
//
// Around that chrome the app is warm paper, not grey paper. v4 keeps the
// discipline of v3 (hierarchy by weight, size, value and elevation first) and
// adds one colour family on top of it:
//
//   ember  #DB1A1A  the action. One filled ember control per screen.
//   teal   #2C687B  information: AI, links, secondary emphasis.
//   sage   #8CC7C4  confirmation. A fill/mark, never text on light paper.
//   ochre  #8A5200  caution. Warns without shouting.
//
// The rules that keep this from becoming a rainbow:
//   1. Only ONE ember plate per screen; everything else is paper, a rule or a
//      quiet outline.
//   2. Colour never carries meaning alone — it always rides with a glyph and a
//      word, so the interface still works for a colourblind user in sunlight.
//   3. The neutral ramp is warmed by ~12° of hue, not saturated. Paper reads
//      warm; it never reads pink.
//
// Every pair below was measured: text clears 4.5:1 on the plate it sits on, in
// both themes. `__tests__/themeTokens.test.ts` recomputes those ratios on every
// run, so a hand-edited value that fails shows up as a test failure rather than
// as an unreadable label in the field.
//
// Screens import semantic values through useTheme(); never raw hex.

// ── The neutral ramp ─────────────────────────────────────────────────
// Named by step, not by object, so a screen can reason about contrast: `n0` is
// paper, `n1000` is ink. The surface steps (n25–n300) are plain neutral so the
// page never reads as cream; the text steps keep a little warmth.
export const ramp = {
  n0: '#FFFFFF',
  n25: '#FCFCFC',
  n50: '#F9F9F9',
  n100: '#F5F5F5',
  n150: '#EDEDED',
  n200: '#E2E2E2',
  n250: '#D6D6D6',
  n300: '#C9C9C9',
  n400: '#B09C96',
  n500: '#8C7B76',
  n600: '#6B5D59',
  n700: '#524743',
  n800: '#3A3230',
  n850: '#2C2624',
  n900: '#201C1B',
  n950: '#14100F',
  n975: '#0B0908',
  n1000: '#000000',
} as const;

// ── The named hues ────────────────────────────────────────────────────────
// One family per job. These are the only saturated values in the system.
export const hue = {
  ember: '#DB1A1A',
  emberDeep: '#B81515',
  emberSoft: '#FBE8E8',
  emberLight: '#F2594F', // the dark-theme text step: #DB1A1A dies on a dark stage
  teal: '#2C687B',
  tealDeep: '#235260',
  tealSoft: '#E4EFF1',
  sage: '#8CC7C4',
  sageSoft: '#E4F2F1',
  sageDeep: '#1F5A66',
  sageOnDark: '#A9D9D6',
  ochre: '#8A5200',
  ochreFill: '#B4721A',
  ochreSoft: '#FBF0DC',
  ochreLight: '#F0B45A',
  ochreOnDark: '#F5C679',
  // Vote green. Only the up arrow uses it: an upvote is green and a downvote
  // red, which the teal "success" family cannot say.
  // Yellow says one thing: "missing from pantry". It is something to buy, not
  // an error, so it is never red. The light-theme text step is a deep gold:
  // pure yellow is unreadable on paper.
  yellow: '#E0AC00',
  yellowText: '#7D5C00',
  yellowSoft: '#FFF3B8',
  yellowOnDark: '#FFD43B',
  green: '#1B7A38',
  greenSoft: '#E3F3E7',
  greenOnDark: '#6FD18F',
} as const;

/** The SVG's own values, kept verbatim so the chrome is traceable to it. */
export const svg = {
  canvas: '#FFFFFF',
  glyph: '#000000',
  hairline: '#E0E0E0',
  hairlineOpacity: 0.2,
  dockFillTop: 0.01,
  dockFillBottom: 0.03,
  dockRadius: 30,
  dockWidth: 340,
  dockHeight: 60,
  shadowY: 9.08108,
  shadowBlur: 6.81081,
  blurRadius: 13.6216,
  strokeWidth: 1.36216,
  frameWidth: 402,
  frameHeight: 874,
} as const;

/** Light theme — neutral paper, ember action. */
export const light = {
  bg: ramp.n100,
  surface: ramp.n0,
  surfaceMuted: ramp.n150,
  border: ramp.n200,
  text: ramp.n950,
  textSecondary: ramp.n600,
  textInverse: ramp.n0,

  // The neutral "solid" plate: the ink end of the ramp. Used for the hero and
  // for high-contrast quiet rules.
  ink: ramp.n950,
  inkSoft: 'rgba(20, 16, 15, 0.06)',
  inkBorder: 'rgba(20, 16, 15, 0.14)',

  // The action. Exactly one filled ember plate per screen.
  primary: hue.ember,
  primaryPressed: hue.emberDeep,
  primarySoft: hue.emberSoft,
  onPrimary: ramp.n0,
  // The label on ANY filled plate (ember, ink, teal, error), in either theme.
  // A filled surface is dark enough that white is the one colour that holds
  // on all of them; per-plate `on*` tokens only agree by coincidence.
  onFilled: '#FFFFFF',
  // 6.26:1 on the page wash, where the raw ember measures 4.4 — under the AA
  // floor for the 13pt labels it is used for (section actions, links).
  primaryText: hue.emberDeep,

  // Information / secondary emphasis.
  secondary: hue.teal,
  secondaryPressed: hue.tealDeep,
  secondarySoft: hue.tealSoft,
  onSecondary: ramp.n0,
  secondaryText: hue.teal,

  // The assistant. Teal, so AI reads as information rather than as an action.
  ai: hue.teal,
  aiPressed: hue.tealDeep,
  aiSoft: hue.tealSoft,
  onAi: ramp.n0,

  success: hue.sage,
  successSoft: hue.sageSoft,
  successText: hue.sageDeep,
  warning: hue.ochreFill,
  warningSoft: hue.ochreSoft,
  warningText: hue.ochre,
  missing: hue.yellow,
  missingSoft: hue.yellowSoft,
  missingText: hue.yellowText,
  voteUp: hue.green,
  voteUpSoft: hue.greenSoft,
  error: hue.ember,
  errorSoft: hue.emberSoft,
  info: hue.teal,
  onScrim: ramp.n0,
  photoScrim: 'rgba(20, 10, 8, 0.46)',
  onPhoto: 'rgba(255, 255, 255, 0.94)',
  scrim: 'rgba(20, 10, 8, 0.72)',
  overlay: 'rgba(20, 10, 8, 0.48)',

  // Translucent chrome. Glass is the only material that sits over content.
  glassFill: 'rgba(255, 251, 249, 0.72)',
  glassBorder: 'rgba(20, 10, 8, 0.10)',
  glassHighlight: 'rgba(255, 255, 255, 0.92)',
  inverseSurface: ramp.n950,
  onInverseSurface: ramp.n0,
  onInverseSurfaceMuted: 'rgba(255, 250, 248, 0.72)',
  shadow: 'rgba(60, 24, 16, 0.14)',
} as const;

/**
 * Dark theme — a deep teal-neutral stage, not black.
 *
 * The ember stays the same ember: a filled #DB1A1A plate with white text is
 * legible in either theme. What changes is ember *as text*, which must be
 * lightened to #F2594F to survive on a dark plate — the exact failure that
 * made the previous palette collapse in dark mode.
 */
export const dark = {
  bg: '#0B1418',
  surface: '#132229',
  surfaceMuted: '#1A2E36',
  border: '#24404A',
  text: '#F6F1EF',
  textSecondary: '#9DB0B6',
  textInverse: '#0B1418',

  ink: '#F6F1EF',
  inkSoft: 'rgba(246, 241, 239, 0.08)',
  inkBorder: 'rgba(246, 241, 239, 0.16)',

  primary: hue.ember,
  primaryPressed: hue.emberDeep,
  primarySoft: 'rgba(219, 26, 26, 0.18)',
  onPrimary: ramp.n0,
  // White on every filled plate, same as light: the plates stay dark.
  onFilled: '#FFFFFF',
  primaryText: hue.emberLight,

  secondary: hue.sage,
  secondaryPressed: hue.sageOnDark,
  secondarySoft: 'rgba(140, 199, 196, 0.14)',
  onSecondary: '#062A2E',
  secondaryText: hue.sage,

  ai: hue.sage,
  aiPressed: hue.sageOnDark,
  aiSoft: 'rgba(140, 199, 196, 0.14)',
  onAi: '#062A2E',

  success: hue.sage,
  successSoft: 'rgba(140, 199, 196, 0.14)',
  successText: hue.sageOnDark,
  warning: hue.ochreLight,
  warningSoft: 'rgba(240, 180, 90, 0.16)',
  warningText: hue.ochreOnDark,
  missing: hue.yellowOnDark,
  missingSoft: 'rgba(255, 212, 59, 0.16)',
  missingText: hue.yellowOnDark,
  voteUp: hue.greenOnDark,
  voteUpSoft: 'rgba(111, 209, 143, 0.16)',
  error: hue.emberLight,
  errorSoft: 'rgba(242, 89, 79, 0.16)',
  info: hue.sage,
  onScrim: ramp.n0,
  photoScrim: 'rgba(4, 10, 12, 0.58)',
  onPhoto: 'rgba(255, 255, 255, 0.94)',
  scrim: 'rgba(3, 8, 10, 0.82)',
  overlay: 'rgba(3, 8, 10, 0.64)',

  glassFill: 'rgba(19, 34, 41, 0.72)',
  glassBorder: 'rgba(246, 241, 239, 0.14)',
  glassHighlight: 'rgba(255, 255, 255, 0.16)',
  inverseSurface: '#F6F1EF',
  onInverseSurface: '#0B1418',
  onInverseSurfaceMuted: 'rgba(11, 20, 24, 0.70)',
  shadow: 'rgba(0, 0, 0, 0.60)',
} as const;

export const spacing = { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48, 16: 64 } as const;
// Two corner values, and only two:
//   control  10pt for 32–44pt rows, inputs, buttons and chips — a soft
//            rectangle, never a full pill. A pill on every control is the
//            shape that makes an interface read as templated.
//   card     32pt: plates are rounded rectangles, not rectangles.
//   sheet    36pt: the largest surface carries the largest curve.
// 999 survives as `pill` ONLY for the dock's own geometry (the SVG's 30pt
// radius on a 60pt pill is exactly a pill), capsules and avatars.
//
// Why 32 and not 50: a radius is clamped to half the element's shorter side, so
// on the app's most common plate (an 84–96pt row) a 50pt radius IS a capsule —
// the corners eat the straight edges and the shape stops reading as a
// rectangle at all. 32 is the roundest value that still leaves a visible
// straight edge above and below, on every plate down to the 76pt sheet option.
// It is one constant: raise it if you want the capsules back.
export const radius = { control: 16, card: 32, sheet: 36, pill: 999 } as const;
/** @deprecated aliases kept so screens compile while they migrate. */
export const legacyRadius = { sm: 8, md: 10, input: radius.control, card: radius.card, chip: radius.control } as const;

export type Theme = { readonly [K in keyof typeof light]: string };
export type ThemeName = 'light' | 'dark';

// ── Palette guard data ────────────────────────────────────────────────────
// `themeTokens.test.ts` uses these to assert that the system stayed inside the
// four sanctioned families instead of drifting into a fifth accent.
export const allowedHueFamilies = {
  ember: ['#DB1A1A', '#B81515', '#FBE8E8', '#F2594F'],
  teal: ['#2C687B', '#235260', '#E4EFF1'],
  sage: ['#8CC7C4', '#E4F2F1', '#1F5A66', '#A9D9D6'],
  ochre: ['#8A5200', '#B4721A', '#FBF0DC', '#F0B45A', '#F5C679'],
  yellow: ['#E0AC00', '#7D5C00', '#FFF3B8', '#FFD43B'],
  darkStage: ['#0B1418', '#132229', '#1A2E36', '#24404A', '#F6F1EF', '#9DB0B6', '#062A2E'],
} as const;
