// The Uneats theme: the shadcn light/dark token sets, converted from oklch to
// sRGB hex because React Native cannot parse oklch. Each value names its source.
// This is the only place colours are declared. The app derives its semantic
// tokens from these in apps/mobile/lib/theme/tokens.ts.

export const themeColors = {
  light: {
    background: '#FFFFFF',        // oklch(1 0 0)
    foreground: '#0D0D0D',        // oklch(0.1579 0 0)
    card: '#DCDBDB',              // oklch(0.8922 0.0011 17.18)
    popover: '#D9D9D9',           // oklch(0.8845 0 0)
    primary: '#9C1616',           // oklch(0.4463 0.1678 27.48)
    primaryForeground: '#FFFFFF',
    secondary: '#000000',         // oklch(0 0 0)
    secondaryForeground: '#F2F2F2',
    muted: '#CCCCCC',             // oklch(0.8452 0 0)
    mutedForeground: '#4D4D4D',   // oklch(0.4184 0 0)
    accent: '#A32929',            // oklch(0.476 0.159 25.64)
    accentForeground: '#FFFFFF',
    destructive: '#8A0F0F',       // oklch(0.405 0.1551 27.81)
    destructiveForeground: '#FFFFFF',
    border: '#191919',            // oklch(0.2156 0 0)
    input: '#D1D1D1',             // oklch(0.861 0 0)
    ring: '#9C1616',
    chart1: '#AD1F1F', chart2: '#333333', chart3: '#666666', chart4: '#6C1313', chart5: '#191919',
    sidebar: '#D9D9D9',
    sidebarForeground: '#0D0D0D',
    sidebarPrimary: '#9C1616',
    sidebarAccent: '#BFBFBF',     // oklch(0.8054 0 0)
    sidebarAccentForeground: '#9C1616',
    sidebarBorder: '#333333',
  },
  dark: {
    background: '#050505',        // oklch(0.1157 0 0)
    foreground: '#EBEBEB',        // oklch(0.9389 0 0)
    card: '#0D0D0D',              // oklch(0.1579 0 0)
    popover: '#0D0D0D',
    primary: '#C11615',           // oklch(0.5164 0.2011 28.14)
    primaryForeground: '#FFFFFF',
    secondary: '#1F1F1F',         // oklch(0.2376 0 0)
    secondaryForeground: '#E5E5E5',
    muted: '#191919',             // oklch(0.2156 0 0)
    mutedForeground: '#808080',   // oklch(0.5982 0 0)
    accent: '#821717',            // oklch(0.3956 0.142 26.69)
    accentForeground: '#FFFFFF',
    destructive: '#790606',       // oklch(0.3658 0.1447 28.45)
    destructiveForeground: '#FFFFFF',
    border: '#404040',            // oklch(0.3705 0 0)
    input: '#141414',             // oklch(0.193 0 0)
    ring: '#C11615',
    chart1: '#C11615', chart2: '#595959', chart3: '#8C8C8C', chart4: '#8A0F0F', chart5: '#262626',
    sidebar: '#0A0A0A',
    sidebarForeground: '#D9D9D9',
    sidebarPrimary: '#C11615',
    sidebarAccent: '#191919',
    sidebarAccentForeground: '#E61A1A', // oklch(0.5875 0.2303 28.26)
    sidebarBorder: '#333333',
  },
} as const;

/** --spacing: 0.25rem */
export const spacing = { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48, 16: 64 } as const;

/** --radius: 0rem. Square everywhere, including `pill`. */
export const radius = { control: 0, card: 0, sheet: 0, pill: 0 } as const;

/** --shadow-*: hard offset shadows, as CSS/React Native `boxShadow` strings. */
export const shadows = {
  light: {
    xs: '3px 3px 0px 0px rgba(0,0,0,0.5)',
    sm: '3px 3px 0px 0px rgba(0,0,0,1), 3px 1px 2px -1px rgba(0,0,0,1)',
    md: '3px 3px 0px 0px rgba(0,0,0,1), 3px 2px 4px -1px rgba(0,0,0,1)',
    lg: '3px 3px 0px 0px rgba(0,0,0,1), 3px 4px 6px -1px rgba(0,0,0,1)',
  },
  dark: {
    xs: '5px 5px 0px 1px rgba(0,0,0,0.5)',
    sm: '5px 5px 0px 1px rgba(0,0,0,1), 5px 1px 2px 0px rgba(0,0,0,1)',
    md: '5px 5px 0px 1px rgba(0,0,0,1), 5px 2px 4px 0px rgba(0,0,0,1)',
    lg: '5px 5px 0px 1px rgba(0,0,0,1), 5px 4px 6px 0px rgba(0,0,0,1)',
  },
} as const;

/** --tracking-normal: -0.01em */
export const trackingEm = -0.01;

export const fontNames = {
  regular: 'JetBrainsMono_400Regular',
  semibold: 'JetBrainsMono_600SemiBold',
  bold: 'JetBrainsMono_700Bold',
} as const;
