// Plan & pricing.
//
// Two questions used to share this page: "what am I paying for" and "how much
// have I used". The meters, spend controls and e-mandate now live at
// /settings/usage, and this page owns pricing alone — which is why it can lead
// with the cook's own plan instead of explaining itself first.
//
// The comparison table is the part that was wrong. It used to be built from
// `GET /billing/plans`'s `features: string[]`, which is not a feature list: the
// API returns the *names of entitlement fields* ending in Max/PerMonth/PerDay,
// so the union of those keys across plans contained almost every key for every
// plan and every column showed a tick on almost every row — in camelCase. The
// table below is derived from `PLANS` (packages/shared/src/constants/plans.ts),
// the same object `resolveTier()` and every `PLANS[tier].<flag>` check in
// apps/api/src reads: a tick only where the tier's boolean is true, the limit
// itself where the entitlement is a number, and a dash where the tier has
// nothing. Capabilities that are identical on all five tiers are deliberately
// not rows — they are said once, below the table, instead of padding it.
//
// See lib/plans.ts for the derivation and __tests__/planMatrix.test.ts for the
// guard that keeps the table honest.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ScrollView, Alert, Linking } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import PaywallSheet from '@/components/PaywallSheet';
import SegmentedControl from '@/components/SegmentedControl';
import Skeleton from '@/components/Skeleton';
import AppText from '@/components/AppText';
import { Meta, Screen, SectionHeader, StatusPill } from '@/components/ui';
import { api } from '@/lib/client';
import {
  cancelSubscription, fetchEntitlements, fetchSubscription, listPlans,
  type PlanView, type SubscriptionView,
} from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import {
  ADDON_CATALOG, ADDON_LABEL_KEY, AUDIENCE_KEY, BEST_SAVINGS_PCT, FAIR_USE,
  PLAN_MATRIX, PLAN_TIERS, SELF_SERVE_TIERS, TIER_NAME_KEY, cardLimits,
  isCustomPriced, listPrice, savingsPct, standingOf,
  type MatrixCell, type Term,
} from '@/lib/plans';
import type { PlanTier } from '@choply/shared';

interface Invoice { id: string; description: string; amountInr: number; status: string; createdAt: string }

/** Enterprise is sold by contract; the sales thread starts from the support
 *  address the About page already publishes. */
const SALES_MAILTO = 'mailto:support@choply.app?subject=Choply%20Enterprise';

/** "30 days" needs a word, and 1 of them does not take an S. */
function unitLabel(unit: 'days' | 'years', n: number): string {
  if (unit === 'days') return t(n === 1 ? 'billing.unit.day' : 'billing.unit.days');
  return t(n === 1 ? 'billing.unit.year' : 'billing.unit.years');
}

/** A cell as the two pieces a narrow column can hold: the value, then the
 *  qualifier beneath it ("30" over "days", "100" over "per seat"). */
function cellDisplay(cell: MatrixCell): { main: string; sub?: string } {
  switch (cell.kind) {
    case 'yes': return { main: t('settings.included') };
    case 'no': return { main: '—' };
    case 'unlimited': return { main: t('usage.unlimited') };
    case 'text': return { main: t(cell.text) };
    case 'num': {
      const sub = cell.perSeat
        ? t('billing.perSeat')
        : cell.unit ? unitLabel(cell.unit, cell.n) : undefined;
      return { main: cell.n.toLocaleString('en-IN'), sub };
    }
  }
}

/** What a screen reader hears for a cell — the words, never the glyph. */
function cellLabel(cell: MatrixCell): string {
  if (cell.kind === 'no') return t('settings.notIncluded');
  if (cell.kind === 'yes') return t('settings.included');
  const { main, sub } = cellDisplay(cell);
  return sub ? `${main} ${sub}` : main;
}

function priceLabel(inr: number, term: Term): string {
  if (isCustomPriced(inr)) return t('billing.custom');
  if (inr === 0) return t('billing.free');
  return `₹${inr.toLocaleString('en-IN')} ${term === 'monthly' ? t('billing.perMonth') : t('billing.perYear')}`;
}

/** One cell of the comparison table. A tick means the entitlement is genuinely
 *  included; everything else is a value or a neutral dash — never a tick. */
