// NF6 — creator studio (new_features.md): apply as a creator, sell paid
// collections / ticketed cook-alongs, track earnings. Buying completes in the
// Razorpay web checkout; the server HMAC-verifies the callback before access
// unlocks. Payouts are manual-monthly in v1 (ledger shown here is read-only).
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, ScrollView, TextInput, Alert } from 'react-native';
import { router } from 'expo-router';
import {
  applyAsCreator, fetchCreatorMe, createCreatorProduct, purchaseCreatorProduct,
  listMyPurchases, fetchCreatorEarnings, type CreatorProduct,
} from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@choply/config';
import AppText from '@/components/AppText';

interface RazorpayCheckout {
  open(options: Record<string, unknown>): void;
  on(event: string, cb: (data: Record<string, string>) => void): void;
}

export default function CreatorScreen() {
  const theme = useTheme();
  const [profile, setProfile] = useState<{ id: string; status: string; feeBps: number } | null>(null);
  const [products, setProducts] = useState<CreatorProduct[]>([]);
  const [dueMinor, setDueMinor] = useState(0);
  const [purchases, setPurchases] = useState<Array<{ id: string; status: string; productTitle: string | null; productType: string | null; collectionId: string | null }>>([]);
  const [handle, setHandle] = useState('');
  const [title, setTitle] = useState('');
  const [priceInr, setPriceInr] = useState('');
  const [type, setType] = useState<'collection' | 'cookalong_ticket'>('collection');
  const [collectionId, setCollectionId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [me, mine, earnings] = await Promise.all([
        fetchCreatorMe(),
        listMyPurchases(),
        fetchCreatorEarnings().catch(() => ({ data: [], dueMinor: 0 })),
      ]);
      setProfile(me.profile ? { id: me.profile.id, status: me.profile.status, feeBps: me.profile.feeBps } : null);
      setProducts(me.products);
      setDueMinor(earnings.dueMinor);
      setPurchases(mine.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = async () => {
    if (!handle.trim()) return;
    try {
      await applyAsCreator({ payoutHandleType: 'upi', payoutHandle: handle.trim() });
      await load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : 'Apply failed');
    }
  };

  const addProduct = async () => {
    const price = Number(priceInr);
    if (!title.trim() || !Number.isFinite(price) || price <= 0) return;
    try {
      await createCreatorProduct({
        type,
        title: title.trim(),
        priceInr: Math.round(price),
        ...(type === 'collection' ? { collectionId: collectionId.trim() } : { collectionId: undefined }),
      });
      setTitle('');
      setPriceInr('');
      await load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : 'Could not create product');
    }
  };

  const buy = async (product: CreatorProduct) => {
    try {
      const order = await purchaseCreatorProduct(product.id);
      // Razorpay WebView checkout: the mobile SDK is optional at build time.
      // When present we open it and confirm with the HMAC callback; without it
      // we surface the order id so the web flow can complete the purchase.
      const Razorpay = await (async () => {
        try {
          const mod = await import('react-native-razorpay' as string);
          return (mod as unknown as { default: new (options: Record<string, unknown>) => RazorpayCheckout }).default;
        } catch {
          return null;
        }
      })();
      if (!Razorpay) {
        Alert.alert(
          t('nf.creatorTitle'),
          `${t('nf.creatorPaymentNote')}\norder: ${order.orderId}`,
        );
        return;
      }
      const checkout = new Razorpay({
        key: order.keyId,
        amount: order.amountMinor,
        currency: 'INR',
        name: 'Choply',
        description: product.title,
        order_id: order.orderId,
      });
      checkout.on('payment_success', (data) => {
        void confirmCreatorPurchaseSafe(order.purchaseId, {
          razorpayOrderId: order.orderId,
          razorpayPaymentId: data.razorpay_payment_id ?? '',
          razorpaySignature: data.razorpay_signature ?? '',
        }, product.type === 'cookalong_ticket' ? product.cookalongId ?? '' : '');
      });
      checkout.on('payment_error', () => Alert.alert(t('common.error'), 'Payment cancelled'));
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      Alert.alert(t('common.error'), msg || 'Purchase failed');
    }
  };

  const confirmCreatorPurchaseSafe = async (
    purchaseId: string,
    p: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string },
    cookalongId: string,
  ) => {
    try {
      await (await import('@/lib/endpoints')).confirmCreatorPurchase(purchaseId, p);
      if (cookalongId) track(ANALYTICS_EVENTS.cookalongTicketed, { cookalongId });
      track(ANALYTICS_EVENTS.creatorProductPurchased, { type: cookalongId ? 'cookalong_ticket' : 'collection' });
      await load();
    } catch {
      Alert.alert(t('common.error'), 'Payment succeeded but verification failed — support can link it.');
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <AppText style={{ ...typeScale.displayL, color: theme.text }}>{t('nf.creatorTitle')}</AppText>
          <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('nf.creatorSubtitle')}</AppText>
        </View>
        <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ padding: 8, minHeight: 44, minWidth: 44 }}>
          <AppText style={{ color: theme.ai }}>{t('common.done')}</AppText>
        </Pressable>
      </View>

      {!profile ? (
        <View style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
          <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{t('nf.creatorApply')}</AppText>
          <TextInput
            value={handle}
            onChangeText={setHandle}
            placeholder={t('nf.creatorPayoutHandle')}
            placeholderTextColor={theme.textSecondary}
            autoCapitalize="none"
            style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surfaceMuted, color: theme.text }}
          />
          <Pressable onPress={() => void apply()} accessibilityRole="button" style={{ padding: 12, borderRadius: 12, backgroundColor: theme.primary, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}>
            <AppText style={{ color: theme.onPrimary }}>{t('nf.creatorApply')}</AppText>
          </Pressable>
        </View>
      ) : (
        <View style={{ padding: 16, borderRadius: 16, backgroundColor: theme.aiSoft, borderWidth: 1, borderColor: theme.ai }}>
          <AppText style={{ ...typeScale.bodyStrong, color: theme.ai }}>
            {profile.status === 'approved' ? t('nf.creatorStatusApproved') : t('nf.creatorStatusApplied')}
          </AppText>
          {dueMinor > 0 ? (
            <AppText style={{ ...typeScale.body, color: theme.text }}>
              {t('nf.creatorEarningsDue', { amount: (dueMinor / 100).toLocaleString('en-IN') })}
            </AppText>
          ) : null}
        </View>
      )}

      {profile?.status === 'approved' ? (
        <View style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
          <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{t('nf.creatorNewProduct')}</AppText>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {(['collection', 'cookalong_ticket'] as const).map((k) => (
              <Pressable key={k} onPress={() => setType(k)} accessibilityRole="button" style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, backgroundColor: type === k ? theme.primary : theme.surfaceMuted, minHeight: 44, justifyContent: 'center' }}>
                <AppText style={{ color: type === k ? theme.onPrimary : theme.textSecondary }}>{k === 'collection' ? 'Collection' : 'Cook-along'}</AppText>
              </Pressable>
            ))}
          </View>
          <TextInput value={title} onChangeText={setTitle} placeholder={t('nf.creatorNewProduct')} placeholderTextColor={theme.textSecondary} style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surfaceMuted, color: theme.text }} />
          {type === 'collection' ? (
            <TextInput value={collectionId} onChangeText={setCollectionId} placeholder="collection id" placeholderTextColor={theme.textSecondary} autoCapitalize="none" style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surfaceMuted, color: theme.text }} />
          ) : null}
          <TextInput value={priceInr} onChangeText={setPriceInr} placeholder={t('nf.creatorPrice')} placeholderTextColor={theme.textSecondary} keyboardType="number-pad" style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surfaceMuted, color: theme.text }} />
          <Pressable onPress={() => void addProduct()} accessibilityRole="button" style={{ padding: 12, borderRadius: 12, backgroundColor: theme.primary, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}>
            <AppText style={{ color: theme.onPrimary }}>{t('nf.creatorNewProduct')}</AppText>
          </Pressable>
        </View>
      ) : null}

      {products.length > 0 ? (
        <View style={{ gap: 8 }}>
          {products.map((p) => (
            <View key={p.id} style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 4 }}>
              <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{p.title}</AppText>
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>₹{(p.priceMinor / 100).toLocaleString('en-IN')}</AppText>
            </View>
          ))}
        </View>
      ) : null}

      <AppText style={{ ...typeScale.titleL, color: theme.text }}>{t('nf.creatorPurchases')}</AppText>
      {purchases.map((p) => (
        <View key={p.id} style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
          <AppText style={{ ...typeScale.body, color: theme.text }}>{p.productTitle ?? p.id}</AppText>
          <AppText style={{ ...typeScale.caption, color: p.status === 'paid' ? theme.success : theme.textSecondary }}>{p.status}</AppText>
        </View>
      ))}

      {error ? <AppText style={{ color: theme.error }}>{error}</AppText> : null}
    </ScrollView>
  );
}
