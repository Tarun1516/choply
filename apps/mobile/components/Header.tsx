// Header: top bar with optional back button, title, and right slot. Sticky at
// the top of screens that opt into it.
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { type ReactNode } from 'react';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

export interface HeaderProps {
  title: string;
  onBack?: () => void;
  right?: ReactNode;
  /** Render with a bottom border to separate from content. */
  bordered?: boolean;
  style?: StyleProp<ViewStyle>;
}

export default function Header({ title, onBack, right, bordered = true, style }: HeaderProps) {
  const theme = useTheme();
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 12,
          paddingVertical: 12,
          backgroundColor: theme.bg,
          borderBottomWidth: bordered ? 1 : 0,
          borderBottomColor: theme.border,
          gap: 8,
        },
        style,
      ]}
      accessibilityRole="header"
    >
      {onBack ? (
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          hitSlop={8}
          style={{ padding: 8 }}
        >
          <AppText style={{ color: theme.primaryText, ...typeScale.titleMedium,}}>{'<'}</AppText>
        </Pressable>
      ) : (
        <View style={{ width: 8 }} />
      )}
      <AppText
        numberOfLines={1}
        style={{ color: theme.text, ...typeScale.titleMedium, flex: 1 }}
      >
        {title}
      </AppText>
      {right ? <View>{right}</View> : <View style={{ width: 8 }} />}
    </View>
  );
}
