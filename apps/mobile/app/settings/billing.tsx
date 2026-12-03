// Plan & pricing.
//
// This screen used to be "Billing": current plan, plan cards, metered usage,
// subscription management, invoices and auto-buy — two unrelated questions on
// one page ("what am I paying for" and "how much have I used"). Usage and the
// spend controls now live at /settings/usage, and this page is pricing only.
//
// What is new is the comparison table: every plan side by side, feature by
// feature, in one view. The plan cards answer "what does it cost"; the table
// answers "what do I actually get", which the cards could not — each card only
// listed its own features, so comparing meant reading four lists and holding
// them in your head at once.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ScrollView, Alert, Linking } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import PaywallSheet from '@/components/PaywallSheet';
import Skeleton from '@/components/Skeleton';
import AppText from '@/components/AppText';
import { Meta, Screen, SectionHeader, StatusPill } from '@/components/ui';
import { api } from '@/lib/client';
import {
  fetchEntitlements, listPlans, fetchSubscription, cancelSubscription,
  type PlanView, type SubscriptionView,
} from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

interface Invoice { id: string; description: string; amountInr: number; status: string; createdAt: string }

const PLAN_ORDER = ['free', 'pro', 'ai_pro_plus', 'team', 'enterprise'] as const;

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

export default function PricingScreen() {
  const theme = useTheme();
  const [plans, setPlans] = useState<PlanView[] | null>(null);
  const [tier, setTier] = useState('free');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionView | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [term, setTerm] = useState<'monthly' | 'yearly'>('monthly');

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
      setSubscription((await fetchSubscription()).subscription);
    } catch {
      setSubscription(null);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  /** Ordered cheapest first — the order a person compares in. */
  const ordered = useMemo(() => {
    const list = plans ?? [];
    return [...list].sort(
      (a, b) => PLAN_ORDER.indexOf(a.id as typeof PLAN_ORDER[number]) - PLAN_ORDER.indexOf(b.id as typeof PLAN_ORDER[number]),
    );
  }, [plans]);

  /** Every feature any plan offers, as table rows, ordered by first mention so
   *  the rows read the way the product describes itself. */
  const featureRows = useMemo(() => {
    const rows: string[] = [];
    for (const p of ordered) for (const f of p.features) if (!rows.includes(f)) rows.push(f);
    return rows;
  }, [ordered]);

  const manageSubscription = useCallback(async () => {
    setCancelling(true);
    try {
      const result = await cancelSubscription();
      if (result.manageUrl) {
        await Linking.openURL(result.manageUrl);
        return;
      }
      if (result.cancelled) {
        setSubscription((prev) => (prev ? { ...prev, cancelAtPeriodEnd: true, nextChargeAt: null } : prev));
      }
    } catch (e) {
      Alert.alert(t('settings.manageSubscription'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setCancelling(false);
    }
  }, []);

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />

      <Reveal>
        <View style={styles.header}>
          <AppText variant="display">{t('settings.pricingTitle')}</AppText>
          <Meta>{t('settings.pricingSubtitle')}</Meta>
        </View>
      </Reveal>

      <Reveal index={1}>
        <Card level={1} style={styles.plate}>
          <View style={styles.kvRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{t('settings.currentPlan')}</AppText>
              <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{planTitle(tier)}</AppText>
            </View>
            <StatusPill icon="circle-check" label={t('billing.activeNow')} tone="ok" />
          </View>
          <Meta>
            {expiresAt
              ? t('billing.resetsAt', { date: new Date(expiresAt).toLocaleDateString() })
              : t('billing.activeNow')}
          </Meta>
          <Button label={t('common.upgrade')} variant="action" onPress={() => setPaywall(true)} />
        </Card>
      </Reveal>

      {error ? (
        <View style={[styles.errorRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="triangle-alert" size={18} color={theme.error} />
          <Meta>{error}</Meta>
        </View>
      ) : null}

      {/* ── The comparison table ────────────────────────────────────────── */}
      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={t('settings.comparePlans')} />
          {plans === null ? (
            <Card level={1}>
              <Skeleton width="100%" height={140} radius={radius.control} />
            </Card>
          ) : featureRows.length === 0 ? (
            <Meta>{t('common.empty')}</Meta>
          ) : (
            <Card level={1} padded={false} style={styles.tableCard}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tableScroll}>
                <View>
                  {/* Header row: feature column + one column per plan, with the
                      current plan marked so the comparison is anchored. */}
                  <View style={styles.tableHead}>
                    <View style={styles.featureCol} />
                    {ordered.map((p) => (
                      <View key={p.id} style={styles.planCol}>
                        <AppText
                          numberOfLines={2}
                          style={[
                            typeScale.captionStrong,
                            { color: p.id === tier ? theme.secondaryText : theme.text, textAlign: 'center' },
                          ]}
                        >
                          {planTitle(p.id)}
                        </AppText>
                        {p.id === tier ? <View style={[styles.currentDot, { backgroundColor: theme.secondary }]} /> : null}
                      </View>
                    ))}
                  </View>

                  {featureRows.map((feature, rowIndex) => (
                    <View
                      key={feature}
                      style={[
                        styles.tableRow,
                        rowIndex > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                      ]}
                    >
                      <AppText numberOfLines={2} style={[typeScale.caption, styles.featureCol, { color: theme.text }]}>
                        {feature}
                      </AppText>
                      {ordered.map((p) => (
                        <View key={p.id} style={styles.planCol}>
                          <Icon
                            name={p.features.includes(feature) ? 'check' : 'circle-minus'}
                            size={16}
                            color={p.features.includes(feature) ? theme.secondaryText : theme.textSecondary}
                          />
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
              </ScrollView>
              <View style={[styles.tableFoot, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
                <Meta>{t('settings.compareHint')}</Meta>
              </View>
            </Card>
          )}
        </View>
      </Reveal>

      {/* ── What each plan costs ────────────────────────────────────────── */}
      <Reveal index={3}>
        <View style={styles.section}>
          <SectionHeader title={t('settings.yourPlan')} />
          <View style={styles.termRow}>
            {(['monthly', 'yearly'] as const).map((option) => (
              <MotionPressable
                key={option}
                onPress={() => setTerm(option)}
                accessibilityRole="button"
                accessibilityState={{ selected: term === option }}
                accessibilityLabel={t(option === 'monthly' ? 'billing.monthly' : 'billing.yearly')}
                style={[
                  styles.termChip,
                  {
                    backgroundColor: term === option ? theme.secondary : theme.surface,
                    borderColor: term === option ? theme.secondary : theme.border,
                  },
                ]}
              >
                <AppText style={[typeScale.captionStrong, { color: term === option ? theme.onSecondary : theme.text }]}>
                  {t(option === 'monthly' ? 'billing.monthly' : 'billing.yearly')}
                </AppText>
              </MotionPressable>
            ))}
          </View>

          {ordered.map((p) => {
            const price = term === 'monthly' ? p.monthlyInr : p.yearlyInr;
            const isCurrent = p.id === tier;
            return (
              <Card
                key={p.id}
                level={1}
                style={[styles.planCard, isCurrent ? { borderColor: theme.secondary, borderWidth: 1 } : undefined]}
              >
                <View style={styles.kvRow}>
                  <AppText style={[typeScale.titleMedium, { color: theme.text, flex: 1 }]}>{planTitle(p.id)}</AppText>
                  <AppText style={[typeScale.titleMedium, { color: theme.text, fontVariant: ['tabular-nums'] }]}>
                    {price === 0 ? t('billing.free') : `₹${price}`}
                  </AppText>
                </View>
                {p.features.length > 0 ? (
                  <View style={styles.planFeatures}>
                    {p.features.slice(0, 4).map((f) => (
                      <View key={f} style={styles.featureLine}>
                        <Icon name="check" size={14} color={theme.secondaryText} />
                        <AppText style={[typeScale.caption, { color: theme.textSecondary, flex: 1 }]}>{f}</AppText>
                      </View>
                    ))}
                  </View>
                ) : null}
                {isCurrent ? (
                  <Meta>{t('billing.activeNow')}</Meta>
                ) : (
                  <Button
                    label={t('common.upgrade')}
                    variant={p.id === 'pro' ? 'action' : 'outline'}
                    small
                    onPress={() => setPaywall(true)}
                  />
                )}
              </Card>
            );
          })}
        </View>
      </Reveal>

      {subscription ? (
        <Reveal index={4}>
          <View style={styles.section}>
            <SectionHeader title={t('settings.manageSubscription')} />
            <Card level={1} style={styles.plate}>
              <View style={styles.kvRow}>
                <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]}>
                  {planTitle(subscription.planTier)} · {subscription.term === 'yearly' ? t('billing.yearly') : t('billing.monthly')}
                </AppText>
                <StatusPill
                  icon={subscription.cancelAtPeriodEnd ? 'clock' : 'circle-check'}
                  label={subscription.status}
                  tone={subscription.cancelAtPeriodEnd ? 'warn' : 'ok'}
                />
              </View>
              <Meta>
                {subscription.cancelAtPeriodEnd
                  ? subscription.currentPeriodEnd
                    ? t('settings.cancelsOn', { date: new Date(subscription.currentPeriodEnd).toLocaleDateString() })
                    : t('shopping.cartState_cancelled')
                  : subscription.nextChargeAt
                    ? t('settings.renewsOn', { date: new Date(subscription.nextChargeAt).toLocaleDateString() })
                    : t('billing.activeNow')}
              </Meta>
              {subscription.rail !== 'razorpay' ? <Meta>{t('settings.managedByStore')}</Meta> : null}
              {!subscription.cancelAtPeriodEnd ? (
                <Button
                  label={subscription.rail === 'razorpay' ? t('settings.cancelSubscription') : t('settings.manageSubscription')}
                  variant="danger"
                  small
                  loading={cancelling}
                  disabled={cancelling}
                  onPress={() => void manageSubscription()}
                />
              ) : null}
            </Card>
          </View>
        </Reveal>
      ) : null}

      <Reveal index={5}>
        <View style={styles.section}>
          <SectionHeader title={t('settings.invoices')} />
          {invoices.length === 0 ? (
            <Meta>{t('common.empty')}</Meta>
          ) : (
            <Card padded={false}>
              {invoices.map((invoice, index) => (
                <View
                  key={invoice.id}
                  style={[styles.invoiceRow, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
                >
                  <View style={styles.invoiceCopy}>
                    <AppText style={[typeScale.body, { color: theme.text }]}>{invoice.description}</AppText>
                    <Meta>{new Date(invoice.createdAt).toLocaleDateString()}</Meta>
                  </View>
                  <View style={styles.invoiceRight}>
                    <AppText style={[typeScale.body, { color: theme.text, fontVariant: ['tabular-nums'] }]}>
                      ₹{invoice.amountInr}
                    </AppText>
                    <StatusPill
                      icon={invoice.status === 'paid' ? 'circle-check' : invoice.status === 'failed' ? 'octagon-alert' : 'hourglass'}
                      label={invoice.status}
                      tone={invoice.status === 'paid' ? 'ok' : invoice.status === 'failed' ? 'bad' : 'neutral'}
                    />
                  </View>
                </View>
              ))}
            </Card>
          )}
        </View>
      </Reveal>

      {/* Usage lives on its own page now; this is the way there. */}
      <Reveal index={6}>
        <MotionPressable
          onPress={() => router.push('/settings/usage')}
          accessibilityRole="button"
          accessibilityLabel={t('settings.usageLink')}
          style={[styles.linkRow, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <Icon name="sliders-horizontal" size={18} color={theme.textSecondary} />
          <View style={{ flex: 1, gap: 1 }}>
            <AppText style={[typeScale.captionStrong, { color: theme.text }]}>{t('settings.usageLink')}</AppText>
            <Meta>{t('settings.usageLinkDesc')}</Meta>
          </View>
          <Icon name="chevron-right" size={16} color={theme.textSecondary} />
        </MotionPressable>
      </Reveal>

      <PaywallSheet visible={paywall} trigger="settings.billing" onClose={() => setPaywall(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[1] },
  section: { gap: spacing[2] },
  plate: { gap: spacing[3] },
  kvRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  errorRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  // Comparison table. The feature column is fixed and the plan columns scroll
  // beneath it: four plans do not fit on a 320pt screen, and shrinking the type
  // until they do is what made the old side-by-side unreadable.
  tableCard: { overflow: 'hidden' },
  tableScroll: { flexGrow: 1 },
  tableHead: { flexDirection: 'row', alignItems: 'flex-end', paddingVertical: spacing[2], paddingHorizontal: spacing[2] },
  tableRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing[2], paddingHorizontal: spacing[2] },
  featureCol: { width: 148, paddingRight: spacing[2] },
  planCol: { width: 92, alignItems: 'center', gap: 4 },
  currentDot: { width: 5, height: 5, borderRadius: 3 },
  tableFoot: { padding: spacing[2], alignItems: 'center' },
  termRow: { flexDirection: 'row', gap: spacing[2] },
  termChip: {
    paddingHorizontal: spacing[3], minHeight: 36, justifyContent: 'center',
    borderRadius: radius.pill, borderWidth: 1,
  },
  planCard: { gap: spacing[2] },
  planFeatures: { gap: spacing[1] },
  featureLine: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  invoiceRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], padding: spacing[3] },
  invoiceCopy: { flex: 1, gap: 2 },
  invoiceRight: { alignItems: 'flex-end', gap: spacing[1] },
  linkRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1, minHeight: 56,
  },
});
