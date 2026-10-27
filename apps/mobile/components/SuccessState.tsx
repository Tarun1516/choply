// SuccessState: confirms a completed action and explains what happens next —
// the counterpart to ErrorState (docs/11 §6). Use for TERMINAL confirmations
// ("Recipe saved — it's in your library"); NotificationToast covers transient
// ones. Mirrors EmptyState/ErrorState's shape: icon, title, body, CTA.
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Button from './Button';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

export interface SuccessStateProps {
  title: string;
  body?: string;
  ctaLabel?: string;
  onCtaPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

export default function SuccessState({ title, body, ctaLabel, onCtaPress, style }: SuccessStateProps) {
  const theme = useTheme();
  return (
    <View
      style={[{ alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 }, style]}
      accessibilityRole="alert"
      accessibilityLabel={`${title}. ${body ?? ''}`.trim()}
    >
      <Icon name="party-popper" size={44} color={theme.ai} />
      <AppText style={{ color: theme.text, ...typeScale.liveSubtitle, textAlign: 'center' }}>
        {title}
      </AppText>
      {body ? (
        <AppText style={{ color: theme.textSecondary, ...typeScale.body, textAlign: 'center' }}>
          {body}
        </AppText>
      ) : null}
      {ctaLabel && onCtaPress ? (
        <Button label={ctaLabel} onPress={onCtaPress} variant="primary" style={{ marginTop: 8 }} />
      ) : null}
    </View>
  );
}
