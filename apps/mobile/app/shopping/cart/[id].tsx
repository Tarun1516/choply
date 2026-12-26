// Cart detail + checkout (F4.2 mobile surface): GET /shopping/carts/:id lists
// the drafted items; "Copy as list" hits the export endpoint (FR-4.2 fallback
// for out-of-stock / no-delivery areas); "Checkout" picks a platform and POSTs
// a deep_link hand-off — nothing is bought without the user in the store app
// (missing.md A3: v1 is hand-off only, so no agentRunId is ever sent).
// Quote staleness (QUOTE_TTL_MS in shopping.ts) surfaces as a 409 and the
// screen reloads to pick up the re-quoted prices the server just refreshed.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Pressable, ScrollView, ActivityIndicator, RefreshControl, Alert, Linking } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import { router, useLocalSearchParams, Stack } from 'expo-router';
import {
  fetchCart,
  exportCart,
  checkoutCart,
  isEntitlementError,
  isStaleQuoteError,
  isNotDraftError,
  isAgentConfirmationError,
  apiErrorMessage,
  formatMinor,
  formatInr,
  type CartDetail,
  type CartItemRow,
  type CheckoutPlatform,
} from '@/lib/shoppingApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import CartStateChip, { cartStateLabel } from '@/components/shopping/CartStateChip';
import PlatformPicker, { platformLabel } from '@/components/shopping/PlatformPicker';
import PaywallSheet from '@/components/PaywallSheet';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';
import UnitIcon from '@/components/UnitIcon';

/** quantity is a numeric column serialised as a string ("2", "0.5"). */
function lineTotalMinor(item: CartItemRow): number | null {
  if (item.unitPriceMinor == null) return null;
  const qty = Number(item.quantity);
  return Number.isFinite(qty) ? Math.round(item.unitPriceMinor * qty) : null;
}

