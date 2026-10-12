// FeatureHint: a small inline tooltip that points at a feature. Can be
// rendered as a callout above a UI element.
import { Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export interface FeatureHintProps {
  title: string;
  body?: string;
  onDismiss?: () => void;
  dismissible?: boolean;
  style?: StyleProp<ViewStyle>;
}

export default function FeatureHint({
  title,
  body,
  onDismiss,
  dismissible = true,
  style,
}: FeatureHintProps) {
  const theme = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: theme.aiSoft,
          borderRadius: 12,
          padding: 12,
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: 8,
          borderWidth: 1,
          borderColor: theme.ai,
        },
        style,
      ]}
      accessibilityRole="alert"
    >
      <Text style={{ fontSize: 16, color: theme.ai }}>💡</Text>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700' }}>{title}</Text>
        {body ? (
          <Text style={{ color: theme.textSecondary, fontSize: 12, marginTop: 2 }}>{body}</Text>
        ) : null}
      </View>
      {dismissible && onDismiss ? (
        <Pressable
          onPress={onDismiss}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
        >
          <Text style={{ color: theme.ai, fontSize: 14, fontWeight: '700' }}>×</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
