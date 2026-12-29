import { fontNames, themeColors } from './src/theme/tokens';

// NativeWind/Tailwind view of the same theme. Colour names match the shadcn
// tokens (`bg-background`, `text-muted-foreground`, ...); dark values are under
// `dark-*` for `dark:` variants.
const kebab = (name: string) => name.replace(/[A-Z0-9]+/g, (m) => `-${m.toLowerCase()}`);
const colors = Object.fromEntries([
  ...Object.entries(themeColors.light).map(([k, v]) => [kebab(k), v]),
  ...Object.entries(themeColors.dark).map(([k, v]) => [`dark-${kebab(k)}`, v]),
]);

const preset = {
  darkMode: 'class',
  theme: {
    extend: {
      colors,
      fontFamily: {
        sans: [fontNames.regular],
        mono: [fontNames.regular],
        'sans-sb': [fontNames.semibold],
        'sans-b': [fontNames.bold],
      },
    },
    borderRadius: { none: '0px', sm: '0px', DEFAULT: '0px', md: '0px', lg: '0px', xl: '0px', full: '0px' },
  },
};

export default preset;
