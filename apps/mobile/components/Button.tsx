// Button: themed pressable supporting primary/gradient/secondary/ai/danger/ghost
// variants with a built-in loading spinner state. Heights, radii and colours
// come from the shared design tokens (docs/11 §6.1).
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { gradients, radius, typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useReducedMotion } from '@/lib/theme/useAccessibilityPrefs';
import AppText from '@/components/AppText';

export type ButtonVariant = 'primary' | 'gradient' | 'secondary' | 'ai' | 'danger' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  /** Optional leading icon (rendered as a node). */
  leadingIcon?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** a11y override; defaults to label. */
  accessibilityLabel?: string;
  testID?: string;
}

export default function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  leadingIcon,
  style,
  accessibilityLabel,
  testID,
}: ButtonProps) {
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const isInactive = disabled || loading;
  const styles = makeStyles(theme, variant, size, isInactive);
  return (
    <Pressable
      onPress={onPress}
      disabled={isInactive}
      hitSlop={size === 'sm' ? 8 : undefined}
      android_ripple={{ color: theme.overlay }}
      style={({ pressed }) => [
        styles.base,
        pressed && (reduceMotion ? styles.pressedReduced : styles.pressed),
        style,
      ]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isInactive, busy: loading }}
      testID={testID}
    >
      {({ pressed }) => (
        <>
          {variant === 'gradient' ? (
            <LinearGradient
              colors={gradients.primary}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={[StyleSheet.absoluteFill, pressed && styles.gradientPressed]}
              pointerEvents="none"
            />
          ) : null}
          <View style={styles.inner}>
            {loading ? (
              <ActivityIndicator color={styles.label.color} />
            ) : (
              <>
                {leadingIcon ? <View style={styles.iconWrap}>{leadingIcon}</View> : null}
                <AppText style={styles.label}>{label}</AppText>
              </>
            )}
          </View>
        </>
      )}
    </Pressable>
  );
}

interface Styles {
  base: ViewStyle;
  pressed: ViewStyle;
  pressedReduced: ViewStyle;
  gradientPressed: ViewStyle;
  inner: ViewStyle;
  iconWrap: ViewStyle;
  label: TextStyle;
}

function makeStyles(
  theme: ReturnType<typeof useTheme>,
  variant: ButtonVariant,
  size: ButtonSize,
  inactive: boolean,
): Styles {
  const sizing: Record<ButtonSize, { height: number; padH: number; label: TextStyle }> = {
    sm: { height: 36, padH: 16, label: typeScale.captionStrong },
    md: { height: 44, padH: 20, label: typeScale.bodyStrong },
    lg: {
      height: 52,
      padH: 24,
      label: { ...typeScale.bodyL, fontWeight: '600' },
    },
  };
  const s = sizing[size];
  const palette: Record<ButtonVariant, { bg: string; pressedBg: string; label: string; border: string; borderWidth: number }> = {
    primary: {
      bg: theme.primary,
      pressedBg: theme.primaryPressed,
      label: theme.onPrimary,
      border: 'transparent',
      borderWidth: 0,
    },
    gradient: {
      bg: 'transparent',
      pressedBg: 'transparent',
      label: theme.textInverse,
      border: 'transparent',
      borderWidth: 0,
    },
    secondary: {
      bg: 'transparent',
      pressedBg: theme.primarySoft,
      label: theme.primaryText,
      border: theme.secondary,
      borderWidth: 1.5,
    },
    ai: {
      bg: theme.ai,
      pressedBg: theme.aiPressed,
      label: theme.onAi,
      border: 'transparent',
      borderWidth: 0,
    },
    danger: {
      bg: theme.error,
      pressedBg: theme.errorPressed,
      label: theme.onError,
      border: 'transparent',
      borderWidth: 0,
    },
    ghost: {
      bg: 'transparent',
      pressedBg: theme.surfaceMuted,
      label: theme.text,
      border: 'transparent',
      borderWidth: 0,
    },
  };
  const v = palette[variant];
  return {
    base: {
      backgroundColor: v.bg,
      borderRadius: radius.chip,
      borderWidth: v.borderWidth,
      borderColor: v.border,
      height: s.height,
      paddingHorizontal: s.padH,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      opacity: inactive ? 0.4 : 1,
    },
    pressed: { backgroundColor: v.pressedBg, transform: [{ scale: 0.97 }] },
    pressedReduced: { backgroundColor: v.pressedBg, opacity: 0.85 },
    gradientPressed: { opacity: 0.9 },
    inner: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    iconWrap: { marginEnd: 4 },
    label: { ...s.label, color: v.label },
  };
}
