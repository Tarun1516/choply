// Billing screen: current plan badge, plan comparison table, upgrade / downgrade
// buttons wired to the PaywallSheet, invoice history, and auto-buy settings
// (toggle + per-tx cap + Razorpay e-mandate state).
import { useCallback, useEffect, useState } from 'react';
import { View, ScrollView, Pressable, RefreshControl, Switch, Alert, ActivityIndicator, Linking } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import {
  listPlans,
  fetchEntitlements,
  fetchSubscription,
  cancelSubscription,
  type PlanView,
  type SubscriptionView, fetchUsage } from '@/lib/endpoints';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import PaywallSheet from '@/components/PaywallSheet';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import AppText from '@/components/AppText';

const PLAN_ORDER = ['free', 'pro', 'ai_pro_plus', 'team', 'enterprise'] as const;

/** Tier display names reuse billing.* keys (product names stay consistent
 *  across locales without new strings). */
function planTitle(id: string): string {
  switch (id) {
    case 'free': return t('billing.free');
    case 'pro': return t('billing.pro');
    case 'ai_pro_plus': return t('billing.aiProPlus');
    case 'team': return t('billing.team');
    case 'enterprise': return t('billing.enterprise');
    default: return id;
  }
}

interface Invoice {
  id: string;
  amountInr: number;
  description: string;
  createdAt: string;
  status: 'paid' | 'open' | 'failed';
}

