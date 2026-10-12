import { palette } from './src/theme/tokens';

const preset = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // semantic names; map dark variants via CSS variables or `dark:` classes
        saffron: palette.saffron,
        'tandoor-clay': palette.tandoorClay,
        'paprika-mist': palette.paprikaMist,
        turmeric: palette.turmeric,
        'curry-teal': palette.curryTeal,
        'ai-soft': palette.aiSoft,
        flour: palette.flour,
        cream: palette.cream,
        muted: palette.muted,
        'cast-iron': palette.castIron,
        cocoa: palette.cocoa,
        'border-warm': palette.borderWarm,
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
      borderRadius: { card: '16px', sheet: '24px', chip: '999px' },
      fontFamily: {
        display: ['Fraunces_600SemiBold'],
        sans: ['Inter_400Regular'],
        'sans-md': ['Inter_500Medium'],
        'sans-sb': ['Inter_600SemiBold'],
        devanagari: ['Mukta_400Regular'],
      },
    },
  },
};

export default preset;