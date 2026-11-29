// Toggle: a Switch with theme colors for the track and thumb. Re-exports the
// RN Switch but applies the design system tokens and exposes a consistent
// component API.
import { Platform, Switch, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

export interface ToggleProps {
  value: boolean;
  onValueChange: (next: boolean) => void;
  label?: string;
  disabled?: boolean;
  /** A11y label override. */
  accessibilityLabel?: string;
  testID?: string;
}

export default function Toggle({
  value,
  onValueChange,
  label,
  disabled = false,
  accessibilityLabel,
  testID,
}: ToggleProps) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 8,
      }}
      accessible
      accessibilityLabel={accessibilityLabel ?? label}
    >
      {label ? (
        <AppText style={{ color: theme.text, ...typeScale.bodyLarge, flex: 1, marginRight: 12 }}>
          {label}
        </AppText>
      ) : null}
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ false: theme.border, true: theme.primary }}
        thumbColor={Platform.OS === 'android' ? theme.surface : undefined}
        ios_backgroundColor={theme.border}
        accessibilityRole="switch"
        accessibilityState={{ checked: value, disabled }}
        testID={testID}
      />
    </View>
  );
}
