// The button variant table. Pure and React-Native-free so
// `__tests__/buttonContrast.test.ts` can assert the ratios.
import type { Theme, ThemeName } from './tokens';

export type ButtonVariant = 'action' | 'support' | 'ink' | 'inverse' | 'danger' | 'ai' | 'outline' | 'quiet';

export interface ButtonSpec {
  bg: string;
  fg: string;
  heldBg: string;
  rule: string;
  /** Casts the hard shadow and sinks into it when pressed. */
  raised: boolean;
}

export function buttonPalette(theme: Theme, _mode: ThemeName): Record<ButtonVariant, ButtonSpec> {
  const rule = theme.border;
  return {
    // The lead: the one red control on a screen.
    action: { bg: theme.primary, fg: theme.onPrimary, heldBg: theme.primaryPressed, rule, raised: true },
    support: { bg: theme.surface, fg: theme.text, heldBg: theme.surfaceMuted, rule, raised: true },
    // shadcn "secondary": black on light, charcoal on dark.
    ink: { bg: theme.secondary, fg: theme.onSecondary, heldBg: theme.secondaryPressed, rule, raised: true },
    // For sitting on a black hero or a red plate.
    inverse: { bg: '#FFFFFF', fg: '#0D0D0D', heldBg: '#CCCCCC', rule: '#000000', raised: true },
    danger: { bg: theme.destructive, fg: theme.onDestructive, heldBg: theme.primaryPressed, rule, raised: true },
    ai: { bg: theme.aiSoft, fg: theme.text, heldBg: theme.surface, rule, raised: false },
    outline: { bg: theme.bg, fg: theme.text, heldBg: theme.surfaceMuted, rule, raised: true },
    quiet: { bg: theme.surfaceMuted, fg: theme.text, heldBg: theme.surface, rule: 'transparent', raised: false },
  };
}
