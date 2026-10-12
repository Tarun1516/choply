// EmptyState: shown when a list has no content. Renders a hand-drawn
// illustration (preferred) or a legacy emoji, plus title, body copy, and an
// optional call-to-action.
import { Image, Text, View, type ImageSourcePropType, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Button from './Button';

export interface EmptyStateProps {
  emoji?: string;
  image?: ImageSourcePropType;
  title: string;
  body?: string;
  ctaLabel?: string;
  onCtaPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

export default function EmptyState({
  emoji = '🍳',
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
        { alignItems: 'center', justifyContent: 'center', padding: 32, gap: 10 },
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
        <Text style={{ fontSize: 48 }}>{emoji}</Text>
      )}
      <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>
        {title}
      </Text>
      {body ? (
        <Text style={{ color: theme.textSecondary, fontSize: 14, textAlign: 'center' }}>
          {body}
        </Text>
      ) : null}
      {ctaLabel && onCtaPress ? (
        <Button label={ctaLabel} onPress={onCtaPress} variant="primary" style={{ marginTop: 8 }} />
      ) : null}
    </View>
  );
}
