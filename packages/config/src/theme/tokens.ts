// Choply Design System v1.0 — LOCKED brand tokens. Do not edit values.
// Source of truth: docs/11-Design-System.md §2.6

export const palette = {
  // Brand — light
  saffron:      '#E85D04', // Primary – Ember Saffron
  tandoorClay:  '#BB4D00', // Primary Dark – pressed states, gradient end
  paprikaMist:  '#FFF0E6', // Primary Soft – chips, selected rows
  turmeric:     '#F4A261', // Secondary – highlights, streaks, badges
  curryTeal:    '#0F766E', // AI Accent – Curry Leaf Teal
  aiSoft:       '#E6F4F1', // AI message bubbles, partner panel
  flour:        '#FFFBF7', // Background – Warm Flour
  cream:        '#FFFFFF', // Surface – Card Cream
  muted:        '#F5EDE6', // Surface Muted – input fills
  castIron:     '#1C1917', // Text Primary
  cocoa:        '#57534E', // Text Secondary
  inverse:      '#FFFFFF', // Text Inverse (on primary)
  borderWarm:   '#E7E0D8', // Border / Divider
  herb:         '#16A34A', // Success
  ghee:         '#D97706', // Warning
  chili:        '#DC2626', // Error / destructive
  steamBlue:    '#0284C7', // Info (rare)

  // Dark mode — locked
  darkBg:        '#0C0A09',
  darkSurface:   '#1C1917',
  darkElevated:  '#292524',
  darkPrimary:   '#FB923C', // brighter ember for OLED
  darkAi:        '#2DD4BF',
  darkText:      '#FAFAF9',
  darkTextSub:   '#A8A29E',
  darkBorder:    '#44403C',
  // Dark derivatives (not locked — derived per DS rules)
  darkPrimarySoft: '#3B1E0E',
  darkAiSoft:      '#123331',
  darkPrimaryPressed: '#FDBA74',

  // Gradient stops (locked)
  gradPrimaryStart: '#E85D04',
  gradPrimaryEnd:   '#F4A261',
  gradAiStart:      '#0F766E',
  gradAiEnd:        '#14B8A6',
  gradDarkHeroStart:'#1C1917',
  gradDarkHeroEnd:  '#7C2D12',
} as const;

/** Semantic tokens — components must consume these, never raw palette values. */
export const light = {
  bg:            palette.flour,
  surface:       palette.cream,
  surfaceMuted:  palette.muted,
  border:        palette.borderWarm,
  text:          palette.castIron,
  textSecondary: palette.cocoa,
  textInverse:   palette.inverse,
  onScrim:       palette.inverse,      // text on the 70% black subtitle scrim — intentionally not inverted
  primary:       palette.saffron,
  primaryPressed:palette.tandoorClay,
  primarySoft:   palette.paprikaMist,
  onPrimary:     palette.inverse,      // white text on saffron (bold ≥14pt only — see §10)
  primaryText:   palette.tandoorClay,  // saffron-family TEXT on light bg (small labels use this, never #E85D04)
  secondary:     palette.turmeric,
  secondaryText: '#B45309',            // amber-700: turmeric is a fill, never small text (2.1:1)
  onSecondary:   palette.castIron,     // dark text on turmeric (white fails contrast)
  // warning/error are FIXED colours in both themes (ghee/chili are not re-tinted
  // for dark mode), so their foreground must be fixed too — a flipping token
  // would put near-white on amber in dark mode, where it measures 3.05:1 and
  // fails AA. Measured: ghee needs castIron (5.49:1), chili needs white (4.83:1).
  onWarning:     palette.castIron,     // dark text on ghee (white is 3.19:1 — fails)
  onError:       palette.inverse,      // white text on chili (castIron is 3.62:1 — fails)
  onSuccess:     palette.inverse,      // white text on herb (6.06:1)
  ai:            palette.curryTeal,
  aiPressed:     '#0B5E58',            // AI button pressed — teal darkened (spec §6.1)
  aiSoft:        palette.aiSoft,
  onAi:          palette.inverse,
  success:       palette.herb,
  warning:       palette.ghee,
  warningText:   '#B45309',            // amber-700: ghee text is 3.4:1, icons/fills only
  error:         palette.chili,
  errorPressed:  '#B91C1C',            // destructive button pressed — chili darkened (spec §6.1)
  info:          palette.steamBlue,
  scrim:         'rgba(0,0,0,0.70)',   // subtitle scrim — locked at 70% black
  overlay:       'rgba(28,25,23,0.45)',// sheet backdrop
} as const;

