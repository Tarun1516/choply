// PantryItemRow: a single pantry item. Displays name, quantity, expiry, and a
// quick "+" button to add to a meal plan / recipe.
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

export interface PantryItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  /** ISO date string for expiry; null = no expiry. */
  expiresAt?: string | null;
}

export interface PantryItemRowProps {
  item: PantryItem;
  onPress?: () => void;
  onAddPress?: () => void;
}

function daysUntil(iso?: string | null): number | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  return Math.ceil(ms / (24 * 60 * 60 * 1000));
}

export default function PantryItemRow({ item, onPress, onAddPress }: PantryItemRowProps) {
  const theme = useTheme();
  const days = daysUntil(item.expiresAt);
  const expiring = days !== null && days <= 3;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${item.name}, ${item.quantity} ${item.unit}${
        days !== null ? `, expires in ${days} days` : ''
      }`}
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
          width: 36,
          height: 36,
          borderRadius: 0,
          backgroundColor: theme.surfaceMuted,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="cooking-pot" size={18} color={theme.textSecondary} />
      </View>
      <View style={{ flex: 1 }}>
        <AppText style={{ color: theme.text, ...typeScale.titleMedium,}}>{item.name}</AppText>
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
          {item.quantity} {item.unit}
          {days !== null ? `, expires in ${days}d` : ''}
        </AppText>
      </View>
      {expiring ? (
        <View
          style={{
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderRadius: 0,
            backgroundColor: theme.warningSoft,
          }}
        >
          <AppText style={{ color: theme.text, ...typeScale.overline,}}>{t('pantry.expiring')}</AppText>
        </View>
      ) : null}
      {onAddPress ? (
        <Pressable
          onPress={onAddPress}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Add ${item.name} to recipe`}
          style={{
            width: 32,
            height: 32,
            borderRadius: 0,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: theme.primary,
          }}
        >
          <Icon name="plus" size={18} color={theme.onPrimary} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}
