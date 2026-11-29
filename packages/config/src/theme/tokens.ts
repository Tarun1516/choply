// Choply Design System v5.0 — the fresh-kitchen world.
// Cream paper ground, deep leaf-green primary, purple for AI presence. Card-based
// plates with soft depth. Source of truth: Design-handoff-review (open-design export).
export const palette = {
  // Brand — accents (pinned intent)
  green:      '#2F8F47', // Primary — fresh leaf green plate
  greenDark:  '#246E37', // Primary pressed
  greenSoft:  '#E0F2E5', // Primary soft wash
  greenBright: '#33A354', // Gradient top edge
  greenDeep:  '#23853F', // Gradient bottom edge
  mint:       '#5FAF6E', // Secondary
  brandSecondary: '#170249', // Figma & SVG redesign secondary (buttons, cards, tags)
  brandSecondarySoft: 'rgba(23, 2, 73, 0.08)',
  brandSecondaryBorder: 'rgba(23, 2, 73, 0.20)',
  canvasBg:   '#D5CCCC', // Redesign canvas background tone
  purple:     '#5B3FD4', // AI accent
  purpleDark: '#46308F', // AI pressed
  purpleSoft: '#ECE9FB', // AI soft wash
  // Neutrals — the warm cream stock (light)
  paper:      '#FAF6F5', // Background – warm cream
  paperSurface: '#FFFFFF', // Surface – plates, cards, sheets
  paperMuted: '#F1EAE9', // Surface Muted – neutral input/chip fills
  flour:      '#F5F0E9', // Reserved warm porcelain
  ink:        '#231F20', // Text Primary – warm near-black
  inkSecondary: '#6B6063', // Text Secondary
  inverse:    '#FFFFFF',
  hairline:   '#E6DCDD', // Border / hairline
  herb:       '#16A34A', // Success
  ghee:       '#D97706', // Warning
  chili:      '#DC2626', // Error
  steamBlue:  '#0F766E', // Info
  starGold:   '#F7C873', // Rating mark on photo scrim
  heartRose:  '#F2A99E', // Favorite heart on photo scrim
  // Dark mode
  darkBg:        '#141014',
  darkSurface:   '#221C22',
  darkElevated:  '#2E2630',
  darkPrimary:   '#55C97B',
  darkAi:        '#8F7AE8',
  darkText:      '#FAF7F8',
  darkTextSub:   '#A99CA6',
  darkBorder:    '#463A44',
  darkPrimarySoft: '#1D3A27',
  darkAiSoft:      '#2A223F',
  darkPrimaryPressed: '#2F8F47',
} as const;

/** Semantic tokens — components must consume these, never raw palette values. */
export const light = {
  bg:            '#FFFFFF', // Primary is white for light theme
  surface:       '#FFFFFF',
  surfaceMuted:  '#F6F5F8',
  border:        'rgba(23, 2, 73, 0.12)',
  text:          '#170249',
  textSecondary: 'rgba(23, 2, 73, 0.65)',
  textInverse:   '#FFFFFF',
  onScrim:       '#FFFFFF',
  primary:       '#FFFFFF', // Primary colour: white for light theme
  primaryPressed:'#F2EFF7',
  primarySoft:   '#FAF9FC',
  onPrimary:     '#170249',
  primaryText:   '#170249',
  secondary:     palette.brandSecondary, // Secondary colour: #170249
  secondaryText: palette.brandSecondary,
  onSecondary:   palette.inverse,
  brandSecondary: palette.brandSecondary,
  onBrandSecondary: palette.inverse,
  brandSecondarySoft: palette.brandSecondarySoft,
  brandSecondaryBorder: palette.brandSecondaryBorder,
  canvasBg:      '#FFFFFF',
  onWarning:     '#241B12',
  onError:       palette.inverse,
  onSuccess:     palette.inverse,
  ai:            palette.purple,
  aiPressed:     palette.purpleDark,
  aiSoft:        palette.purpleSoft,
  onAi:          palette.inverse,
  success:       palette.herb,
  warning:       palette.ghee,
  warningText:   '#92400E',
  error:         palette.chili,
  errorPressed:  '#B91C1C',
  info:          palette.steamBlue,
  onPrimarySoft: 'rgba(255,255,255,0.16)',
  photoScrim:    'rgba(0,0,0,0.45)',
  onPhoto:       'rgba(255,255,255,0.85)',
  onPhotoShadow: 'rgba(0,0,0,0.35)',
  chipScrim:     'rgba(18,13,8,0.35)',
  scrim:         'rgba(0,0,0,0.70)',
  overlay:       'rgba(24,20,16,0.52)',
  // Liquid-glass surface tokens — frosted fill, hairline edge, top rim-light.
  glassFill:     'rgba(255,255,255,0.78)',
  glassBorder:   'rgba(23, 2, 73, 0.12)',
  glassHighlight: 'rgba(255,255,255,0.72)',
  inverseSurface: '#170249',
  onInverseSurface: '#FFFFFF',
  onInverseSurfaceMuted: 'rgba(255, 255, 255, 0.70)',
} as const;

