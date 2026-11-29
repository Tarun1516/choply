import React from 'react';
import { Pressable, StyleSheet, ActivityIndicator, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import AppText from './AppText';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { haptics } from '@/lib/haptics';

export type ButtonVariant = 'action' | 'support' | 'ink' | 'outline' | 'quiet' | 'ai' | 'danger';

export interface ButtonProps extends Omit<PressableProps, 'style'> {
  label: string;
  variant?: ButtonVariant;
  loading?: boolean;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
}

/** Solid plates only — no gradients, no colored glows. */
export default function Button({
  label, variant = 'action', loading = false, icon, disabled, style, onPress, small, ...props
}: ButtonProps) {
  const theme = useTheme();
  const palette = {
    // `action` is the lead ink plate — used for every ordinary action.
    action: [theme.primary, theme.onPrimary, theme.primaryPressed],
    // `support` is the single saffron moment allowed on a screen.
    support: [theme.secondary, theme.onSecondary, theme.secondaryPressed],
    ink: [theme.ink, theme.onInverseSurface, theme.ink],
    ai: [theme.ai, theme.onAi, theme.aiPressed],
    danger: [theme.error, '#FFFFFF', theme.error],
    outline: [theme.surface, theme.text, theme.surfaceMuted],
    quiet: [theme.surfaceMuted, theme.text, theme.border],
  } as const;
  const [bg, fg, pressedBg] = palette[variant];

  return (
    <Pressable
      onPress={(e) => { if (disabled || loading) return; haptics.impact(); onPress?.(e); }}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.base,
        small && styles.small,
        { backgroundColor: pressed ? pressedBg : bg, borderColor: variant === 'outline' ? theme.border : 'transparent', opacity: disabled ? 0.45 : 1 },
        style,
      ]}
      {...props}
    >
      {loading ? <ActivityIndicator color={fg} size="small" /> : (
        <View style={styles.content}>
          {icon}
          <AppText style={[typeScale.titleMedium, { color: fg }, styles.label]}>{label}</AppText>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    height: 48, paddingHorizontal: spacing[5], borderRadius: radius.md,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1,
    minWidth: 120,
  },
  small: { height: 40, paddingHorizontal: spacing[4], minWidth: 0 },
  content: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  label: { fontSize: 15, fontWeight: '600' },
});