export default function BillingScreen() {
  const theme = useTheme();
  const [plans, setPlans] = useState<PlanView[] | null>(null);
  const [tier, setTier] = useState<string>('free');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState(false);

  const [autoBuy, setAutoBuy] = useState(false);
  const [perTxCap, setPerTxCap] = useState('500');
  const [mandateLinked, setMandateLinked] = useState(false);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionView | null>(null);
  const [cancelling, setCancelling] = useState(false);
  // FR-4.9 / PRD §11 — metered usage for this period (minutes, agent runs…).
  const [usage, setUsage] = useState<{ periodStart: string | null; counters: Array<{ key: string; used: number; limit: number; resetsAt: string | null }> } | null>(null);

  const load = useCallback(async () => {
    try {
      const [ent, planRes] = await Promise.all([fetchEntitlements(), listPlans()]);
      setTier(ent.plan);
      setExpiresAt(ent.expiresAt ?? null);
      setPlans(planRes.plans);
      setError(null);
      void fetchUsage().then(setUsage).catch(() => undefined);
    } catch (e) {
      setPlans([]);
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    }
    try {
      const res = await api.get<{ data: Invoice[] }>('/billing/invoices');
      setInvoices(res.data ?? []);
    } catch {
      setInvoices([]);
    }
    try {
      const res = await fetchSubscription();
      setSubscription(res.subscription);
    } catch {
      // Endpoint may be ahead of this build; the rest of the screen still works.
      setSubscription(null);
    }
    try {
      // Contract per apps/api/src/routes/me.ts `/me/autobuy` (GET/PATCH).
      const res = await api.get<{
        enabled: boolean;
        perTransactionCapInr: number;
        requireConfirmation: boolean;
        upiMandateId: string | null;
      }>('/me/autobuy');
      setAutoBuy(Boolean(res.enabled));
      setPerTxCap(String(res.perTransactionCapInr ?? 500));
      setMandateLinked(Boolean(res.upiMandateId));
    } catch {
      /* auto-buy may be ahead of this build */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const persistAutoBuy = useCallback(
    async (enabled: boolean, cap: number) => {
      try {
        await api.patch('/me/autobuy', { enabled, perTransactionCapInr: cap });
      } catch (e) {
        // Entitlement/route errors must not leave the switch visually lying.
        const msg = e instanceof Error ? e.message : t('errors.unknown');
        Alert.alert(t('settings.couldNotSaveTitle'), msg);
        void load();
      }
    },
    [load],
  );

  /** FR-4.2: mandate creation is a real server call (Razorpay UPI Autopay). */
  const createMandate = useCallback(async () => {
    try {
      await api.post('/me/autobuy/mandate', {});
      track(ANALYTICS_EVENTS.autobuyConfirmed, { rail: 'razorpay' });
      setMandateLinked(true);
    } catch (e) {
      Alert.alert(
        t('settings.linkMandate'),
        e instanceof Error ? e.message : t('settings.autobuyUpiNote'),
      );
    }
  }, []);

  /** Razorpay cancellation is server-side (cancel at cycle end); store rails
   *  answer 409 with a manageUrl and must be cancelled by the user in the store. */
  const manageSubscription = useCallback(async () => {
    setCancelling(true);
    try {
      const result = await cancelSubscription();
      if (result.manageUrl) {
        await Linking.openURL(result.manageUrl);
        return;
      }
      if (result.cancelled) {
        setSubscription((prev) =>
          prev ? { ...prev, cancelAtPeriodEnd: true, nextChargeAt: null } : prev,
        );
      }
    } catch (e) {
      Alert.alert(
        t('settings.manageSubscription'),
        e instanceof Error ? e.message : t('errors.unknown'),
      );
    } finally {
      setCancelling(false);
    }
  }, []);

  const confirmCancel = useCallback(() => {
    if (!subscription) return;
    if (subscription.rail !== 'razorpay') {
      void manageSubscription();
      return;
    }
    Alert.alert(
      t('settings.cancelSubscription'),
      subscription.currentPeriodEnd
        ? t('settings.cancelsOn', {
            date: new Date(subscription.currentPeriodEnd).toLocaleDateString(),
          })
        : undefined,
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.cancelSubscription'),
          style: 'destructive',
          onPress: () => void manageSubscription(),
        },
      ],
    );
  }, [subscription, manageSubscription]);

  const currentPlanIndex = PLAN_ORDER.indexOf(tier as (typeof PLAN_ORDER)[number]);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, gap: 16 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    >
      <AppText style={{ ...typeScale.title, color: theme.text }}>{t('settings.planUsage')}</AppText>

      {/* Current plan badge */}
      <View style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.primarySoft, borderWidth: 1, borderColor: theme.primary }}>
        <AppText style={{ color: theme.primaryText, fontWeight: '700' }}>{t('settings.currentPlan')}: {planTitle(tier)}</AppText>
        <AppText style={{ color: theme.primaryText, ...typeScale.caption }}>
          {expiresAt ? t('billing.resetsAt', { date: new Date(expiresAt).toLocaleDateString() }) : t('billing.activeNow')}
        </AppText>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
          <Pressable
            onPress={() => setPaywall(true)}
            accessibilityRole="button"
            accessibilityLabel={t('common.upgrade')}
            style={{ flex: 1, padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}
          >
            <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('common.upgrade')}</AppText>
          </Pressable>
          {tier !== 'free' ? (
            <Pressable
              onPress={() => {
                Alert.alert(t('settings.downgrade'));
                setPaywall(true);
              }}
              accessibilityRole="button"
              accessibilityLabel={t('settings.downgrade')}
              style={{ padding: 12, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.primary }}
            >
              <AppText style={{ color: theme.primaryText, fontWeight: '700' }}>{t('settings.downgrade')}</AppText>
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* FR-4.9 — metered usage. Shows each counter as used/limit with a bar. */}
      {usage ? (
        <View style={{ padding: 16, borderRadius: 16, gap: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
          <AppText style={{ fontWeight: '700', color: theme.text }}>{t('usage.title')}</AppText>
          {usage.counters.length === 0 ? (
            <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('usage.noLimits')}</AppText>
          ) : (
            usage.counters.map((c) => {
              const unlimited = c.limit <= 0;
              const pct = unlimited ? 0 : Math.min(100, Math.round((c.used / c.limit) * 100));
              const warn = !unlimited && pct >= 90;
              return (
                <View key={c.key} style={{ gap: 6 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <AppText style={{ color: theme.text, fontWeight: '600' }}>{c.key.replace(/_/g, ' ')}</AppText>
                    <AppText style={{ color: warn ? theme.error : theme.textSecondary, ...typeScale.caption, fontVariant: ['tabular-nums'] }}>
                      {unlimited ? t('usage.unlimited') : t('usage.used', { used: c.used, limit: c.limit })}
                    </AppText>
                  </View>
                  {!unlimited ? (
                    <View style={{ height: 6, borderRadius: 3, backgroundColor: theme.surfaceMuted, overflow: 'hidden' }}>
                      <View style={{ width: `${pct}%`, height: 6, borderRadius: 3, backgroundColor: warn ? theme.error : theme.primary }} />
                    </View>
                  ) : null}
                  {c.resetsAt ? <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('usage.resets', { date: new Date(c.resetsAt).toLocaleDateString() })}</AppText> : null}
                </View>
              );
            })
          )}
        </View>
      ) : null}

      {subscription ? (
        <View style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
          <AppText style={{ fontWeight: '700', color: theme.text }}>{t('settings.manageSubscription')}</AppText>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <AppText style={{ color: theme.text, fontWeight: '600' }}>
              {planTitle(subscription.planTier)} · {subscription.term === 'yearly' ? t('billing.yearly') : t('billing.monthly')}
            </AppText>
            <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{subscription.status}</AppText>
          </View>
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
            {subscription.cancelAtPeriodEnd
              ? subscription.currentPeriodEnd
                ? t('settings.cancelsOn', { date: new Date(subscription.currentPeriodEnd).toLocaleDateString() })
                : t('shopping.cartState_cancelled')
              : subscription.nextChargeAt
                ? t('settings.renewsOn', { date: new Date(subscription.nextChargeAt).toLocaleDateString() })
                : t('billing.activeNow')}
          </AppText>
          {subscription.rail !== 'razorpay' ? (
            <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('settings.managedByStore')}</AppText>
          ) : null}
          {!subscription.cancelAtPeriodEnd ? (
            <Pressable
              onPress={confirmCancel}
              disabled={cancelling}
              accessibilityRole="button"
              accessibilityLabel={subscription.rail === 'razorpay' ? t('settings.cancelSubscription') : t('settings.manageSubscription')}
              style={{ alignSelf: 'flex-start', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: theme.error, opacity: cancelling ? 0.6 : 1 }}
            >
              {cancelling ? (
                <ActivityIndicator color={theme.error} size="small" />
              ) : (
                <AppText style={{ color: theme.error, ...typeScale.captionStrong }}>
                  {subscription.rail === 'razorpay' ? t('settings.cancelSubscription') : t('settings.manageSubscription')}
                </AppText>
              )}
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {error ? <AppText style={{ color: theme.error }}>{error}</AppText> : null}

      {/* Plan comparison table */}
      <View style={{ padding: 16, borderRadius: 16, gap: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <AppText style={{ fontWeight: '700', color: theme.text }}>{t('settings.yourPlan')}</AppText>
        {plans === null ? (
          <ActivityIndicator color={theme.primary} />
        ) : plans.length === 0 ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{error ?? t('common.empty')}</AppText>
        ) : (
          plans
            .filter((p) => PLAN_ORDER.includes(p.id as (typeof PLAN_ORDER)[number]))
            .map((p) => {
              const idx = PLAN_ORDER.indexOf(p.id as (typeof PLAN_ORDER)[number]);
              const isCurrent = p.id === tier;
              const canUpgrade = idx > currentPlanIndex;
              return (
                <View key={p.id} style={{ gap: 4, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.border }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <AppText style={{ color: theme.text, fontWeight: '600' }}>{planTitle(p.id)}</AppText>
                    <AppText style={{ color: theme.text, fontWeight: '700' }}>
                      {p.monthlyInr === -1 ? t('common.unknown') : `₹${p.monthlyInr}${t('billing.perMonth')}`}
                    </AppText>
                  </View>
                  <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{p.features.slice(0, 3).join(' · ')}</AppText>
                  {isCurrent ? (
                    <AppText style={{ color: theme.success, ...typeScale.captionStrong }}>{t('settings.yourPlan')}</AppText>
                  ) : canUpgrade ? (
                    <Pressable
                      onPress={() => setPaywall(true)}
                      accessibilityRole="button"
                      accessibilityLabel={t('paywall.upgradeTo', { plan: planTitle(p.id) })}
                      style={{ alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: theme.ai }}
                    >
                      <AppText style={{ color: theme.onAi, ...typeScale.captionStrong }}>{t('common.upgrade')}</AppText>
                    </Pressable>
                  ) : (
                    <Pressable
                      onPress={() => setPaywall(true)}
                      accessibilityRole="button"
                      accessibilityLabel={t('paywall.upgradeTo', { plan: planTitle(p.id) })}
                      style={{ alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: theme.border }}
                    >
                      <AppText style={{ color: theme.textSecondary, ...typeScale.captionStrong }}>{t('common.continue')}</AppText>
                    </Pressable>
                  )}
                </View>
              );
            })
        )}
      </View>

      {/* Invoice history */}
      <View style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <AppText style={{ fontWeight: '700', color: theme.text }}>{t('settings.invoices')}</AppText>
        {invoices.length === 0 ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('common.empty')}</AppText>
        ) : (
          invoices.map((i) => (
            <View key={i.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.border }}>
              <View style={{ flex: 1 }}>
                <AppText style={{ color: theme.text, fontWeight: '600' }}>{i.description}</AppText>
                <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{new Date(i.createdAt).toLocaleDateString()}</AppText>
              </View>
              <AppText style={{ color: i.status === 'paid' ? theme.success : i.status === 'failed' ? theme.error : theme.warningText, fontWeight: '700' }}>₹{i.amountInr}</AppText>
            </View>
          ))
        )}
      </View>

      {/* Auto-buy settings */}
      <View style={{ padding: 16, borderRadius: 16, gap: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <AppText style={{ fontWeight: '700', color: theme.text }}>{t('settings.autoBuy')}</AppText>
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('settings.autoBuyDesc')}</AppText>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <AppText style={{ color: theme.text }}>{t('settings.autoBuyEnabled')}</AppText>
          <Switch
            value={autoBuy}
            onValueChange={(v) => {
              setAutoBuy(v);
              void persistAutoBuy(v, Number(perTxCap) || 500);
            }}
            trackColor={{ true: theme.ai }}
            accessibilityLabel={t('settings.autoBuy')}
          />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <AppText style={{ color: theme.text }}>{t('settings.maxPerTransaction')} (₹)</AppText>
          <Pressable
            onPress={() => {
              Alert.prompt?.(t('settings.maxPerTransaction'), t('settings.autobuyPerTxnCap'), (v) => {
                const n = Number(v);
                if (Number.isFinite(n) && n > 0) {
                  setPerTxCap(String(n));
                  void persistAutoBuy(autoBuy, n);
                }
              });
            }}
            accessibilityRole="button"
            accessibilityLabel={t('settings.maxPerTransaction')}
          >
            <AppText style={{ color: theme.ai, fontWeight: '700' }}>₹{perTxCap}</AppText>
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <AppText style={{ color: theme.text }}>{t('settings.linkMandate')}</AppText>
          <AppText style={{ color: mandateLinked ? theme.success : theme.textSecondary, fontWeight: '600' }}>
            {mandateLinked ? t('settings.mandateLinked') : t('settings.noMandate')}
          </AppText>
        </View>
        {!mandateLinked ? (
          <Pressable
            onPress={() => void createMandate()}
            accessibilityRole="button"
            accessibilityLabel={t('settings.linkMandate')}
            style={{ padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.aiSoft, borderWidth: 1, borderColor: theme.ai }}
          >
            <AppText style={{ color: theme.ai, fontWeight: '700' }}>{t('settings.linkMandate')}</AppText>
          </Pressable>
        ) : null}
      </View>

      <PaywallSheet visible={paywall} trigger="billing_settings" onClose={() => setPaywall(false)} />
    </ScrollView>
  );
}
