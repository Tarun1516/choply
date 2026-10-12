// PantryItemRow: a single pantry item. Displays name, quantity, expiry, and a
// quick "+" button to add to a meal plan / recipe.
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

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
          borderRadius: 18,
          backgroundColor: theme.surfaceMuted,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontSize: 18 }}>🥫</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 15, fontWeight: '600' }}>{item.name}</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
          {item.quantity} {item.unit}
          {days !== null ? ` · expires in ${days}d` : ''}
        </Text>
      </View>
      {expiring ? (
        <View
          style={{
            paddingHorizontal: 8,
            paddingVertical: 3,
            borderRadius: 8,
            backgroundColor: theme.warning,
          }}
        >
          <Text style={{ color: theme.onSecondary, fontSize: 11, fontWeight: '700' }}>{t('pantry.expiring')}</Text>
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
            borderRadius: 16,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: theme.primary,
          }}
        >
          <Text style={{ color: theme.onPrimary, fontWeight: '700', fontSize: 18 }}>+</Text>
        </Pressable>
      ) : null}
    </Pressable>
  );
}
