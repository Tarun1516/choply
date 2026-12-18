// Shopping tab root (F4.2 mobile surface): the user's carts, newest first.
// Data from GET /shopping/carts — the server inlines itemCount + subtotalInr
// so one request renders the list. Tapping a row opens the detail checkout
// screen; the header links to the monthly budget ledger (FR-4.4).
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, FlatList, RefreshControl, ActivityIndicator } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import Icon from '@/components/Icon';
import { router } from 'expo-router';
import { listCarts, isEntitlementError, formatInr, type CartSummary } from '@/lib/shoppingApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import CartStateChip from '@/components/shopping/CartStateChip';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import PaywallSheet from '@/components/PaywallSheet';
import AppText from '@/components/AppText';

export default function ShoppingListScreen() {
  const theme = useTheme();
  const [carts, setCarts] = useState<CartSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await listCarts();
      setCarts(res.data);
      setError(null);
    } catch (e) {
      if (isEntitlementError(e)) setPaywall(true);
      else setError(t('shopping.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color={theme.primary} />
        <AppText style={{ color: theme.textSecondary, marginTop: 12 }}>{t('common.loading')}</AppText>
      </View>
    );
  }

  // Shopping is plan-gated (PRD §9.4: 5 drafts/mo Pro, full AI Pro+/Team).
  // An ENTITLEMENT error must render the paywall, not a dead error string —
  // `setPaywall(true)` was called on the fetch path but the sheet was never
  // rendered, so a capped user got no upgrade path at all (P0-12).
  if (error && carts.length === 0 && paywall) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
        <AppText style={{ color: theme.text, textAlign: 'center' }}>{t('shopping.planRequiredTitle')}</AppText>
        <AppText style={{ color: theme.textSecondary, textAlign: 'center' }}>{t('shopping.planRequiredBody')}</AppText>
        <PaywallSheet visible trigger="shopping_tab" onClose={() => setPaywall(false)} />
      </View>
    );
  }

  if (error && carts.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
        <AppText style={{ color: theme.error }}>{error}</AppText>
        <Pressable onPress={() => void load()} style={{ backgroundColor: theme.primary, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12 }}>
          <AppText style={{ color: theme.onFilled, fontWeight: '600' }}>{t('common.retry')}</AppText>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <ChoplyTopBar />
      <FlatList
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        data={carts}
        keyExtractor={(c) => c.id}
        ListHeaderComponent={
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <AppText style={{ ...typeScale.title, color: theme.text }}>{t('shopping.title')}</AppText>
              <Pressable onPress={() => router.push('/shopping/budget')} accessibilityRole="button">
                <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('shopping.budgetHeader')}</AppText>
              </Pressable>
            </View>
            {/* Pull-to-refresh failure keeps the stale rows + a tap-to-retry line. */}
            {error ? (
              <Pressable onPress={() => void load()} accessibilityRole="button">
                <AppText style={{ color: theme.error }}>{error} — {t('common.retry')}</AppText>
              </Pressable>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <EmptyState image={Illustrations.shoppingAgent} title={t('shopping.emptyTitle')} body={t('shopping.emptyBody')} />
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => router.push(`/shopping/cart/${item.id}`)}
            accessibilityRole="button"
            accessibilityLabel={t('shopping.viewList')}
            style={{ padding: 16, borderRadius: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                <CartStateChip state={item.state} />
                {item.provider ? <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{item.provider}</AppText> : null}
              </View>
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{new Date(item.createdAt).toLocaleDateString()}</AppText>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <AppText style={{ color: theme.text, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{t('shopping.itemCount', { count: item.itemCount })}</AppText>
              <AppText style={{ color: item.subtotalInr == null ? theme.textSecondary : theme.text, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
                {item.subtotalInr == null ? t('shopping.pricesUnchecked') : formatInr(item.subtotalInr)}
              </AppText>
            </View>
            {item.subtotalInr != null && item.priceCheckedAt ? (
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
                {t('shopping.estimatedTotal')} · {new Date(item.priceCheckedAt).toLocaleString()}
              </AppText>
            ) : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <AppText style={{ color: theme.primaryText, ...typeScale.body }}>{t('shopping.viewList')}</AppText>
              <Icon name="chevron-right" size={16} color={theme.primaryText} />
            </View>
          </Pressable>
        )}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.primary} />}
        ListFooterComponent={<PaywallSheet visible={paywall} trigger="shopping_tab" onClose={() => setPaywall(false)} />}
      />
    </View>
  );
}
