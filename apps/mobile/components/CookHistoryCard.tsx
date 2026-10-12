// CookHistoryCard: a row in the cook history feed. Shows recipe title, when
// it was cooked, and a quick rating summary.
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export interface CookHistoryEntry {
  id: string;
  recipeTitle: string;
  cookedAt: string; // ISO
  rating?: number;
  servings?: number;
}

export interface CookHistoryCardProps {
  entry: CookHistoryEntry;
  onPress?: () => void;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const days = Math.floor((now.getTime() - d.getTime()) / (24 * 60 * 60 * 1000));
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString();
}

export default function CookHistoryCard({ entry, onPress }: CookHistoryCardProps) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${entry.recipeTitle}, cooked ${formatDate(entry.cookedAt)}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 12,
        gap: 12,
        borderBottomWidth: 1,
        borderBottomColor: theme.border,
        backgroundColor: theme.surface,
      }}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: theme.surfaceMuted,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontSize: 18 }}>🍳</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 14, fontWeight: '700' }} numberOfLines={1}>
          {entry.recipeTitle}
        </Text>
        <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
          {formatDate(entry.cookedAt)}
          {entry.servings ? ` · ${t('library.servingsShort', { count: entry.servings })}` : ''}
        </Text>
      </View>
      {entry.rating !== undefined ? (
        <Text style={{ color: theme.secondary, fontSize: 13, fontWeight: '700' }}>★ {entry.rating.toFixed(1)}</Text>
      ) : null}
    </Pressable>
  );
}