export const dark = {
  bg:            palette.darkBg,
  surface:       palette.darkSurface,
  surfaceMuted:  palette.darkElevated,
  border:        palette.darkBorder,
  text:          palette.darkText,
  textSecondary: palette.darkTextSub,
  // Deliberately NOT inverted: its only use is text on the black scrim of the
  // live-session subtitles, which is white-on-dark in both modes. The old
  // castIron value made subtitles near-black on black (~1.2:1).
  textInverse:   palette.inverse,
  onScrim:       palette.inverse,      // text on the 70% black subtitle scrim — intentionally not inverted
  primary:       palette.darkPrimary,
  primaryPressed:palette.darkPrimaryPressed,
  primarySoft:   palette.darkPrimarySoft,
  onPrimary:     palette.castIron,     // dark text on bright ember (8.75:1 — safe at any size)
  primaryText:   palette.darkPrimary,
  secondary:     palette.turmeric,
  secondaryText: '#F59E0B',            // amber-500: amber-700 is only 3.5:1 on dark surfaces
  onSecondary:   palette.castIron,
  // ghee/chili are not re-tinted for dark mode, so their foregrounds stay
  // fixed too — see the light block for the measured contrast.
  onWarning:     palette.castIron,     // ghee + dark text (5.49:1)
  onError:       palette.inverse,      // chili + white text (4.83:1)
  onSuccess:     palette.inverse,      // herb + white text (6.06:1)
  ai:            palette.darkAi,
  aiPressed:     '#5EEAD4',            // AI button pressed — brightened teal on dark (spec §6.1)
  aiSoft:        palette.darkAiSoft,
  onAi:          palette.darkBg,       // dark text on bright teal (10.6:1)
  success:       palette.herb,
  warning:       palette.ghee,
  warningText:   '#F59E0B',            // amber-500: amber-700 is only 3.5:1 on dark surfaces
  error:         palette.chili,
  errorPressed:  '#B91C1C',            // destructive button pressed — chili darkened (spec §6.1)
  info:          palette.steamBlue,
  scrim:         'rgba(0,0,0,0.70)',
  overlay:       'rgba(0,0,0,0.60)',
} as const;

export const gradients = {
  primary:  [palette.gradPrimaryStart, palette.gradPrimaryEnd] as const,
  ai:       [palette.gradAiStart, palette.gradAiEnd] as const,
  darkHero: [palette.gradDarkHeroStart, palette.gradDarkHeroEnd] as const,
} as const;

export const spacing = { 0:0, 1:4, 2:8, 3:12, 4:16, 5:20, 6:24, 8:32, 10:40, 12:48, 16:64 } as const;
export const radius  = { sm:8, md:12, card:16, sheet:24, chip:999 } as const;

/** Warm-tinted elevation (§4.3). Dark mode replaces most of these with a 1-pt border. */
export const elevation = {
  card: {
    shadowColor: palette.castIron,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  raised: {
    shadowColor: palette.castIron,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.10,
    shadowRadius: 16,
    elevation: 4,
  },
  sheet: {
    shadowColor: palette.castIron,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.16,
    shadowRadius: 24,
    elevation: 8,
  },
  fab: {
    shadowColor: palette.saffron,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 6,
  },
} as const;

/** Dark-mode elevation: shadows disappear on OLED, so card/raised rely on the
 *  1-pt dark border; sheets keep a deep shadow; the FAB warms to darkPrimary. */
export const elevationDark = {
  card: {},
  raised: {},
  sheet: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.5,
    shadowRadius: 24,
    elevation: 8,
  },
  fab: {
    shadowColor: palette.darkPrimary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.30,
    shadowRadius: 12,
    elevation: 6,
  },
} as const;

/** Pick the elevation set for the resolved theme mode (docs/11 §4.3). */
export function elevationFor(mode: 'light' | 'dark') {
  return mode === 'dark' ? elevationDark : elevation;
}

/** Semantic token surface — same keys for light/dark, string values (literals vary per mode). */
export type Theme = { readonly [K in keyof typeof light]: string };