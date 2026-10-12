// Button: themed pressable supporting primary/secondary/ghost/danger variants
// with a built-in loading spinner state. All sizes use theme tokens for radii
// and colors.
import { ActivityIndicator, Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  /** Optional leading icon (rendered as a node). */
  leadingIcon?: React.ReactNode;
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
  const styles = makeStyles(theme, variant, size);
  const isInactive = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={isInactive}
      style={({ pressed }) => [styles.base, pressed && styles.pressed, style]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isInactive, busy: loading }}
      testID={testID}
    >
      <View style={styles.inner}>
        {loading ? (
          <ActivityIndicator color={styles.label.color} />
        ) : (
          <>
            {leadingIcon ? <View style={styles.iconWrap}>{leadingIcon}</View> : null}
            <Text style={styles.label}>{label}</Text>
          </>
        )}
      </View>
    </Pressable>
  );
}

interface Styles {
  base: ViewStyle;
  pressed: ViewStyle;
  inner: ViewStyle;
  iconWrap: ViewStyle;
  label: { color: string; fontSize: number; fontWeight: '600' | '700' };
}

function makeStyles(theme: ReturnType<typeof useTheme>, variant: ButtonVariant, size: ButtonSize): Styles {
  const sizing: Record<ButtonSize, { padV: number; padH: number; font: number }> = {
    sm: { padV: 8, padH: 12, font: 13 },
    md: { padV: 12, padH: 18, font: 15 },
    lg: { padV: 16, padH: 22, font: 17 },
  };
  const s = sizing[size];
  const bg =
    variant === 'primary' ? theme.primary
    : variant === 'secondary' ? theme.surface
    : variant === 'danger' ? theme.error
    : 'transparent';
  const border =
    variant === 'secondary' ? theme.border : 'transparent';
  const labelColor =
    variant === 'primary' ? theme.onPrimary
    : variant === 'danger' ? theme.onPrimary
    : variant === 'secondary' ? theme.text
    : theme.primary;
  return {
    base: {
      backgroundColor: bg,
      borderRadius: 12,
      paddingVertical: s.padV,
      paddingHorizontal: s.padH,
      borderWidth: variant === 'secondary' ? 1 : 0,
      borderColor: border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pressed: { opacity: 0.85 },
    inner: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    iconWrap: { marginRight: 4 },
    label: { color: labelColor, fontSize: s.font, fontWeight: '700' },
  };
}
