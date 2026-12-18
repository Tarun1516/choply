// The button variant table — the colour of every label and the plate under it.
//
// Pure and React-Native-free on purpose: `__tests__/buttonContrast.test.ts`
// imports this module directly and asserts the ratios, which it cannot do
// through `components/Button.tsx` (that pulls in React Native).
import type { Theme, ThemeName } from './tokens';
import { gradients, type GradientStops } from './surfaces';

export type ButtonVariant = 'action' | 'support' | 'ink' | 'inverse' | 'danger' | 'ai' | 'outline' | 'quiet';

export function buttonPalette(theme: Theme, mode: ThemeName): Record<
  ButtonVariant,
  { bg: string; fg: string; heldBg: string; rule?: string; ruleWidth?: number; plate?: GradientStops }
> {
  const lifts = gradients(theme, mode);
  return {
    // The lead. The only filled plate a screen gets. A filled plate always
    // carries white, in both themes (Theme.onFilled).
    action: { bg: theme.primary, fg: theme.onFilled, heldBg: theme.primaryPressed, plate: lifts.ember },
    // Strong secondary: an ink rule on paper. Deliberately not a second fill.
    support: { bg: theme.surface, fg: theme.text, heldBg: theme.surfaceMuted, rule: theme.ink, ruleWidth: 1.5 },
    ink: { bg: theme.ink, fg: theme.onFilled, heldBg: theme.primaryPressed, plate: lifts.ember },
    // On a dark hero (or an ember plate) the button goes light, so the label
    // must go ink. It previously used `onInverseSurface` for both, which in the
    // light theme is white-on-white — 1.00:1, a completely invisible CTA.
    inverse: { bg: theme.onPrimary, fg: theme.inverseSurface, heldBg: theme.surfaceMuted },
    // Destructive wears the system's maximum contrast as a border. The label
    // says "Delete"; the rule refuses to whisper it.
    danger: { bg: theme.surface, fg: theme.error, heldBg: theme.errorSoft, rule: theme.error, ruleWidth: 1.5 },
    ai: { bg: theme.aiSoft, fg: theme.text, heldBg: theme.secondarySoft, rule: theme.border, ruleWidth: 1 },
    outline: { bg: theme.surface, fg: theme.text, heldBg: theme.surfaceMuted },
    quiet: { bg: theme.surfaceMuted, fg: theme.text, heldBg: theme.border },
    };
}

