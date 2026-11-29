import React from 'react';
import { Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import AppText from './AppText';
import Icon from './Icon';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { haptics } from '@/lib/haptics';

interface TagProps extends Omit<PressableProps, 'style'> {
  style?: StyleProp<ViewStyle>;
  label: string;
  selected?: boolean;
  icon?: React.ComponentProps<typeof Icon>['name'];
}

/** Filter chip — selected state carries fill AND a check glyph. */
export default function Tag({ label, selected = false, icon, style, onPress, ...props }: TagProps) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={(e) => { haptics.selection(); onPress?.(e); }}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.tag,
        {
          backgroundColor: selected ? theme.ink : theme.surface,
          borderColor: selected ? theme.ink : theme.border,
          opacity: pressed ? 0.75 : 1,
        },
        style,
      ]}
      {...props}
    >
      {icon && !selected ? <Icon name={icon} size={13} color={theme.textSecondary} /> : null}
      {selected ? <Icon name="check" size={13} color={theme.onInverseSurface} /> : null}
      <AppText style={[typeScale.captionStrong, { color: selected ? theme.onInverseSurface : theme.textSecondary }]}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tag: {
    height: 34, paddingHorizontal: spacing[3], borderRadius: radius.pill,
    borderWidth: 1, flexDirection: 'row', alignItems: 'center',
    gap: spacing[1], alignSelf: 'flex-start',
  },
});
