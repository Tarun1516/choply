// CookHistoryCard: a row in the cook history feed. Shows recipe title, when
// it was cooked, and a quick rating summary.
import { Pressable, View } from 'react-native';
import { typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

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
        <Icon name="chef-hat" size={18} color={theme.primaryText} />
      </View>
      <View style={{ flex: 1 }}>
        <AppText style={{ color: theme.text, ...typeScale.bodyStrong,}} numberOfLines={1}>
          {entry.recipeTitle}
        </AppText>
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
          {formatDate(entry.cookedAt)}
          {entry.servings ? ` · ${t('library.servingsShort', { count: entry.servings })}` : ''}
        </AppText>
      </View>
      {entry.rating !== undefined ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name="star" size={16} color={theme.secondaryText} />
          <AppText style={{ color: theme.secondaryText, ...typeScale.bodyStrong,}}>{entry.rating.toFixed(1)}</AppText>
        </View>
      ) : null}
    </Pressable>
  );
}
