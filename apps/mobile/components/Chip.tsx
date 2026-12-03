// Chip: pill-shaped tag/filter with optional selected state. Filter chips gain
// a check glyph when selected; status/ai/tag variants cover the remaining
// design-system chip roles (docs/11 §6.2).
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { radius } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Icon, { type IconName } from './Icon';
import AppText from '@/components/AppText';
import MotionPressable from '@/lib/motion/MotionPressable';

export type ChipVariant = 'filter' | 'status' | 'ai' | 'tag';
export type ChipTone = 'success' | 'warning' | 'error';

export interface ChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  /** Disables interaction; reduces opacity to 0.4. */
  disabled?: boolean;
  variant?: ChipVariant;
  /** Status tint; only used when `variant="status"`. */
  tone?: ChipTone;
  /** Optional 16-pt leading glyph. */
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
  /** A11y label override. Defaults to `label`. */
  accessibilityLabel?: string;
}

export default function Chip({
  label,
  selected = false,
  onPress,
  disabled = false,
  variant = 'filter',
  tone = 'success',
  icon,
  style,
  accessibilityLabel,
}: ChipProps) {
  const theme = useTheme();
  const isSelected = variant === 'filter' && selected;
  const styles = makeStyles(theme, variant, isSelected, tone, disabled);
  const leadingIcon = isSelected ? 'check' : (icon ?? (variant === 'ai' ? 'brain' : undefined));
  return (
    <MotionPressable
      onPress={onPress}
      disabled={disabled || !onPress}
      style={[styles.chip, style]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected, disabled }}
    >
      {variant === 'status' ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.tint]} />
      ) : null}
      {leadingIcon ? (
        <Icon name={leadingIcon} size={isSelected ? 14 : 16} color={styles.foreground} />
      ) : null}
      <AppText style={styles.text}>{label}</AppText>
    </MotionPressable>
  );
}

interface Styles {
  chip: ViewStyle;
  tint: ViewStyle;
  text: TextStyle;
  foreground: string;
}

function makeStyles(
  theme: ReturnType<typeof useTheme>,
  variant: ChipVariant,
  selected: boolean,
  tone: ChipTone,
  disabled: boolean,
): Styles {
  const toneColor = { success: theme.success, warning: theme.warning, error: theme.error }[tone];
  const colors: Record<ChipVariant, { bg: string; fg: string; border: string; borderWidth: number }> = {
    filter: selected
      ? { bg: theme.primary, fg: theme.onPrimary, border: 'transparent', borderWidth: 0 }
      : { bg: theme.surface, fg: theme.text, border: theme.border, borderWidth: 1 },
    status: { bg: 'transparent', fg: toneColor, border: 'transparent', borderWidth: 0 },
    ai: { bg: theme.aiSoft, fg: theme.ai, border: 'transparent', borderWidth: 0 },
    tag: { bg: 'transparent', fg: theme.text, border: theme.border, borderWidth: 1 },
  };
  const c = colors[variant];
  return {
    chip: {
      height: 32,
      paddingHorizontal: 12,
      borderRadius: radius.control,
      borderWidth: c.borderWidth,
      borderColor: c.border,
      backgroundColor: c.bg,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      alignSelf: 'flex-start',
      overflow: 'hidden',
      opacity: disabled ? 0.4 : 1,
    },
    tint: { backgroundColor: toneColor, opacity: 0.12 },
    text: { ...typeScale.captionStrong, color: c.fg },
    foreground: c.fg,
  };
}
