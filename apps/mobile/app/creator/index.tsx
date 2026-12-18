// NF6 — creator studio (new_features.md): apply as a creator, sell paid
// collections / ticketed cook-alongs, track earnings. Buying completes in the
// Razorpay web checkout; the server HMAC-verifies the callback before access
// unlocks. Payouts are manual-monthly in v1 (ledger shown here is read-only).
//
// Presentation: the studio has three states and the screen shows exactly one of
// them at a time — apply (not a creator yet), pending, or selling. The state
// plate is the only one that changes value, and its status rides on an icon plus
// a word, so "approved" reads without a green.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { router } from 'expo-router';
import {
  applyAsCreator, fetchCreatorMe, createCreatorProduct, purchaseCreatorProduct,
  listMyPurchases, fetchCreatorEarnings, type CreatorProduct,
  fetchCreatorDashboard, fetchCreatorPayouts, type CreatorDashboard,
} from '@/lib/endpoints';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import Skeleton from '@/components/Skeleton';
import Tag from '@/components/Tag';
import { Meta, Screen, SectionHeader, StatusPill } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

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
  const [loading, setLoading] = useState(true);
  // Phase 5: paid-channel revenue. Null until the server answers (it needs an
  // approved creator profile, so a non-creator never sees the block).
  const [dashboard, setDashboard] = useState<CreatorDashboard | null>(null);
  const [payouts, setPayouts] = useState<Array<{ id: string; amountMinor: number; status: string; paidAt: string | null }>>([]);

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
      if (me.profile?.status === 'approved') {
        const [dash, paid] = await Promise.all([
          fetchCreatorDashboard().catch(() => null),
          fetchCreatorPayouts().catch(() => ({ data: [], pendingPayoutMinor: 0 })),
        ]);
        setDashboard(dash);
        setPayouts(paid.data);
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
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

  /**
   * The Razorpay checkout for a paid product. Nothing on this screen reaches it:
   * the studio lists the creator's *own* products, and a cook cannot buy their
   * own collection. The flow stays wired (underscored, unused) for the buyer
   * surface and the web checkout that reuse it.
   */
  const _buy = async (product: CreatorProduct) => {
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
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <AppText variant="display">{t('nf.creatorTitle')}</AppText>
            <Meta>{t('nf.creatorSubtitle')}</Meta>
          </View>
          <MotionPressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={t('common.done')}
            style={styles.done}
          >
            <AppText style={[typeScale.captionStrong, { color: theme.ink }]}>{t('common.done')}</AppText>
          </MotionPressable>
        </View>
      </Reveal>

      {loading ? (
        <View
          style={styles.skeleton}
          accessibilityRole="progressbar"
          accessibilityLabel={t('common.loadingContent')}
          accessibilityState={{ busy: true }}
        >
          <Skeleton height={112} radius={radius.card} />
          <Skeleton height={64} radius={radius.card} />
        </View>
      ) : null}

      {/* State 1 — not a creator yet: apply. */}
      {!loading && !profile ? (
        <Reveal index={1}>
          <Card level={1} style={styles.plate}>
            <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{t('nf.creatorApply')}</AppText>
            <Input
              value={handle}
              onChangeText={setHandle}
              placeholder={t('nf.creatorPayoutHandle')}
              accessibilityLabel={t('nf.creatorPayoutHandle')}
              autoCapitalize="none"
            />
            <Button
              label={t('nf.creatorApply')}
              onPress={() => void apply()}
              disabled={!handle.trim()}
              style={styles.stretch}
            />
          </Card>
        </Reveal>
      ) : null}

      {/* State 2/3 — status plate + earnings due. */}
      {profile ? (
        <Reveal index={1}>
          <Card level={2} style={styles.plate}>
            <StatusPill
              icon={profile.status === 'approved' ? 'circle-check' : 'hourglass'}
              label={profile.status === 'approved' ? t('nf.creatorStatusApproved') : t('nf.creatorStatusApplied')}
              tone={profile.status === 'approved' ? 'ok' : 'warn'}
            />
            {dueMinor > 0 ? (
              <View style={styles.earnings}>
                <AppText style={[typeScale.display, styles.amount, { color: theme.ink }]}>
                  {t('nf.creatorEarningsDue', { amount: (dueMinor / 100).toLocaleString('en-IN') })}
                </AppText>
              </View>
            ) : null}
          </Card>
        </Reveal>
      ) : null}

      {/* Paid channels (Phase 5): the subscription business, separate from
          one-off product sales above. Payouts are manual in v1, so this is
          read-only: it shows what is owed, never a "pay me" button. */}
      {dashboard ? (
        <Reveal index={2}>
          <View style={styles.section}>
            <SectionHeader title={t('community.creatorRevenue')} />
            <Card level={2} style={styles.plate}>
              <View style={styles.statRow}>
                <View style={styles.stat}>
                  <AppText style={[typeScale.titleMedium, styles.tabular, { color: theme.ink }]}>
                    ₹{(dashboard.mrrMinor / 100).toLocaleString('en-IN')}
                  </AppText>
                  <Meta>{t('community.mrr')}</Meta>
                </View>
                <View style={styles.stat}>
                  <AppText style={[typeScale.titleMedium, styles.tabular, { color: theme.ink }]}>
                    {dashboard.activeSubscribers}
                  </AppText>
                  <Meta>{t('community.activeSubscribers')}</Meta>
                </View>
                <View style={styles.stat}>
                  <AppText style={[typeScale.titleMedium, styles.tabular, { color: theme.ink }]}>
                    {dashboard.churnedThisMonth}
                  </AppText>
                  <Meta>{t('community.churned')}</Meta>
                </View>
              </View>
              <View style={[styles.statRow, styles.ruledTop, { borderTopColor: theme.border }]}>
                <View style={styles.stat}>
                  <AppText style={[typeScale.titleMedium, styles.tabular, { color: theme.ink }]}>
                    ₹{(dashboard.pendingPayoutMinor / 100).toLocaleString('en-IN')}
                  </AppText>
                  <Meta>{t('community.pendingPayout')}</Meta>
                </View>
                <View style={styles.stat}>
                  <AppText style={[typeScale.titleMedium, styles.tabular, { color: theme.ink }]}>
                    ₹{(dashboard.paidOutMinor / 100).toLocaleString('en-IN')}
                  </AppText>
                  <Meta>{t('community.paidOut')}</Meta>
                </View>
              </View>
              {dashboard.plans.length > 0 ? (
                <View style={styles.chipRail}>
                  {dashboard.plans.map((p) => (
                    <Tag key={p.id} label={`${p.name} · ₹${(p.priceMinor / 100).toLocaleString('en-IN')}`} selected={p.active} />
                  ))}
                </View>
              ) : (
                <Meta>{t('community.noPlansYet')}</Meta>
              )}
              {payouts.length > 0 ? (
                <View style={{ gap: spacing[1] }}>
                  {payouts.slice(0, 3).map((p) => (
                    <View key={p.id} style={styles.row}>
                      <View style={styles.rowCopy}>
                        <AppText style={[typeScale.body, { color: theme.text }]}>₹{(p.amountMinor / 100).toLocaleString('en-IN')}</AppText>
                        <Meta>{p.paidAt ? new Date(p.paidAt).toLocaleDateString() : p.status}</Meta>
                      </View>
                      <StatusPill icon={p.status === 'paid' ? 'circle-check' : 'hourglass'} label={p.status} tone={p.status === 'paid' ? 'ok' : 'warn'} />
                    </View>
                  ))}
                </View>
              ) : null}
            </Card>
          </View>
        </Reveal>
      ) : null}

      {/* New product — only once approved. */}
      {profile?.status === 'approved' ? (
        <Reveal index={2}>
          <View style={styles.section}>
            <SectionHeader title={t('nf.creatorNewProduct')} />
            <Card level={1} style={styles.plate}>
              <View style={styles.chipRail}>
                {(['collection', 'cookalong_ticket'] as const).map((k) => (
                  <Tag
                    key={k}
                    label={k === 'collection' ? 'Collection' : 'Cook-along'}
                    selected={type === k}
                    onPress={() => setType(k)}
                  />
                ))}
              </View>
              <Input
                value={title}
                onChangeText={setTitle}
                placeholder={t('nf.creatorNewProduct')}
                accessibilityLabel={t('nf.creatorNewProduct')}
              />
              {type === 'collection' ? (
                <Input
                  value={collectionId}
                  onChangeText={setCollectionId}
                  placeholder="collection id"
                  accessibilityLabel="collection id"
                  autoCapitalize="none"
                />
              ) : null}
              <Input
                value={priceInr}
                onChangeText={setPriceInr}
                placeholder={t('nf.creatorPrice')}
                accessibilityLabel={t('nf.creatorPrice')}
                keyboardType="number-pad"
              />
              <Button
                label={t('nf.creatorNewProduct')}
                variant="support"
                onPress={() => void addProduct()}
                style={styles.stretch}
              />
            </Card>
          </View>
        </Reveal>
      ) : null}

      {/* Your products. */}
      {products.length > 0 ? (
        <Reveal index={3}>
          <View style={styles.section}>
            <SectionHeader title={t('nf.creatorOwned')} />
            <Card padded={false}>
              {products.map((p, i) => (
                <View
                  key={p.id}
                  style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
                >
                  <View style={styles.rowCopy}>
                    <AppText style={[typeScale.body, { color: theme.text, fontWeight: '600' }]}>{p.title}</AppText>
                    <Meta>{p.type === 'cookalong_ticket' ? 'Cook-along' : 'Collection'}</Meta>
                  </View>
                  <AppText style={[typeScale.titleMedium, styles.tabular, { color: theme.ink }]}>
                    ₹{(p.priceMinor / 100).toLocaleString('en-IN')}
                  </AppText>
                </View>
              ))}
            </Card>
          </View>
        </Reveal>
      ) : null}

      {/* Purchases. */}
      <Reveal index={4}>
        <View style={styles.section}>
          <SectionHeader title={t('nf.creatorPurchases')} />
          {purchases.length === 0 ? (
            <EmptyState icon="receipt-text" title={t('common.empty')} />
          ) : (
            <Card padded={false}>
              {purchases.map((p, i) => (
                <View
                  key={p.id}
                  style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
                >
                  <View style={styles.rowCopy}>
                    <AppText style={[typeScale.body, { color: theme.text }]}>{p.productTitle ?? p.id}</AppText>
                  </View>
                  <StatusPill
                    icon={p.status === 'paid' ? 'circle-check' : p.status === 'failed' ? 'octagon-alert' : 'hourglass'}
                    label={p.status}
                    tone={p.status === 'paid' ? 'ok' : p.status === 'failed' ? 'bad' : 'neutral'}
                  />
                </View>
              ))}
            </Card>
          )}
        </View>
      </Reveal>

      {error ? (
        <View style={[styles.errorRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="triangle-alert" size={18} color={theme.error} />
          <Meta>{error}</Meta>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  headerCopy: { flex: 1, gap: spacing[1] },
  done: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  section: { gap: spacing[3] },
  plate: { gap: spacing[3] },
  earnings: { gap: spacing[1] },
  amount: { fontSize: 26, lineHeight: 32, fontVariant: ['tabular-nums'] },
  chipRail: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 60, paddingHorizontal: spacing[4], paddingVertical: spacing[2],
  },
  rowCopy: { flex: 1, gap: 2 },
  tabular: { fontVariant: ['tabular-nums'] },
  stretch: { alignSelf: 'stretch' },
  statRow: { flexDirection: 'row', gap: spacing[4] },
  stat: { flex: 1, gap: spacing[1] },
  ruledTop: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing[3] },
  errorRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  skeleton: { gap: spacing[3] },
});
