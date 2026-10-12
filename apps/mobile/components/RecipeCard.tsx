// RecipeCard: compact summary tile for a recipe (image, title, time, calories,
// rating). Tapping the card calls onPress; tapping the heart toggles favorite.
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

export interface RecipeCardProps {
  id: string;
  title: string;
  cookMinutes?: number;
  calories?: number;
  rating?: number;
  cuisine?: string;
  isFavorite?: boolean;
  onPress?: () => void;
  onToggleFavorite?: () => void;
}

export default function RecipeCard({
  title,
  cookMinutes,
  calories,
  rating,
  cuisine,
  isFavorite = false,
  onPress,
  onToggleFavorite,
}: RecipeCardProps) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${cookMinutes ?? '?'} minutes. ${rating ? `${rating} stars.` : ''}`}
      style={{
        backgroundColor: theme.surface,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.border,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          height: 120,
          backgroundColor: theme.surfaceMuted,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontSize: 36 }}>🍲</Text>
      </View>
      <View style={{ padding: 12, gap: 4 }}>
        <Text
          numberOfLines={2}
          style={{ color: theme.text, fontSize: 15, fontWeight: '700' }}
        >
          {title}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 }}>
          {cookMinutes !== undefined ? (
            <Text style={{ color: theme.textSecondary, fontSize: 12 }}>⏱ {cookMinutes}m</Text>
          ) : null}
          {calories !== undefined ? (
            <Text style={{ color: theme.textSecondary, fontSize: 12 }}>🔥 {calories} kcal</Text>
          ) : null}
          {rating !== undefined ? (
            <Text style={{ color: theme.secondary, fontSize: 12 }}>★ {rating.toFixed(1)}</Text>
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          {cuisine ? (
            <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{cuisine}</Text>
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
              <Text style={{ fontSize: 18, color: isFavorite ? theme.error : theme.textSecondary }}>
                {isFavorite ? '♥' : '♡'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}
