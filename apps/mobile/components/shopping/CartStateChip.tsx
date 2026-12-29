// Cart state pill shared by the shopping list + detail screens. Labels reuse
// the strict shopping.cartState_* i18n keys (no free-text states on screen).
import { View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import type { CartState } from '@/lib/shoppingApi';
import AppText from '@/components/AppText';

/** Exhaustive so a new server state can't render an untranslated chip. */
export function cartStateLabel(state: CartState): string {
  switch (state) {
    case 'draft':
      return t('shopping.cartState_draft');
    case 'confirmed':
      return t('shopping.cartState_confirmed');
    case 'ordered':
      return t('shopping.cartState_ordered');
    case 'failed':
      return t('shopping.cartState_failed');
    case 'cancelled':
      return t('shopping.cartState_cancelled');
  }
}

/** Semantic-token colour per state (draft=ai, ordered=success, failed=error). */
export function cartStateColor(state: CartState, theme: ReturnType<typeof useTheme>): string {
  switch (state) {
    case 'draft':
      return theme.ai;
    case 'confirmed':
      return theme.textSecondary;
    case 'ordered':
      return theme.success;
    case 'failed':
      return theme.error;
    case 'cancelled':
      return theme.textSecondary;
  }
}

export default function CartStateChip({ state }: { state: CartState }) {
  const theme = useTheme();
  const color = cartStateColor(state, theme);
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        borderRadius: 0,
        borderWidth: 1,
        borderColor: color,
        backgroundColor: theme.surfaceMuted,
        paddingHorizontal: 12,
        paddingVertical: 4,
      }}
    >
      <AppText style={{ color, ...typeScale.overline, letterSpacing: 0.3 }}>
        {cartStateLabel(state)}
      </AppText>
    </View>
  );
}
