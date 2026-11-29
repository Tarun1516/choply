// SettingsRow — shared row primitive for the settings hub. All rows share the
// same surface/border/text token surface so the hub reads as a single list
// regardless of which section they belong to.
import { View, Pressable } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

interface SettingsRowProps {
  label: string;
  description?: string;
  badge?: string;
  onPress?: () => void;
  /** Right-side element (e.g. a switch chevron handled by the parent). */
  right?: React.ReactNode;
  destructive?: boolean;
}

export default function SettingsRow({ label, description, badge, onPress, right, destructive }: SettingsRowProps) {
  const theme = useTheme();
  const Wrap: typeof View = View as never;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress && !right}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={label}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: 16,
        borderRadius: 12,
        backgroundColor: theme.surface,
        borderWidth: 1,
        borderColor: theme.border,
      }}
    >
      <Wrap style={{ flex: 1, gap: 4 }}>
        <AppText style={{ fontWeight: '600', color: destructive ? theme.error : theme.text }}>{label}</AppText>
        {description ? <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{description}</AppText> : null}
      </Wrap>
      {badge ? (
        <View style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, backgroundColor: theme.primarySoft, marginRight: 8 }}>
          <AppText style={{ color: theme.primaryText, ...typeScale.captionStrong,}}>{badge}</AppText>
        </View>
      ) : null}
      {right ?? (onPress ? <Icon name="chevron-right" size={20} color={theme.textSecondary} /> : null)}
    </Pressable>
  );
}
