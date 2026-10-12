// Shopping tab root (F4.2 mobile surface): the user's carts, newest first.
// Data from GET /shopping/carts — the server inlines itemCount + subtotalInr
// so one request renders the list. Tapping a row opens the detail checkout
// screen; the header links to the monthly budget ledger (FR-4.4).
import { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, FlatList, RefreshControl, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { listCarts, isEntitlementError, formatInr, type CartSummary } from '@/lib/shoppingApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import CartStateChip from '@/components/shopping/CartStateChip';
import EmptyState from '@/components/EmptyState';
import PaywallSheet from '@/components/PaywallSheet';
import { Illustrations } from '@/lib/illustrations';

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
        <Text style={{ color: theme.textSecondary, marginTop: 10 }}>{t('common.loading')}</Text>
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
        <Text style={{ color: theme.text, textAlign: 'center' }}>{t('shopping.planRequiredTitle')}</Text>
        <Text style={{ color: theme.textSecondary, textAlign: 'center' }}>{t('shopping.planRequiredBody')}</Text>
        <PaywallSheet visible trigger="shopping_tab" onClose={() => setPaywall(false)} />
      </View>
    );
  }

  if (error && carts.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
        <Text style={{ color: theme.error }}>{error}</Text>
        <Pressable onPress={() => void load()} style={{ backgroundColor: theme.primary, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10 }}>
          <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('common.retry')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 10 }}
      data={carts}
      keyExtractor={(c) => c.id}
      ListHeaderComponent={
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <Text style={{ fontSize: 24, fontWeight: '700', color: theme.text }}>{t('shopping.title')}</Text>
            <Pressable onPress={() => router.push('/shopping/budget')} accessibilityRole="button">
              <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('shopping.budgetHeader')}</Text>
            </Pressable>
          </View>
          {/* Pull-to-refresh failure keeps the stale rows + a tap-to-retry line. */}
          {error ? (
            <Pressable onPress={() => void load()} accessibilityRole="button">
              <Text style={{ color: theme.error }}>{error} — {t('common.retry')}</Text>
            </Pressable>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        <EmptyState image={Illustrations.delivery} title={t('shopping.emptyTitle')} body={t('shopping.emptyBody')} />
      }
      renderItem={({ item }) => (
        <Pressable
          onPress={() => router.push(`/shopping/cart/${item.id}`)}
          accessibilityRole="button"
          accessibilityLabel={t('shopping.viewList')}
          style={{ padding: 14, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <CartStateChip state={item.state} />
              {item.provider ? <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{item.provider}</Text> : null}
            </View>
            <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{new Date(item.createdAt).toLocaleDateString()}</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ color: theme.text, fontWeight: '600' }}>{t('shopping.itemCount', { count: item.itemCount })}</Text>
            <Text style={{ color: item.subtotalInr == null ? theme.textSecondary : theme.text, fontWeight: '700' }}>
              {item.subtotalInr == null ? t('shopping.pricesUnchecked') : formatInr(item.subtotalInr)}
            </Text>
          </View>
          {item.subtotalInr != null && item.priceCheckedAt ? (
            <Text style={{ color: theme.textSecondary, fontSize: 11 }}>
              {t('shopping.estimatedTotal')} · {new Date(item.priceCheckedAt).toLocaleString()}
            </Text>
          ) : null}
          <Text style={{ color: theme.primaryText, fontWeight: '600', fontSize: 13 }}>{t('shopping.viewList')} →</Text>
        </Pressable>
      )}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.primary} />}
      ListFooterComponent={<PaywallSheet visible={paywall} trigger="shopping_tab" onClose={() => setPaywall(false)} />}
    />
  );
}
