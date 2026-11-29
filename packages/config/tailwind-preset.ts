import { palette } from './src/theme/tokens';

const preset = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // semantic names; map dark variants via CSS variables or `dark:` classes
        leaf: palette.green,
        'leaf-dark': palette.greenDark,
        'leaf-soft': palette.greenSoft,
        mint: palette.mint,
        'ai-purple': palette.purple,
        'ai-purple-soft': palette.purpleSoft,
        flour: palette.flour,
        cream: palette.paperSurface,
        muted: palette.paperMuted,
        'cast-iron': palette.ink,
        cocoa: palette.inkSecondary,
        'border-warm': palette.hairline,
        herb: palette.herb,
        ghee: palette.ghee,
        chili: palette.chili,
        'steam-blue': palette.steamBlue,
        // dark-only tokens
        'dark-bg': palette.darkBg,
        'dark-surface': palette.darkSurface,
        'dark-elevated': palette.darkElevated,
        'dark-primary': palette.darkPrimary,
        'dark-ai': palette.darkAi,
      },
      borderRadius: { sm: '10px', md: '14px', card: '16px', sheet: '20px', chip: '999px' },
      fontFamily: {
        sans: ['Inter_400Regular'],
        'sans-md': ['Inter_500Medium'],
        'sans-sb': ['Inter_600SemiBold'],
        devanagari: ['Mukta_400Regular'],
      },
    },
  },
};

export default preset;
