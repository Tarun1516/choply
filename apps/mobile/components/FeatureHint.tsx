// FeatureHint: a small inline tooltip that points at a feature. Can be
// rendered as a callout above a UI element.
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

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
      <Icon name="lightbulb" size={20} color={theme.ai} />
      <View style={{ flex: 1 }}>
        <AppText style={{ color: theme.text, ...typeScale.bodyStrong,}}>{title}</AppText>
        {body ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption,marginTop: 4 }}>{body}</AppText>
        ) : null}
      </View>
      {dismissible && onDismiss ? (
        <Pressable
          onPress={onDismiss}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
        >
          <AppText style={{ color: theme.ai, ...typeScale.bodyStrong,}}>×</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}
