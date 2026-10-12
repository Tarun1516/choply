// Billing screen: current plan badge, plan comparison table, upgrade / downgrade
// buttons wired to the PaywallSheet, invoice history, and auto-buy settings
// (toggle + per-tx cap + Razorpay e-mandate state).
import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, RefreshControl, Switch, Alert, ActivityIndicator } from 'react-native';
import { listPlans, fetchEntitlements, type PlanView } from '@/lib/endpoints';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import PaywallSheet from '@/components/PaywallSheet';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';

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

  const load = useCallback(async () => {
    try {
      const [ent, planRes] = await Promise.all([fetchEntitlements(), listPlans()]);
      setTier(ent.plan);
      setExpiresAt(ent.expiresAt ?? null);
      setPlans(planRes.plans);
      setError(null);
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

  const currentPlanIndex = PLAN_ORDER.indexOf(tier as (typeof PLAN_ORDER)[number]);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 14 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    >
      <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('settings.planUsage')}</Text>

      {/* Current plan badge */}
      <View style={{ padding: 16, borderRadius: 16, gap: 6, backgroundColor: theme.primarySoft, borderWidth: 1, borderColor: theme.primary }}>
        <Text style={{ color: theme.primaryText, fontWeight: '700' }}>{t('settings.currentPlan')}: {planTitle(tier)}</Text>
        <Text style={{ color: theme.primaryText, fontSize: 12 }}>
          {expiresAt ? t('billing.resetsAt', { date: new Date(expiresAt).toLocaleDateString() }) : t('billing.activeNow')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
          <Pressable
            onPress={() => setPaywall(true)}
            accessibilityRole="button"
            accessibilityLabel={t('common.upgrade')}
            style={{ flex: 1, padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}
          >
            <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('common.upgrade')}</Text>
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
              <Text style={{ color: theme.primaryText, fontWeight: '700' }}>{t('settings.downgrade')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {error ? <Text style={{ color: theme.error }}>{error}</Text> : null}

      {/* Plan comparison table */}
      <View style={{ padding: 14, borderRadius: 16, gap: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <Text style={{ fontWeight: '700', color: theme.text }}>{t('settings.yourPlan')}</Text>
        {plans === null ? (
          <ActivityIndicator color={theme.primary} />
        ) : plans.length === 0 ? (
          <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{error ?? t('common.empty')}</Text>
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
                    <Text style={{ color: theme.text, fontWeight: '600' }}>{planTitle(p.id)}</Text>
                    <Text style={{ color: theme.text, fontWeight: '700' }}>
                      {p.monthlyInr === -1 ? t('common.unknown') : `₹${p.monthlyInr}${t('billing.perMonth')}`}
                    </Text>
                  </View>
                  <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{p.features.slice(0, 3).join(' · ')}</Text>
                  {isCurrent ? (
                    <Text style={{ color: theme.success, fontWeight: '600', fontSize: 12 }}>{t('settings.yourPlan')}</Text>
                  ) : canUpgrade ? (
                    <Pressable
                      onPress={() => setPaywall(true)}
                      accessibilityRole="button"
                      accessibilityLabel={t('paywall.upgradeTo', { plan: planTitle(p.id) })}
                      style={{ alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: theme.ai }}
                    >
                      <Text style={{ color: theme.onAi, fontWeight: '700', fontSize: 12 }}>{t('common.upgrade')}</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      onPress={() => setPaywall(true)}
                      accessibilityRole="button"
                      accessibilityLabel={t('paywall.upgradeTo', { plan: planTitle(p.id) })}
                      style={{ alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: theme.border }}
                    >
                      <Text style={{ color: theme.textSecondary, fontWeight: '600', fontSize: 12 }}>{t('common.continue')}</Text>
                    </Pressable>
                  )}
                </View>
              );
            })
        )}
      </View>

      {/* Invoice history */}
      <View style={{ padding: 14, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <Text style={{ fontWeight: '700', color: theme.text }}>{t('settings.invoices')}</Text>
        {invoices.length === 0 ? (
          <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{t('common.empty')}</Text>
        ) : (
          invoices.map((i) => (
            <View key={i.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderTopWidth: 1, borderTopColor: theme.border }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontWeight: '600' }}>{i.description}</Text>
                <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{new Date(i.createdAt).toLocaleDateString()}</Text>
              </View>
              <Text style={{ color: i.status === 'paid' ? theme.success : i.status === 'failed' ? theme.error : theme.warning, fontWeight: '700' }}>₹{i.amountInr}</Text>
            </View>
          ))
        )}
      </View>

      {/* Auto-buy settings */}
      <View style={{ padding: 14, borderRadius: 16, gap: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <Text style={{ fontWeight: '700', color: theme.text }}>{t('settings.autoBuy')}</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{t('settings.autoBuyDesc')}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: theme.text }}>{t('settings.autoBuyEnabled')}</Text>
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
          <Text style={{ color: theme.text }}>{t('settings.maxPerTransaction')} (₹)</Text>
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
            <Text style={{ color: theme.ai, fontWeight: '700' }}>₹{perTxCap}</Text>
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: theme.text }}>{t('settings.linkMandate')}</Text>
          <Text style={{ color: mandateLinked ? theme.success : theme.textSecondary, fontWeight: '600' }}>
            {mandateLinked ? t('settings.mandateLinked') : t('settings.noMandate')}
          </Text>
        </View>
        {!mandateLinked ? (
          <Pressable
            onPress={() => void createMandate()}
            accessibilityRole="button"
            accessibilityLabel={t('settings.linkMandate')}
            style={{ padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.aiSoft, borderWidth: 1, borderColor: theme.ai }}
          >
            <Text style={{ color: theme.ai, fontWeight: '700' }}>{t('settings.linkMandate')}</Text>
          </Pressable>
        ) : null}
      </View>

      <PaywallSheet visible={paywall} trigger="billing_settings" onClose={() => setPaywall(false)} />
    </ScrollView>
  );
}
