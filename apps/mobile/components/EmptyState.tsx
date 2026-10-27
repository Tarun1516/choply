// EmptyState: shown when a list has no content. Renders a hand-drawn
// illustration (preferred) or a themed glyph, plus title, body copy, and an
// optional call-to-action.
import { Image, View, type ImageSourcePropType, type StyleProp, type ViewStyle } from 'react-native';
import { typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Button from './Button';
import Icon, { type IconName } from '@/components/Icon';
import AppText from '@/components/AppText';

export interface EmptyStateProps {
  icon?: IconName;
  image?: ImageSourcePropType;
  title: string;
  body?: string;
  ctaLabel?: string;
  onCtaPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

export default function EmptyState({
  icon = 'cooking-pot',
  image,
  title,
  body,
  ctaLabel,
  onCtaPress,
  style,
}: EmptyStateProps) {
  const theme = useTheme();
  return (
    <View
      style={[
        { alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 },
        style,
      ]}
      accessible
      accessibilityLabel={`${title}. ${body ?? ''}`.trim()}
    >
      {image ? (
        <Image
          source={image}
          style={{ width: 200, height: 150, borderRadius: 16 }}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
          accessibilityLabel={title}
        />
      ) : (
        <Icon name={icon} size={48} color={theme.textSecondary} />
      )}
      <AppText style={{ color: theme.text, ...typeScale.liveSubtitle, textAlign: 'center' }}>
        {title}
      </AppText>
      {body ? (
        <AppText style={{ color: theme.textSecondary, ...typeScale.body,textAlign: 'center' }}>
          {body}
        </AppText>
      ) : null}
      {ctaLabel && onCtaPress ? (
        <Button label={ctaLabel} onPress={onCtaPress} variant="primary" style={{ marginTop: 8 }} />
      ) : null}
    </View>
  );
}
