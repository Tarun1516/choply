import React from 'react';
import { Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import AppText from './AppText';
import Icon from './Icon';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { haptics } from '@/lib/haptics';
import { translateLiteral } from '@/lib/i18n';


interface TagProps extends Omit<PressableProps, 'style'> {
  style?: StyleProp<ViewStyle>;
  label: string;
  /** Single-select filter: fills the plate and shows a tick. */
  selected?: boolean;
  /** Multi-select (a tag the cook is adding): shows a close glyph when on. */
  removable?: boolean;
  icon?: React.ComponentProps<typeof Icon>['name'];
}

/**
 * Filter chip. The selected state is a filled espresso plate with a tick —
 * state is never carried by colour alone. Corners are `radius.control`, not a
 * full pill: a pill on every chip, button and input is what makes a screen
 * read as a template.
 */
export default function Tag({ label, selected = false, removable = false, icon, style, onPress, ...props }: TagProps) {
  const theme = useTheme();
  const on = theme.ink;
  const fg = theme.onInverseSurface;
  const text = translateLiteral(label);
  return (
    <Pressable
      onPress={(e) => { haptics.selection(); onPress?.(e); }}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={text}
      style={({ pressed }) => [
        styles.tag,
        {
          backgroundColor: selected ? on : theme.surface,
          borderColor: selected ? on : theme.border,
          opacity: pressed ? 0.72 : 1,
        },
        style,
      ]}
      {...props}
    >
      {icon && !selected ? <Icon name={icon} size={14} color={theme.textSecondary} /> : null}
      {selected && !removable ? <Icon name="check" size={14} color={fg} /> : null}
      <AppText style={[typeScale.captionStrong, { color: selected ? fg : theme.textSecondary }]}>
        {text}
      </AppText>
      {selected && removable ? <Icon name="x" size={14} color={fg} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tag: {
    height: 44,
    paddingHorizontal: spacing[3],
    borderRadius: radius.control,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    alignSelf: 'flex-start',
  },
});