export default function CartDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const [cart, setCart] = useState<CartDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [paywall, setPaywall] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setCart(await fetchCart(id));
      setError(null);
    } catch (e) {
      if (isEntitlementError(e)) setPaywall(true);
      else setError(apiErrorMessage(e, t('shopping.loadFailed')));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  // Server-computed subtotal when the pricing worker filled it; item-sum
  // fallback so a partially-quoted cart still shows something honest.
  const estimatedInr = useMemo(() => {
    if (!cart) return null;
    if (cart.subtotalMinor != null && cart.subtotalMinor > 0) return cart.subtotalMinor / 100;
    const lines = cart.items.map(lineTotalMinor);
    const sum = lines.reduce<number>((a, v) => a + (v ?? 0), 0);
    return sum > 0 ? sum / 100 : null;
  }, [cart]);

  const copyAsList = useCallback(async () => {
    if (!id) return;
    setExporting(true);
    try {
      const res = await exportCart(id);
      // expo-clipboard isn't a dependency of this app — surfacing the text in
      // an Alert is the sanctioned fallback (long-press selects it for copy).
      Alert.alert(t('shopping.copied'), res.text);
    } catch (e) {
      Alert.alert(t('common.error'), apiErrorMessage(e, t('shopping.loadFailed')));
    } finally {
      setExporting(false);
    }
  }, [id]);

  const runCheckout = useCallback(
    async (platform: CheckoutPlatform) => {
      if (!id) return;
      setBusy(true);
      try {
        const res = await checkoutCart(id, { platform, mode: 'deep_link' });
        const url = res.handoff?.type === 'deep_link' ? res.handoff.url : undefined;
        Alert.alert(t('shopping.checkoutTitle'), t('shopping.checkoutBody', { platform: platformLabel(platform) }), [
          { text: t('common.ok'), style: 'cancel' },
          ...(url
            ? [
                {
                  text: t('shopping.deepLink'),
                  onPress: () => {
                    void Linking.openURL(url).catch(() =>
                      Alert.alert(t('common.error'), t('shopping.checkoutBody', { platform: platformLabel(platform) })),
                    );
                  },
                },
              ]
            : []),
        ]);
        setPickerOpen(false);
        void load(); // state flipped draft → confirmed server-side
      } catch (e) {
        setPickerOpen(false);
        if (isEntitlementError(e)) {
          setPaywall(true);
        } else if (isStaleQuoteError(e)) {
          // Server already fired a re-quote job — refresh and let the user
          // confirm the new total (CONTEXT §Shopping Agent).
          Alert.alert(t('common.error'), t('shopping.staleQuote'));
          void load();
        } else if (isNotDraftError(e)) {
          Alert.alert(t('common.error'), cart ? cartStateLabel(cart.state) : t('common.error'));
          void load();
        } else if (isAgentConfirmationError(e)) {
          Alert.alert(t('common.error'), t('shopping.confirmAgentFirst'));
        } else {
          Alert.alert(t('common.error'), apiErrorMessage(e, t('common.error')));
        }
      } finally {
        setBusy(false);
      }
    },
    [id, cart, load],
  );

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color={theme.primary} />
        <AppText style={{ color: theme.textSecondary, marginTop: 12 }}>{t('common.loading')}</AppText>
      </View>
    );
  }

  if (error || !cart) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
        <AppText style={{ color: theme.error, textAlign: 'center' }}>{error ?? t('shopping.loadFailed')}</AppText>
        <Pressable onPress={() => void load()} style={{ backgroundColor: theme.primary, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12 }}>
          <AppText style={{ color: theme.onFilled, fontWeight: '600' }}>{t('common.retry')}</AppText>
        </Pressable>
        <Pressable onPress={() => router.back()} accessibilityRole="button">
          <AppText style={{ color: theme.textSecondary }}>{t('shopping.backToShopping')}</AppText>
        </Pressable>
      </View>
    );
  }

  const canCheckout = cart.state === 'draft' && cart.items.length > 0;

  return (
    <View style={{ flex: 1 }}>
      <ChoplyTopBar />
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.primary} />}
      >
        <Stack.Screen options={{ title: t('shopping.title') }} />

        <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name="chevron-left" size={16} color={theme.textSecondary} />
          <AppText style={{ color: theme.textSecondary, fontWeight: '600' }}>{t('shopping.backToShopping')}</AppText>
        </Pressable>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <AppText style={{ ...typeScale.title, color: theme.text }}>{t('shopping.viewList')}</AppText>
          <CartStateChip state={cart.state} />
        </View>
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
          {new Date(cart.createdAt).toLocaleString()}
          {cart.provider ? `, ${cart.provider}` : ''}
        </AppText>

        {cart.items.length === 0 ? (
          <AppText style={{ color: theme.textSecondary, paddingVertical: 24, textAlign: 'center' }}>{t('shopping.emptyBody')}</AppText>
        ) : null}

        {/* Items: qty+unit, name, line price; OOS lines strike through (FR-4.2) */}
        <View style={{ gap: 8 }}>
          <AppText style={{ ...typeScale.titleMedium, color: theme.text }}>{t('shopping.items')}</AppText>
          {cart.items.map((item) => {
            const line = lineTotalMinor(item);
            return (
              <View
                key={item.id}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 12, borderRadius: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
              >
                <View style={{ width: 92, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <UnitIcon unit={item.unit} size={14} />
                  <AppText style={{ color: theme.textSecondary, fontVariant: ['tabular-nums'], flexShrink: 1 }}>{item.quantity} {item.unit}</AppText>
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <AppText style={{ color: item.available ? theme.text : theme.textSecondary, textDecorationLine: item.available ? 'none' : 'line-through' }}>
                    {item.name}
                  </AppText>
                  {item.substitutionOf ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <Icon name="corner-down-right" size={14} color={theme.ai} />
                      <AppText style={{ color: theme.ai, ...typeScale.caption }}>{item.substitutionOf}</AppText>
                    </View>
                  ) : null}
                  {!item.available ? (
                    <AppText style={{ color: theme.error, ...typeScale.overline,}}>{t('shopping.outOfStock')}</AppText>
                  ) : null}
                </View>
                <AppText style={{ color: theme.text, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
                  {line == null ? '' : formatMinor(line)}
                </AppText>
              </View>
            );
          })}
        </View>

        {/* Estimated total vs the unchecked-prices notice (quote is time-boxed) */}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderRadius: 10, backgroundColor: theme.primarySoft, borderWidth: 1, borderColor: theme.border }}>
          <AppText style={{ color: theme.primaryText, fontWeight: '600' }}>{t('shopping.estimatedTotal')}</AppText>
          <AppText style={{ color: theme.primaryText, ...typeScale.titleMedium,fontVariant: ['tabular-nums'] }}>
            {estimatedInr == null ? t('shopping.pricesUnchecked') : formatInr(estimatedInr)}
          </AppText>
        </View>
        {cart.priceCheckedAt && estimatedInr != null ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
            {new Date(cart.priceCheckedAt).toLocaleString()}
          </AppText>
        ) : null}

        <View style={{ gap: 12, marginTop: 4 }}>
          <Pressable
            onPress={() => void copyAsList()}
            disabled={exporting}
            style={{ padding: 16, borderRadius: 10, alignItems: 'center', backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, opacity: exporting ? 0.6 : 1 }}
            accessibilityRole="button"
          >
            <AppText style={{ color: theme.text, fontWeight: '600' }}>{exporting ? `${t('common.loading')}` : t('shopping.copyAsText')}</AppText>
          </Pressable>

          <Pressable
            onPress={() => setPickerOpen(true)}
            disabled={!canCheckout || busy}
            style={{ padding: 16, borderRadius: 10, alignItems: 'center', backgroundColor: theme.primary, opacity: canCheckout && !busy ? 1 : 0.5 }}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canCheckout }}
          >
            {busy ? (
              <ActivityIndicator color={theme.onPrimary} />
            ) : (
              <AppText style={{ color: theme.onFilled, fontWeight: '600' }}>{t('shopping.checkout')}</AppText>
            )}
          </Pressable>
          {!canCheckout ? (
            <AppText style={{ color: theme.textSecondary, ...typeScale.caption,textAlign: 'center' }}>
              {cart.state === 'draft' ? t('shopping.emptyBody') : cartStateLabel(cart.state)}
            </AppText>
          ) : null}
        </View>

        <PlatformPicker visible={pickerOpen} busy={busy} onPick={(p) => void runCheckout(p)} onClose={() => setPickerOpen(false)} />
        <PaywallSheet visible={paywall} trigger="shopping_checkout" onClose={() => setPaywall(false)} />
      </ScrollView>
    </View>
  );
}
