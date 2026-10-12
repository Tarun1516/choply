// SettingsRow — shared row primitive for the settings hub. All rows share the
// same surface/border/text token surface so the hub reads as a single list
// regardless of which section they belong to.
import { View, Text, Pressable } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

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
      <Wrap style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontWeight: '600', color: destructive ? theme.error : theme.text }}>{label}</Text>
        {description ? <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{description}</Text> : null}
      </Wrap>
      {badge ? (
        <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: theme.primarySoft, marginRight: 8 }}>
          <Text style={{ color: theme.primaryText, fontSize: 12, fontWeight: '700' }}>{badge}</Text>
        </View>
      ) : null}
      {right ?? (onPress ? <Text style={{ color: theme.textSecondary, fontSize: 20 }}>›</Text> : null)}
    </Pressable>
  );
}
