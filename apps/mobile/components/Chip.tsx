// Chip: pill-shaped tag/filter with optional selected state. Used for cuisine
// filters, tag selection, and quick-pick options.
import { Pressable, Text, type StyleProp, type ViewStyle, type TextStyle } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

export interface ChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  /** Disables interaction; reduces opacity to 0.5. */
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  /** A11y label override. Defaults to `label`. */
  accessibilityLabel?: string;
}

export default function Chip({
  label,
  selected = false,
  onPress,
  disabled = false,
  style,
  accessibilityLabel,
}: ChipProps) {
  const theme = useTheme();
  const styles = makeStyles(theme, selected, disabled);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || !onPress}
      style={[styles.chip, style]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected, disabled }}
    >
      <Text style={styles.text}>{label}</Text>
    </Pressable>
  );
}

function makeStyles(theme: ReturnType<typeof useTheme>, selected: boolean, disabled: boolean): { chip: ViewStyle; text: TextStyle } {
  return {
    chip: {
      paddingHorizontal: 14,
      paddingVertical: 7,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: selected ? theme.primary : theme.border,
      backgroundColor: selected ? theme.primarySoft : theme.surface,
      opacity: disabled ? 0.5 : 1,
      alignSelf: 'flex-start',
    } as ViewStyle,
    text: {
      color: selected ? theme.primaryText : theme.text,
      fontSize: 13,
      fontWeight: '600' as const,
    },
  };
}
