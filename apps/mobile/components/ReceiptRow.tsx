// ReceiptRow: a single line item from a scanned receipt (line + price + qty).
// Renders an optional "reviewed" check to mark items the user confirmed.
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export interface ReceiptRowProps {
  name: string;
  quantity?: number;
  unitPrice?: number;
  total: number;
  currency?: string;
  reviewed?: boolean;
  onToggleReviewed?: () => void;
}

export default function ReceiptRow({
  name,
  quantity,
  unitPrice,
  total,
  currency = '₹',
  reviewed = false,
  onToggleReviewed,
}: ReceiptRowProps) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 10,
        gap: 8,
        borderBottomWidth: 1,
        borderBottomColor: theme.border,
        backgroundColor: theme.surface,
      }}
      accessibilityLabel={`${name}, quantity ${quantity ?? 1}, total ${currency}${total.toFixed(2)}`}
    >
      <View style={{ flex: 1 }}>
        <Text
          style={{ color: theme.text, fontSize: 14, fontWeight: '600' }}
          numberOfLines={2}
        >
          {name}
        </Text>
        {quantity !== undefined && quantity > 1 && unitPrice !== undefined ? (
          <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
            {quantity} × {currency}
            {unitPrice.toFixed(2)}
          </Text>
        ) : null}
      </View>
      <Text style={{ color: theme.text, fontSize: 14, fontWeight: '700' }}>
        {currency}
        {total.toFixed(2)}
      </Text>
      {onToggleReviewed ? (
        <Pressable
          onPress={onToggleReviewed}
          hitSlop={8}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: reviewed }}
          accessibilityLabel={`${t('pantry.reviewCount', { count: 1 })} · ${name}`}
          style={{
            width: 24,
            height: 24,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: reviewed ? theme.success : theme.border,
            backgroundColor: reviewed ? theme.success : 'transparent',
          }}
        >
          {reviewed ? (
            <Text style={{ color: theme.onPrimary, fontSize: 14, fontWeight: '700' }}>✓</Text>
          ) : null}
        </Pressable>
      ) : null}
    </View>
  );
}