function CellMark({ cell }: { cell: MatrixCell }) {
  const theme = useTheme();
  if (cell.kind === 'yes') return <Icon name="check" size={16} color={theme.text} />;
  if (cell.kind === 'no') return <Icon name="circle-minus" size={16} color={theme.textSecondary} />;
  const { main, sub } = cellDisplay(cell);
  return (
    <>
      <AppText numberOfLines={2} style={[typeScale.captionStrong, styles.cellValue, { color: theme.text }]}>
        {main}
      </AppText>
      {sub ? (
        <AppText numberOfLines={1} style={[typeScale.caption, { color: theme.textSecondary }]}>{sub}</AppText>
      ) : null}
    </>
  );
}

export default function PricingScreen() {
  const theme = useTheme();
  const [plans, setPlans] = useState<PlanView[] | null>(null);
  const [addons, setAddons] = useState<{ id: string; priceInr: number }[]>(ADDON_CATALOG);
  const [tier, setTier] = useState<PlanTier | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionView | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [term, setTerm] = useState<Term>('monthly');

  const load = useCallback(async () => {
    try {
      const [ent, planRes] = await Promise.all([fetchEntitlements(), listPlans()]);
      const plan = ent.plan as PlanTier;
      setTier(PLAN_TIERS.includes(plan) ? plan : 'free');
      setExpiresAt(ent.expiresAt ?? null);
      setPlans(planRes.plans);
      if (planRes.addons.length > 0) setAddons(planRes.addons);
      setError(null);
    } catch (e) {
      // The matrix and the cards are constants — only the prices come from the
      // server, and those have local fallbacks (lib/plans.ts). So a failed fetch
      // costs the page a banner, not its content.
      setPlans([]);
      setTier((prev) => prev ?? 'free');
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

  /** Server prices when they arrive, PRICING constants otherwise. */
  const priceFor = useCallback(
    (target: PlanTier, which: Term): number => {
      const remote = plans?.find((p) => p.id === target);
      if (!remote) return listPrice(target, which);
      return which === 'monthly' ? remote.monthlyInr : remote.yearlyInr;
    },
    [plans],
  );

  const standing = standingOf(subscription);
  const currentTier = tier ?? 'free';
  const currentPrice = priceFor(currentTier, subscription?.term ?? term);
  const canUpgrade = SELF_SERVE_TIERS.includes(currentTier) || currentTier === 'free';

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

  /** The renewal line under the hero price: what actually happens next. */
  const renewLine = useMemo(() => {
    if (standing === 'cancelling') {
      return subscription?.currentPeriodEnd
        ? t('settings.cancelsOn', { date: new Date(subscription.currentPeriodEnd).toLocaleDateString() })
        : t('billing.endsSoon');
    }
    if (subscription?.nextChargeAt) {
      return t('settings.renewsOn', { date: new Date(subscription.nextChargeAt).toLocaleDateString() });
    }
    if (expiresAt) return t('billing.resetsAt', { date: new Date(expiresAt).toLocaleDateString() });
    return t('billing.activeNow');
  }, [standing, subscription, expiresAt]);

  if (tier === null) {
    return (
      <Screen topInset={false}>
        <ChoplyTopBar />
        <Reveal>
          <View style={styles.header}>
            <AppText variant="display">{t('settings.pricingTitle')}</AppText>
            <Meta>{t('settings.pricingSubtitle')}</Meta>
          </View>
        </Reveal>
        <View
          style={styles.skeleton}
          accessibilityRole="progressbar"
          accessibilityLabel={t('common.loadingContent')}
          accessibilityState={{ busy: true }}
        >
          <Skeleton width="45%" height={14} />
          <Skeleton width="60%" height={26} />
          <Skeleton width="100%" height={44} radius={radius.control} />
        </View>
        <Skeleton width="100%" height={160} radius={radius.card} />
      </Screen>
    );
  }

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />

      <Reveal>
        <View style={styles.header}>
          <AppText variant="display">{t('settings.pricingTitle')}</AppText>
          <Meta>{t('settings.pricingSubtitle')}</Meta>
        </View>
      </Reveal>

      {error ? (
        <View style={[styles.errorRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="triangle-alert" size={18} color={theme.error} />
          <Meta>{error}</Meta>
        </View>
      ) : null}

      {/* ── 1. Where the cook is now ────────────────────────────────────── */}
      <Reveal index={1}>
        <Card
          level={2}
          style={[styles.hero, { borderColor: theme.ink }]}
          accessibilityLabel={`${t('settings.currentPlan')}: ${t(TIER_NAME_KEY[currentTier])}`}
        >
          <View style={styles.kvRow}>
            <AppText style={[typeScale.overline, { color: theme.textSecondary, flex: 1 }]}>
              {t('settings.currentPlan').toUpperCase()}
            </AppText>
            {standing === 'cancelling' ? (
              <StatusPill icon="clock" label={t('billing.cancelling')} tone="warn" />
            ) : (
              <StatusPill icon="circle-check" label={t('billing.activeNow')} tone="ok" />
            )}
          </View>

          <View style={styles.kvRow}>
            <AppText style={[typeScale.title, { color: theme.text, flex: 1 }]}>
              {t(TIER_NAME_KEY[currentTier])}
            </AppText>
            <AppText tabular style={[typeScale.titleMedium, { color: theme.text }]}>
              {priceLabel(currentPrice, subscription?.term ?? term)}
            </AppText>
          </View>

          <AppText style={[typeScale.body, { color: theme.textSecondary }]}>
            {t(AUDIENCE_KEY[currentTier])}
          </AppText>
          <Meta>{renewLine}</Meta>

          {canUpgrade ? (
            <Button
              label={currentTier === 'free' ? t('common.upgrade') : t('billing.changePlan')}
              variant="action"
              onPress={() => setPaywall(true)}
            />
          ) : (
            <Button
              label={t('billing.enterpriseCta')}
              variant="outline"
              onPress={() => void Linking.openURL(SALES_MAILTO)}
            />
          )}

          {/* Usage is metered on its own page; this is the way there. */}
          <MotionPressable
            onPress={() => router.push('/settings/usage')}
            accessibilityRole="button"
            accessibilityLabel={t('settings.usageLink')}
            style={styles.usageLink}
          >
            <Icon name="sliders-horizontal" size={18} color={theme.textSecondary} />
            <View style={styles.usageCopy}>
              <AppText style={[typeScale.captionStrong, { color: theme.text }]}>{t('settings.usageLink')}</AppText>
              <Meta>{t('settings.usageLinkDesc')}</Meta>
            </View>
            <Icon name="chevron-right" size={16} color={theme.textSecondary} />
          </MotionPressable>
        </Card>
      </Reveal>

      {/* ── 2. What each plan costs ─────────────────────────────────────── */}
      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={t('billing.plans')} />

          {/* The term switch governs both the cards and the yearly saving. */}
          <SegmentedControl<Term>
            options={[
              { value: 'monthly', label: t('billing.monthly') },
              { value: 'yearly', label: t('billing.yearly') },
            ]}
            value={term}
            onChange={setTerm}
            accessibilityLabel={t('settings.yourPlan')}
          />
          {term === 'yearly' ? <Meta>{t('billing.saveUpTo', { pct: BEST_SAVINGS_PCT })}</Meta> : null}

          {PLAN_TIERS.map((target) => {
            const inr = priceFor(target, term);
            const isCurrent = target === currentTier;
            const isEnterprise = target === 'enterprise';
            return (
              <Card
                key={target}
                level={isCurrent ? 2 : 1}
                style={[
                  styles.planCard,
                  // The current plan is marked three ways and none of them is
                  // colour on its own: a heavier rule, a raised plate, and a
                  // pill that says "Your plan" in words.
                  isCurrent ? { borderColor: theme.ink, borderWidth: 2 } : null,
                ]}
              >
                <View style={styles.kvRow}>
                  <AppText style={[typeScale.titleMedium, { color: theme.text, flex: 1 }]}>
                    {t(TIER_NAME_KEY[target])}
                  </AppText>
                  <AppText tabular style={[typeScale.titleMedium, { color: theme.text }]}>
                    {priceLabel(inr, term)}
                  </AppText>
                </View>

                <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>
                  {t(AUDIENCE_KEY[target])}
                </AppText>

                <View style={styles.limitList}>
                  {cardLimits(target).map(({ label, cell }) => {
                    const { main, sub } = cellDisplay(cell);
                    return (
                      <View key={label} style={styles.limitRow}>
                        <View style={styles.limitLabel}>
                          <Meta>{t(label)}</Meta>
                        </View>
                        <AppText tabular style={[typeScale.captionStrong, { color: theme.text }]}>
                          {sub ? `${main} ${sub}` : main}
                        </AppText>
                      </View>
                    );
                  })}
                </View>

                {isCurrent ? (
                  <StatusPill icon="circle-check" label={t('billing.currentBadge')} tone="ok" />
                ) : isEnterprise ? (
                  <Meta>{t('paywall.enterpriseSales')}</Meta>
                ) : (
                  <Button
                    label={t('paywall.upgradeTo', { plan: t(TIER_NAME_KEY[target]) })}
                    variant="outline"
                    small
                    onPress={() => setPaywall(true)}
                  />
                )}

                {term === 'yearly' && inr > 0 ? (
                  <Meta>{t('billing.save', { pct: savingsPct(target) })}</Meta>
                ) : null}
              </Card>
            );
          })}
        </View>
      </Reveal>

      {/* ── 3. Add-ons: the escape hatch from a limit ──────────────────── */}
      <Reveal index={3}>
        <View style={styles.section}>
          <SectionHeader title={t('billing.addons')} />
          <Card padded={false}>
            {addons.map((addon, index) => {
              const labelKey = ADDON_LABEL_KEY[addon.id];
              return (
                <View
                  key={addon.id}
                  style={[
                    styles.addonRow,
                    index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                >
                  <AppText style={[typeScale.caption, { color: theme.text, flex: 1 }]}>
                    {labelKey ? t(labelKey) : addon.id}
                  </AppText>
                  <AppText tabular style={[typeScale.captionStrong, { color: theme.text }]}>
                    {`₹${addon.priceInr.toLocaleString('en-IN')}`}
                  </AppText>
                </View>
              );
            })}
          </Card>
          <Meta>{t('billing.addonNote')}</Meta>
        </View>
      </Reveal>

      {/* ── 4. The comparison table ──────────────────────────────────────── */}
      <Reveal index={4}>
        <View style={styles.section}>
          <SectionHeader title={t('settings.comparePlans')} />
          <Card level={1} padded={false} style={styles.tableCard}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              accessibilityHint={t('billing.matrixHint')}
              contentContainerStyle={styles.tableScroll}
            >
              <View>
                <View style={[styles.tableHead, { backgroundColor: theme.surfaceMuted }]}>
                  <View style={styles.featureCol} />
                  {PLAN_TIERS.map((target) => {
                    const isCurrent = target === currentTier;
                    return (
                      <View
                        key={target}
                        style={[styles.planCol, styles.headCol, isCurrent && { backgroundColor: theme.inkSoft }]}
                      >
                        <AppText
                          numberOfLines={2}
                          style={[typeScale.captionStrong, styles.centered, { color: theme.text }]}
                        >
                          {t(TIER_NAME_KEY[target])}
                        </AppText>
                        {isCurrent ? (
                          <View style={[styles.currentDot, { backgroundColor: theme.primary }]} />
                        ) : null}
                      </View>
                    );
                  })}
                </View>

                {PLAN_MATRIX.map((group) => (
                  <View key={group.id}>
                    <View style={[styles.groupRow, { borderTopColor: theme.border }]}>
                      <AppText style={[typeScale.overline, { color: theme.textSecondary }]}>
                        {t(group.label).toUpperCase()}
                      </AppText>
                    </View>
                    {group.rows.map((row) => (
                      <View
                        key={row.id}
                        accessible
                        accessibilityLabel={`${t(row.label)}: ${PLAN_TIERS.map(
                          (target) => `${t(TIER_NAME_KEY[target])} ${cellLabel(row.cells[target])}`,
                        ).join('. ')}`}
                        style={[styles.tableRow, { borderTopColor: theme.border }]}
                      >
                        <AppText style={[typeScale.caption, styles.featureCol, { color: theme.text }]}>
                          {t(row.label)}
                        </AppText>
                        {PLAN_TIERS.map((target) => {
                          const isCurrent = target === currentTier;
                          return (
                            <View
                              key={target}
                              style={[styles.planCol, isCurrent && { backgroundColor: theme.inkSoft }]}
                            >
                              <CellMark cell={row.cells[target]} />
                            </View>
                          );
                        })}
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

          {/* Identical on every tier, so stated once rather than padded into
              five columns that could only ever agree. */}
          <View style={[styles.note, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <View style={styles.noteHead}>
              <Icon name="check" size={14} color={theme.text} />
              <AppText style={[typeScale.captionStrong, { color: theme.text }]}>
                {t('billing.everyPlan')}
              </AppText>
            </View>
            <Meta>{t('billing.everyPlanBody')}</Meta>
            <Meta>
              {t('billing.fairUse', {
                social: FAIR_USE.proSocialImportsPerMonth,
                chat: FAIR_USE.aiProPlusChatMsgsPerDay,
                voice: FAIR_USE.aiProPlusVoiceNotesPerMonth,
                pantry: FAIR_USE.teamPantryItemsPerWorkspace,
              })}
            </Meta>
          </View>
        </View>
      </Reveal>

      {/* ── 5. Enterprise sits outside the self-serve ladder ────────────── */}
      <Reveal index={5}>
        <Card level={1} style={styles.plate}>
          <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{t('billing.enterpriseTitle')}</AppText>
          <AppText style={[typeScale.body, { color: theme.textSecondary }]}>{t('billing.enterpriseBody')}</AppText>
          <Button
            label={t('billing.enterpriseCta')}
            variant="outline"
            small
            onPress={() => void Linking.openURL(SALES_MAILTO)}
          />
        </Card>
      </Reveal>

      {/* ── 6. The subscription behind the current plan ─────────────────── */}
      {subscription ? (
        <Reveal index={6}>
          <View style={styles.section}>
            <SectionHeader title={t('settings.manageSubscription')} />
            <Card level={1} style={styles.plate}>
              <View style={styles.kvRow}>
                <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]}>
                  {t(TIER_NAME_KEY[currentTier])} · {subscription.term === 'yearly' ? t('billing.yearly') : t('billing.monthly')}
                </AppText>
                <StatusPill
                  icon={subscription.cancelAtPeriodEnd ? 'clock' : 'circle-check'}
                  label={subscription.status}
                  tone={subscription.cancelAtPeriodEnd ? 'warn' : 'ok'}
                />
              </View>
              <Meta>{renewLine}</Meta>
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

      {/* ── 7. Invoices ─────────────────────────────────────────────────── */}
      <Reveal index={7}>
        <View style={styles.section}>
          <SectionHeader title={t('settings.invoices')} />
          {invoices.length === 0 ? (
            <Meta>{t('common.empty')}</Meta>
          ) : (
            <Card padded={false}>
              {invoices.map((invoice, index) => (
                <View
                  key={invoice.id}
                  style={[
                    styles.invoiceRow,
                    index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                >
                  <View style={styles.invoiceCopy}>
                    <AppText style={[typeScale.body, { color: theme.text }]}>{invoice.description}</AppText>
                    <Meta>{new Date(invoice.createdAt).toLocaleDateString()}</Meta>
                  </View>
                  <View style={styles.invoiceRight}>
                    <AppText tabular style={[typeScale.body, { color: theme.text }]}>
                      {`₹${invoice.amountInr.toLocaleString('en-IN')}`}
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

      <PaywallSheet visible={paywall} trigger="settings.billing" onClose={() => setPaywall(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[1] },
  section: { gap: spacing[2] },
  plate: { gap: spacing[3] },
  hero: { gap: spacing[3] },
  skeleton: { gap: spacing[3] },
  kvRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  errorRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  usageLink: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingTop: spacing[3], borderTopWidth: StyleSheet.hairlineWidth, minHeight: 44,
  },
  usageCopy: { flex: 1, gap: 1 },

  // Plan cards
  planCard: { gap: spacing[2] },
  limitList: { gap: spacing[1] },
  limitRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  // The label takes the slack and wraps; the value never gets pushed off the
  // card at 320pt.
  limitLabel: { flex: 1 },

  // Add-ons
  addonRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], padding: spacing[3], minHeight: 44 },

  // Comparison table. The feature column is fixed and the plan columns scroll
  // beneath it: five plans and a label do not fit on a 320pt screen, and
  // shrinking the type until they do is what made the old table unreadable.
  // The page itself never overflows — the scroll is inside this card.
  tableCard: { overflow: 'hidden' },
  tableScroll: { flexGrow: 1 },
  tableHead: { flexDirection: 'row', alignItems: 'flex-end', paddingVertical: spacing[2] },
  headCol: { paddingVertical: spacing[1], gap: 4 },
  tableRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing[2] },
  groupRow: {
    paddingHorizontal: spacing[3], paddingTop: spacing[3], paddingBottom: spacing[1],
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  featureCol: { width: 124, paddingLeft: spacing[3], paddingRight: spacing[2] },
  planCol: { width: 76, alignItems: 'center', gap: 2, paddingHorizontal: 2 },
  centered: { textAlign: 'center' },
  cellValue: { textAlign: 'center' },
  currentDot: { width: 5, height: 5, borderRadius: 3 },
  tableFoot: { padding: spacing[2], alignItems: 'center' },

  // The "identical everywhere" and fair-use notes
  note: { gap: spacing[1], padding: spacing[3], borderRadius: radius.control, borderWidth: 1 },
  noteHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },

  // Invoices
  invoiceRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], padding: spacing[3] },
  invoiceCopy: { flex: 1, gap: 2 },
  invoiceRight: { alignItems: 'flex-end', gap: spacing[1] },
});
