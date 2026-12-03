// RecipeCard: compact summary tile for a recipe (16:9 photo with source and
// serving badges, title, time, calories, rating). Tapping the card calls
// onPress; tapping the heart toggles favorite.
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { radius } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useReducedMotion } from '@/lib/theme/useAccessibilityPrefs';
import { t } from '@/lib/i18n';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

export interface RecipeCardProps {
  id: string;
  title: string;
  cookMinutes?: number;
  calories?: number;
  rating?: number;
  cuisine?: string;
  servings?: number | null;
  cookCount?: number;
  /** Origin key such as instagram/youtube/tiktok/manual/ai. */
  source?: string | null;
  isFavorite?: boolean;
  /** Cover photo. Omit or pass null for the neutral "no photo" placeholder. */
  imageUrl?: string | null;
  onPress?: () => void;
  onToggleFavorite?: () => void;
}

const SOURCE_LABELS: Record<string, string> = {
  instagram: 'Instagram',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  pinterest: 'Pinterest',
  blog: 'Blog',
  manual: 'Manual',
  ai: 'AI Discovery',
};

export default function RecipeCard({
  title,
  cookMinutes,
  calories,
  rating,
  cuisine,
  servings,
  cookCount,
  source,
  isFavorite = false,
  imageUrl,
  onPress,
  onToggleFavorite,
}: RecipeCardProps) {
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const sourceLabel = source ? (SOURCE_LABELS[source] ?? source) : null;
  const isAiSource = source === 'ai';
  return (
    <View style={{ borderRadius: radius.card, backgroundColor: theme.surface,  }}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${cookMinutes ?? '?'} minutes. ${rating ? `${rating} stars.` : ''}`}
        style={({ pressed }) => [
          {
            backgroundColor: theme.surface,
            borderRadius: radius.card,
            borderWidth: 1,
            borderColor: theme.border,
            overflow: 'hidden',
          },
          pressed && !reduceMotion && { transform: [{ scale: 0.98 }] },
        ]}
      >
      <View style={{ width: '100%', aspectRatio: 16 / 9 }}>
        {imageUrl ? (
          <Image
            source={{ uri: imageUrl }}
            style={{ width: '100%', height: '100%' }}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.surfaceMuted, alignItems: 'center', justifyContent: 'center' }]}>
            {/* Neutral dish mark — reads as "no photo", not a broken image. */}
            <View
              style={{
                width: 32,
                height: 32,
                borderRadius: 16,
                borderWidth: 2,
                borderColor: theme.textSecondary,
                opacity: 0.4,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <View
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 6,
                  borderWidth: 2,
                  borderColor: theme.textSecondary,
                }}
              />
            </View>
          </View>
        )}
        {imageUrl ? (
          <LinearGradient
            colors={['transparent', 'rgba(0,0,0,0.40)']}
            style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '55%' }}
            pointerEvents="none"
          />
        ) : null}
        {sourceLabel ? (
          <View
            style={{
              position: 'absolute',
              top: 8,
              start: 8,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              height: 22,
              paddingHorizontal: 8,
              borderRadius: radius.control,
              backgroundColor: isAiSource ? theme.aiSoft : 'rgba(0,0,0,0.55)',
            }}
          >
            {isAiSource ? <Icon name="brain" size={12} color={theme.ai} /> : null}
            <AppText style={{ ...typeScale.captionStrong, color: isAiSource ? theme.ai : theme.textInverse }}>
              {sourceLabel}
            </AppText>
          </View>
        ) : null}
        {servings ? (
          <View
            style={{
              position: 'absolute',
              bottom: 8,
              end: 8,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              height: 22,
              paddingHorizontal: 8,
              borderRadius: radius.control,
              backgroundColor: 'rgba(0,0,0,0.55)',
            }}
          >
            <Icon name="users" size={12} color={theme.textInverse} />
            <AppText style={{ ...typeScale.captionStrong, color: theme.textInverse }}>
              {t('recipe.servings', { count: servings })}
            </AppText>
          </View>
        ) : null}
      </View>
      <View style={{ padding: 12, gap: 4 }}>
        <AppText numberOfLines={2} style={{ ...typeScale.titleMedium, color: theme.text }}>
          {title}
        </AppText>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
          {cookMinutes !== undefined ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="clock" size={16} color={theme.textSecondary} />
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{cookMinutes}m</AppText>
            </View>
          ) : null}
          {calories !== undefined ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="flame" size={16} color={theme.textSecondary} />
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{calories} kcal</AppText>
            </View>
          ) : null}
          {rating !== undefined ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="star" size={16} color={theme.secondaryText} />
              <AppText style={{ ...typeScale.caption, color: theme.secondaryText }}>{rating.toFixed(1)}</AppText>
            </View>
          ) : null}
          {cookCount !== undefined && cookCount > 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="utensils-crossed" size={16} color={theme.textSecondary} />
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{cookCount}×</AppText>
            </View>
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          {cuisine ? (
            <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{cuisine}</AppText>
          ) : (
            <View />
          )}
          {onToggleFavorite ? (
            <Pressable
              onPress={onToggleFavorite}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            >
              <Icon name="heart" size={16} color={isFavorite ? theme.error : theme.textSecondary} />
            </Pressable>
          ) : null}
        </View>
      </View>
      </Pressable>
    </View>
  );
}
