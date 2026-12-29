// Semantic tokens for the app, derived from the theme in @uneats/config.
// Screens read these through useTheme(); they never write a hex themselves.
//
// The look: white or near-black page, flat plates with a 1px border, square
// corners, hard offset shadows, one red for the action, JetBrains Mono.
// Authority: apps/mobile/DESIGN.md.
import { radius, shadows, spacing, themeColors, trackingEm } from '@uneats/config/theme';

export { radius, shadows, spacing, themeColors, trackingEm };

/** #RRGGBB + alpha → rgba(), so every tint traces back to a theme colour. */
function alpha(hex: string, a: number): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

// Two derived values, both for legibility on the dark page. The theme's own red
// reads 3.3:1 as text there, so red TEXT takes a lighter step of the same hue;
// filled plates keep the exact theme red. Muted text is lifted by four levels
// to clear 4.5:1 on the muted plate.
const DARK_RED_TEXT = '#F4453C';
const DARK_MUTED_TEXT = '#848484';

type Source = (typeof themeColors)[keyof typeof themeColors];

function semantic(c: Source, redText: string, mutedText: string, dark: boolean) {
  return {
    bg: c.background,
    surface: c.card,
    surfaceMuted: c.muted,
    popover: c.popover,
    input: c.input,
    border: c.border,
    ring: c.ring,
    text: c.foreground,
    textSecondary: mutedText,
    textInverse: c.background,

    // The high-contrast neutral: black on light, near-white on dark. Text on it
    // is `onInverseSurface`, never `onFilled`.
    ink: c.foreground,
    inkSoft: alpha(c.foreground, 0.07),
    inkBorder: alpha(c.foreground, 0.24),

    primary: c.primary,
    primaryPressed: c.accent,
    primarySoft: alpha(c.primary, dark ? 0.24 : 0.1),
    onPrimary: c.primaryForeground,
    onFilled: c.primaryForeground,
    primaryText: redText,

    secondary: c.secondary,
    secondaryPressed: c.chart2,
    secondarySoft: c.muted,
    onSecondary: c.secondaryForeground,
    secondaryText: c.foreground,

    // AI surfaces are the neutral inverse; the sparkle glyph says it is AI.
    ai: c.foreground,
    aiPressed: c.chart3,
    aiSoft: c.muted,
    onAi: c.background,

    // Status is carried by glyph and word; the theme has no green or amber.
    success: c.foreground,
    successSoft: c.muted,
    successText: c.foreground,
    warning: c.foreground,
    warningSoft: c.muted,
    warningText: c.foreground,
    missing: c.foreground,
    missingSoft: c.muted,
    missingText: c.foreground,
    voteUp: c.foreground,
    voteUpSoft: c.muted,
    error: redText,
    errorSoft: alpha(c.primary, dark ? 0.24 : 0.1),
    destructive: c.destructive,
    onDestructive: c.destructiveForeground,
    info: c.foreground,

    sidebar: c.sidebar,
    sidebarText: c.sidebarForeground,
    sidebarAccent: c.sidebarAccent,
    sidebarAccentText: dark ? redText : c.sidebarAccentForeground,
    sidebarBorder: c.sidebarBorder,

    chart1: c.chart1,
    chart2: c.chart2,
    chart3: c.chart3,
    chart4: c.chart4,
    chart5: c.chart5,

    // Over photographs and camera frames: black and white in both themes.
    onScrim: '#FFFFFF',
    photoScrim: 'rgba(0, 0, 0, 0.60)',
    onPhoto: 'rgba(255, 255, 255, 0.96)',
    scrim: 'rgba(0, 0, 0, 0.76)',
    overlay: 'rgba(0, 0, 0, 0.60)',

    // There is no glass in this theme: floating chrome is an opaque plate.
    glassFill: c.popover,
    glassBorder: c.border,
    glassHighlight: c.border,
    inverseSurface: c.foreground,
    onInverseSurface: c.background,
    onInverseSurfaceMuted: alpha(c.background, 0.74),
    shadow: '#000000',
  } as const;
}

export type Theme = { readonly [K in keyof ReturnType<typeof semantic>]: string };
export type ThemeName = 'light' | 'dark';

export const light: Theme = semantic(themeColors.light, themeColors.light.primary, themeColors.light.mutedForeground, false);
export const dark: Theme = semantic(themeColors.dark, DARK_RED_TEXT, DARK_MUTED_TEXT, true);