export const dark = {
  bg:            '#000000', // Primary is black for dark theme
  surface:       '#0D0D12',
  surfaceMuted:  '#161520',
  border:        'rgba(255, 255, 255, 0.15)',
  text:          '#FFFFFF',
  textSecondary: 'rgba(255, 255, 255, 0.70)',
  textInverse:   '#170249',
  onScrim:       '#FFFFFF',
  primary:       '#000000', // Primary colour: black for dark theme
  primaryPressed:'#1A1A24',
  primarySoft:   '#12111A',
  onPrimary:     '#FFFFFF',
  primaryText:   '#FFFFFF',
  secondary:     palette.brandSecondary, // Secondary colour: #170249
  secondaryText: '#8E7AB5',
  onSecondary:   palette.inverse,
  brandSecondary: palette.brandSecondary,
  onBrandSecondary: palette.inverse,
  brandSecondarySoft: 'rgba(23, 2, 73, 0.25)',
  brandSecondaryBorder: 'rgba(23, 2, 73, 0.50)',
  canvasBg:      '#000000',
  onWarning:     '#241B12',
  onError:       palette.inverse,
  onSuccess:     palette.inverse,
  ai:            palette.darkAi,
  aiPressed:     '#A89AE9',
  aiSoft:        palette.darkAiSoft,
  onAi:          '#140E24',
  success:       palette.herb,
  warning:       palette.ghee,
  warningText:   '#F2B25E',
  error:         palette.chili,
  errorPressed:  '#EF4444',
  info:          '#38D4BE',
  onPrimarySoft: 'rgba(255,255,255,0.16)',
  photoScrim:    'rgba(0,0,0,0.45)',
  onPhoto:       'rgba(255,255,255,0.85)',
  onPhotoShadow: 'rgba(0,0,0,0.35)',
  chipScrim:     'rgba(18,13,8,0.62)',
  scrim:         'rgba(0,0,0,0.70)',
  overlay:       'rgba(24,20,16,0.64)',
  glassFill:     'rgba(23, 2, 73, 0.35)',
  glassBorder:   'rgba(255,255,255,0.14)',
  glassHighlight: 'rgba(255,255,255,0.10)',
  inverseSurface: '#170249',
  onInverseSurface: '#FFFFFF',
  onInverseSurfaceMuted: 'rgba(255, 255, 255, 0.70)',
} as const;

export const spacing = { 0:0, 1:4, 2:8, 3:12, 4:16, 5:20, 6:24, 8:32, 10:40, 12:48, 16:64 } as const;
// Fresh-kitchen radii: rounded plates and pills. sm = chips/glyph beds,
// md = inputs/buttons, card = surface plates, sheet = bottom sheets, chip = pill.
export const radius  = { sm: 10, md: 14, card: 16, sheet: 20, chip: 999 } as const;

/** Soft card depth — subtle, warm shadow (design elev-1/elev-3). */
export const elevation = {
  card: {
    shadowColor: '#1C1917',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
  },
  raised: {
    shadowColor: '#1C1917',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.10,
    shadowRadius: 12,
    elevation: 4,
  },
  sheet: {
    shadowColor: '#1A140E',
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.18,
    shadowRadius: 28,
    elevation: 10,
  },
  fab: {
    shadowColor: '#1C1917',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.24,
    shadowRadius: 16,
    elevation: 8,
  },
} as const;

/** Dark-mode elevation: shadows near-invisible; hairline grid takes over. */
export const elevationDark = {
  card: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.4,
    shadowRadius: 3,
    elevation: 2,
  },
  raised: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 12,
    elevation: 4,
  },
  sheet: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.5,
    shadowRadius: 28,
    elevation: 12,
  },
  fab: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.5,
    shadowRadius: 16,
    elevation: 8,
  },
} as const;

/** Pick the elevation set for the resolved theme mode. */
export function elevationFor(mode: 'light' | 'dark') {
  return mode === 'dark' ? elevationDark : elevation;
}

/** Semantic token surface — same keys for light/dark, string values. */
export type Theme = { readonly [K in keyof typeof light]: string };
