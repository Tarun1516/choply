// Paid channel sheet (Phase 5) — the shop window and checkout for one channel.
//
// The server owns every number: plans and the itemized split come from
// GET /channels/:id/subscription, checkout creates the Razorpay order, and the
// subscription only exists after POST /subscriptions/verify has checked the
// payment signature AND the captured amount. This screen can never activate
// access by itself.
//
// Presentation: the price is the one display line; the split is a ruled ledger
// (what you pay, what Choply keeps, what the creator receives) so the fee is
// never hidden; status rides on an icon plus a word, never a colour alone.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, Alert, Pressable } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import {
  fetchChannelSubscription, createSubscriptionCheckout, verifySubscription,
  cancelChannelSubscription, listMySubscriptions,
  type ChannelPlan, type SubscriptionItemization, type MySubscription,
} from '@/lib/endpoints';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import Tag from '@/components/Tag';
import { Meta, StatusPill } from '@/components/ui';
import Reveal from '@/lib/motion/Reveal';

interface RazorpayCheckout {
  open(): void;
  on(event: string, cb: (data: Record<string, string>) => void): void;
}

const inr = (minor: number) => `₹${(minor / 100).toLocaleString('en-IN')}`;

export default function SubscribeScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const theme = useTheme();
  const [plans, setPlans] = useState<ChannelPlan[]>([]);
  const [access, setAccess] = useState<{ active: boolean; currentPeriodEnd?: string; cancelAtPeriodEnd?: boolean; trialing?: boolean }>({ active: false });
  const [mySub, setMySub] = useState<MySubscription | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Set after a successful verify while the key envelopes are still being handed
  // out, so the sheet can say what it is doing instead of just unlocking.
  const [granting, setGranting] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await fetchChannelSubscription(id);
      setPlans(res.plans ?? []);
      setAccess({ active: res.active, currentPeriodEnd: res.currentPeriodEnd, cancelAtPeriodEnd: res.cancelAtPeriodEnd, trialing: res.trialing });
      setSelected((cur) => cur ?? res.plans?.[0]?.id ?? null);
      const mine = await listMySubscriptions().catch(() => ({ data: [] as MySubscription[] }));
      setMySub(mine.data.find((s) => s.channelId === id) ?? null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    } finally {
      setLoaded(true);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  const plan = useMemo(() => plans.find((p) => p.id === selected) ?? null, [plans, selected]);
  const split: SubscriptionItemization | null = plan?.itemization ?? null;

  /**
   * After activation the caller must receive the channel's conversation key.
   * Only a current member can be handed a sealed envelope, so the member
   * roster is read and the key is sealed to every device on it.
   */
  const grantChannelKey = useCallback(async () => {
    if (!id) return;
    setGranting(true);
    try {
      const { grantKeyToNewMembers } = await import('@/lib/e2eSession');
      const members = await api.get<{ data: Array<{ id: string }> }>(`/channels/${id}/members`);
      await grantKeyToNewMembers(id, (members.data ?? []).map((m) => m.id));
    } catch {
      // The key arrives the next time any member opens the channel; the
      // subscription itself is already active, so this is not a failure.
    } finally {
      setGranting(false);
    }
  }, [id]);

  const subscribe = useCallback(async () => {
    if (!plan || busy) return;
    setBusy(true);
    try {
      const order = await createSubscriptionCheckout(plan.id);
      const Razorpay = await (async () => {
        try {
          const mod = await import('react-native-razorpay' as string);
          return (mod as unknown as { default: new (o: Record<string, unknown>) => RazorpayCheckout }).default;
        } catch {
          return null;
        }
      })();
      if (!Razorpay) {
        // No native checkout in this build: tell the cook the order exists so
        // the web checkout can finish it rather than pretending it paid.
        Alert.alert(t('community.subscribeTitle'), `${t('community.paymentUnavailable')}\norder: ${order.orderId}`);
        return;
      }
      const checkout = new Razorpay({
        key: order.keyId,
        amount: order.amountMinor,
        currency: 'INR',
        name: 'Choply',
        description: plan.name,
        order_id: order.orderId,
      });
      checkout.on('payment_success', (data) => {
        void (async () => {
          try {
            await verifySubscription({
              planId: plan.id,
              razorpayOrderId: order.orderId,
              razorpayPaymentId: data.razorpay_payment_id ?? '',
              razorpaySignature: data.razorpay_signature ?? '',
            });
            await load();
            await grantChannelKey();
          } catch (e) {
            Alert.alert(t('common.error'), e instanceof Error ? e.message : t('community.subscribeFailed'));
          } finally {
            setBusy(false);
          }
        })();
      });
      checkout.on('payment_error', () => setBusy(false));
      checkout.open();
    } catch (e) {
      setBusy(false);
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('community.subscribeFailed'));
    }
  }, [plan, busy, load, grantChannelKey]);

  const cancel = useCallback(async () => {
    if (!mySub || busy) return;
    setBusy(true);
    try {
      await cancelChannelSubscription(mySub.id);
      await load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  }, [mySub, busy, load]);

  const periodEnd = access.currentPeriodEnd ? new Date(access.currentPeriodEnd).toLocaleDateString() : null;

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <ChoplyTopBar />
      <View style={styles.body}>
        <Reveal>
          <View style={styles.header}>
            <View style={[styles.headerGlyph, { backgroundColor: theme.surfaceMuted }]}>
              <Icon name="credit-card" size={20} color={theme.text} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="title" numberOfLines={2}>{name ?? t('community.paidChannel')}</AppText>
              <Meta>{t('community.paidChannelSubtitle')}</Meta>
            </View>
          </View>
        </Reveal>

        {/* Active subscription: status + period + cancel, no shop window. */}
        {access.active ? (
          <Reveal index={1}>
            <Card level={2} style={styles.plate}>
              <StatusPill
                icon={access.cancelAtPeriodEnd ? 'hourglass' : access.trialing ? 'clock' : 'circle-check'}
                label={access.cancelAtPeriodEnd ? t('community.endsAtPeriodEnd') : access.trialing ? t('community.trialActive') : t('community.subscribed')}
                tone={access.cancelAtPeriodEnd ? 'warn' : access.trialing ? 'warn' : 'ok'}
              />
              {periodEnd ? (
                <Meta>{t('community.accessUntil', { date: periodEnd })}</Meta>
              ) : null}
              {granting ? <Meta>{t('community.preparingAccess')}</Meta> : null}
              {!access.cancelAtPeriodEnd ? (
                <Button
                  label={t('community.cancelSubscription')}
                  variant="outline"
                  onPress={() => void cancel()}
                  loading={busy}
                  style={styles.stretch}
                />
              ) : null}
              <Button
                label={t('community.openChannel')}
                variant="action"
                onPress={() => router.replace({ pathname: '/community/channels/[id]', params: { id: id ?? '', name: name ?? '' } } as never)}
                style={styles.stretch}
              />
            </Card>
          </Reveal>
        ) : (
          <>
            {/* Plans: one ruled row each; selecting fills the plate. */}
            <Reveal index={1}>
              <View style={styles.section}>
                <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{t('community.choosePlan')}</AppText>
                {plans.length === 0 ? (
                  <Card style={styles.plate}>
                    <Icon name="lock" size={20} color={theme.textSecondary} />
                    <Meta>{t('community.noPlansYet')}</Meta>
                  </Card>
                ) : (
                  <>
                    <View style={styles.chipRail}>
                      {plans.map((p) => (
                        <Tag
                          key={p.id}
                          label={`${p.name} · ${inr(p.priceMinor)}/${p.interval === 'year' ? 'yr' : 'mo'}`}
                          selected={selected === p.id}
                          onPress={() => setSelected(p.id)}
                        />
                      ))}
                    </View>
                    {plan?.trialDays ? <Meta>{t('community.trialDays', { days: plan.trialDays })}</Meta> : null}
                  </>
                )}
              </View>
            </Reveal>

            {/* The itemized ledger: exactly what the server will charge. */}
            {split ? (
              <Reveal index={2}>
                <Card level={2} padded={false}>
                  <View style={styles.ledgerRow}>
                    <AppText style={[typeScale.body, { color: theme.text }]}>{t('community.youPay')}</AppText>
                    <AppText style={[typeScale.titleMedium, styles.tabular, { color: theme.ink }]}>{inr(split.amountMinor)}</AppText>
                  </View>
                  <View style={[styles.ledgerRow, styles.ruled, { borderTopColor: theme.border }]}>
                    <Meta>{t('community.platformFee')}</Meta>
                    <Meta tabular>−{inr(split.platformMinor)}</Meta>
                  </View>
                  <View style={[styles.ledgerRow, styles.ruled, { borderTopColor: theme.border }]}>
                    <Meta>{t('community.paymentFee')}</Meta>
                    <Meta tabular>−{inr(split.gatewayMinor)}</Meta>
                  </View>
                  <View style={[styles.ledgerRow, styles.ruled, { borderTopColor: theme.border }]}>
                    <AppText style={[typeScale.body, { color: theme.text }]}>{t('community.creatorReceives')}</AppText>
                    <AppText style={[typeScale.titleMedium, styles.tabular, { color: theme.ink }]}>{inr(split.creatorMinor)}</AppText>
                  </View>
                </Card>
              </Reveal>
            ) : null}

            {plan ? (
              <Reveal index={3}>
                <Button
                  label={t('community.subscribeFor', { amount: inr(plan.priceMinor) })}
                  variant="action"
                  onPress={() => void subscribe()}
                  loading={busy}
                  style={styles.stretch}
                />
                <Meta>{t('community.subscribeTerms')}</Meta>
              </Reveal>
            ) : null}
          </>
        )}

        {error ? (
          <Pressable onPress={() => void load()} accessibilityRole="button" accessibilityLabel={t('common.retry')} style={[styles.errorRow, { borderColor: theme.border, backgroundColor: theme.surface }]}>
            <Icon name="triangle-alert" size={18} color={theme.error} />
            <Meta>{error}</Meta>
            <Icon name="arrows-clockwise" size={18} color={theme.textSecondary} />
          </Pressable>
        ) : null}
        {!loaded ? <Meta>{t('common.loading')}</Meta> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  body: { flex: 1, paddingHorizontal: spacing[5], paddingTop: spacing[3], gap: spacing[5] },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  headerGlyph: { width: 36, height: 36, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  section: { gap: spacing[3] },
  plate: { gap: spacing[3] },
  chipRail: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  ledgerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52, paddingHorizontal: spacing[4], paddingVertical: spacing[2], gap: spacing[3] },
  ruled: { borderTopWidth: StyleSheet.hairlineWidth },
  tabular: { fontVariant: ['tabular-nums'] },
  stretch: { alignSelf: 'stretch' },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], borderWidth: 1, padding: spacing[3] },
});
