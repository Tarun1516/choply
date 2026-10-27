// ReceiptRow: a single line item from a scanned receipt (line + price + qty).
// Renders an optional "reviewed" check to mark items the user confirmed.
import { Pressable, View } from 'react-native';
import { typeScale } from '@choply/config';
import Icon from '@/components/Icon';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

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
        paddingVertical: 12,
        gap: 8,
        borderBottomWidth: 1,
        borderBottomColor: theme.border,
        backgroundColor: theme.surface,
      }}
      accessibilityLabel={`${name}, quantity ${quantity ?? 1}, total ${currency}${total.toFixed(2)}`}
    >
      <View style={{ flex: 1 }}>
        <AppText
          style={{ color: theme.text, ...typeScale.bodyStrong,}}
          numberOfLines={2}
        >
          {name}
        </AppText>
        {quantity !== undefined && quantity > 1 && unitPrice !== undefined ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
            {quantity} × {currency}
            {unitPrice.toFixed(2)}
          </AppText>
        ) : null}
      </View>
      <AppText style={{ color: theme.text, ...typeScale.bodyStrong,}}>
        {currency}
        {total.toFixed(2)}
      </AppText>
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
            <Icon name="check" size={16} color={theme.onSuccess} />
          ) : null}
        </Pressable>
      ) : null}
    </View>
  );
}
