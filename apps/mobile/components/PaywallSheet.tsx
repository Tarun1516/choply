// PaywallSheet (FR-1 caps → conversion): shown when a cap is hit, when the cook
// taps an upgrade, and once at the end of onboarding. Prices come from
// GET /v1/billing/plans; who gets a free trial or the closing offer comes from
// GET /v1/billing/offers and, on the app stores, from the store products. The
// sheet never promises a trial or a discount the checkout will not give.
//
// Rails: iOS/Android store purchases via RevenueCat; otherwise Razorpay's
// hosted pages. Webhooks grant the plan server-side.
import { useCallback, useEffect, useState } from 'react';
import { Modal, View, Pressable, ActivityIndicator, ScrollView, Linking } from 'react-native';
import { priceInrFor, yearlySavingsPct, type BillingTerm } from '@choply/shared';
import { typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import {
  listPlans, fetchBillingOffers, createRazorpaySubscription, createRazorpayLifetime,
  type PlanView, type BillingOffers,
} from '@/lib/endpoints';
import { planPriceLabel } from '@/lib/planPrice';
import { purchasePlan, purchasesConfigured, storeOffers } from '@/lib/purchases';
import { BEST_SAVINGS_PCT, TIER_NAME_KEY, cardLimits, isSoldFor } from '@/lib/plans';
import { storageGet, storageSet } from '@/lib/storage';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import SegmentedControl from '@/components/SegmentedControl';
import SheetClose from '@/components/SheetClose';
import Mascot from '@/components/onboarding/Mascot';
import { cellDisplay } from '@/components/planCell';

const OFFER_SEEN_KEY = 'choply.closingOffer.seen';
type PaidPlan = 'pro' | 'ai_pro_plus' | 'team';

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

export default function PaywallSheet({
  visible,
  trigger,
  onClose,
  limit,
  feature,
}: {
  visible: boolean;
  trigger: string;
  onClose: () => void;
  /** Both set only when a cap was actually hit. */
  limit?: number;
  feature?: string;
}) {
  const theme = useTheme();
  const [plans, setPlans] = useState<PlanView[] | null>(null);
  const [offers, setOffers] = useState<BillingOffers | null>(null);
  const [store, setStore] = useState<{ trialPlans: string[]; packageIds: string[] }>({ trialPlans: [], packageIds: [] });
  const [term, setTerm] = useState<BillingTerm>('yearly');
  const [view, setView] = useState<'plans' | 'offer'>('plans');
  const [loadFailed, setLoadFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [purchasing, setPurchasing] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setView('plans');
    setTerm('yearly');
    setProblem(null);
    track(ANALYTICS_EVENTS.paywallShown, { trigger });
    let cancelled = false;
    void (async () => {
      try {
        const res = await listPlans();
        if (cancelled) return;
        setPlans(res.plans.filter((p) => p.id !== 'free' && p.id !== 'enterprise'));
        setLoadFailed(false);
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    })();
    // Offers are a bonus: without them the plans are still for sale.
    void fetchBillingOffers().then((o) => { if (!cancelled) setOffers(o); }).catch(() => {});
    void storeOffers().then((s) => { if (!cancelled) setStore(s); });
    return () => {
      cancelled = true;
    };
  }, [visible, trigger]);

  const onStore = purchasesConfigured();
  const offer = offers?.closingOffer && !offers.lifetimeOwned
    && (!onStore || store.packageIds.includes('pro_yearly_offer')) ? offers.closingOffer : null;
  const trialDaysFor = (plan: string): number => (
    term === 'yearly' && offers?.trial?.tiers.includes(plan) && (!onStore || store.trialPlans.includes(plan))
      ? offers.trial.days : 0
  );

  /** The first close by a first-time visitor shows the offer; after that, close. */
  const dismiss = useCallback(async () => {
    if (view === 'plans' && offer && plans && !(await storageGet(OFFER_SEEN_KEY))) {
      await storageSet(OFFER_SEEN_KEY, '1');
      setProblem(null);
      setView('offer');
      return;
    }
    onClose();
  }, [view, offer, plans, onClose]);

  const buy = useCallback(
    async (plan: PaidPlan, chosen: BillingTerm, closing = false) => {
      setPurchasing(closing ? 'offer' : plan);
      setProblem(null);
      try {
        if (purchasesConfigured()) {
          const res = await purchasePlan(plan, closing ? 'yearly_offer' : chosen);
          if (res.ok) {
            track(ANALYTICS_EVENTS.planPurchased, { plan, term: chosen, rail: 'revenuecat' });
            onClose();
            return;
          }
          if (res.cancelled) return; // the cook dismissed the store sheet
          if (!res.unavailable) {
            setProblem(res.error ?? t('errors.unknown'));
            return;
          }
          // unavailable → drop through to Razorpay
        }
        const url = chosen === 'lifetime'
          ? (await createRazorpayLifetime()).paymentUrl
          : (await createRazorpaySubscription(plan, chosen, closing ? 'closing' : undefined)).paymentUrl;
        if (!url) {
          // Saying "saved" here would claim a purchase the cook never made.
          setProblem(t('paywall.noPaymentPageBody'));
          return;
        }
        await Linking.openURL(url);
        track(ANALYTICS_EVENTS.planPurchased, { plan, term: chosen, rail: 'razorpay' });
        onClose();
      } catch (e) {
        const message = e instanceof Error ? e.message : t('errors.unknown');
        // Missing payment keys read like a bug in the app unless named.
        setProblem(/razorpay|payment|provider/i.test(message) && /not configured|provider error|502/i.test(message)
          ? t('paywall.paymentsUnavailableBody')
          : message);
      } finally {
        setPurchasing(null);
      }
    },
    [onClose],
  );

  const priceLabel = (plan: PlanView) => planPriceLabel(plan, term, {
    custom: t('common.unknown'),
    perWeek: t('billing.perWeek'),
    perMonth: t('billing.perMonth'),
    perYear: t('billing.perYear'),
  });

  const shown = (plans ?? []).filter((p) => (
    isSoldFor(p.id as PaidPlan, term) && !(offers?.lifetimeOwned && p.id === 'pro')
  ));

  const title = view === 'offer' && offer
    ? t('paywall.offerTitle', { pct: offer.percentOff })
    : limit !== undefined && feature
      ? t('paywall.capHit', { limit, feature })
      : t('paywall.choose');

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={() => void dismiss()}>
      <Pressable style={{ flex: 1, backgroundColor: theme.overlay }} onPress={() => void dismiss()}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={{
            position: 'absolute', left: 0, right: 0, bottom: 0,
            maxHeight: '90%', borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
            backgroundColor: theme.bg, padding: spacing[5], gap: spacing[4],
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing[2] }}>
            <AppText accessibilityRole="header" style={[typeScale.title, { color: theme.text, flex: 1 }]}>{title}</AppText>
            <SheetClose onClose={() => void dismiss()} />
          </View>

          {view === 'offer' && offer ? (
            <View style={{ gap: spacing[4], alignItems: 'center' }}>
              <Mascot mood="cheer" label={t('onboarding.pipLabel')} />
              <AppText style={[typeScale.bodyLarge, { color: theme.text, textAlign: 'center' }]}>
                {t('paywall.offerBody', { first: inr(offer.firstYearInr), regular: inr(offer.regularInr) })}
              </AppText>
              {problem ? <AppText accessibilityLiveRegion="polite" style={{ color: theme.error }}>{problem}</AppText> : null}
              <View style={{ alignSelf: 'stretch', gap: spacing[2] }}>
                <Button
                  label={t('paywall.offerAccept', { pct: offer.percentOff })}
                  variant="action"
                  loading={purchasing === 'offer'}
                  disabled={purchasing !== null}
                  onPress={() => void buy(offer.planTier, offer.term, true)}
                />
                <Button label={t('paywall.offerDecline')} variant="quiet" onPress={onClose} />
              </View>
            </View>
          ) : (
            <>
              <View style={{ gap: spacing[2] }}>
                <SegmentedControl<BillingTerm>
                  options={[
                    { value: 'weekly', label: t('billing.weekly') },
                    { value: 'monthly', label: t('billing.monthly') },
                    { value: 'yearly', label: t('billing.yearly') },
                    { value: 'lifetime', label: t('billing.lifetime') },
                  ]}
                  value={term}
                  onChange={(next) => { setProblem(null); setTerm(next); }}
                  accessibilityLabel={t('paywall.choose')}
                />
                <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>
                  {term === 'yearly' ? t('billing.saveUpTo', { pct: BEST_SAVINGS_PCT })
                    : term === 'lifetime' ? t('paywall.lifetimeNote')
                    : t('paywall.cancelAnytime')}
                </AppText>
              </View>

              {problem ? <AppText accessibilityLiveRegion="polite" style={{ color: theme.error }}>{problem}</AppText> : null}

              {loadFailed ? (
                <AppText style={{ color: theme.error }}>{t('common.loadFailed')}</AppText>
              ) : plans === null ? (
                <ActivityIndicator color={theme.primary} style={{ paddingVertical: spacing[6] }} />
              ) : (
                <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: spacing[3] }}>
                  {shown.length === 0 ? (
                    <AppText style={{ color: theme.textSecondary }}>{t('paywall.lifetimeOwned')}</AppText>
                  ) : null}
                  {shown.map((p) => {
                    const id = p.id as PaidPlan;
                    const trialDays = trialDaysFor(id);
                    const lead = id === 'pro';
                    const yearly = priceInrFor(id, 'yearly');
                    return (
                      <View key={p.id} style={{ borderRadius: radius.card, borderWidth: lead ? 2 : 1, borderColor: lead ? theme.primary : theme.border, backgroundColor: theme.surface, padding: spacing[4], gap: spacing[2] }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: spacing[2] }}>
                          <AppText style={[typeScale.titleMedium, { color: theme.text, flex: 1 }]}>{t(TIER_NAME_KEY[id])}</AppText>
                          <AppText tabular style={[typeScale.titleMedium, { color: theme.primaryText }]}>{priceLabel(p)}</AppText>
                        </View>
                        {term === 'yearly' ? (
                          <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{t('billing.save', { pct: yearlySavingsPct(id) })}</AppText>
                        ) : null}
                        <View style={{ gap: spacing[1] }}>
                          {cardLimits(id).slice(0, 3).map(({ label, cell }) => {
                            const { main, sub } = cellDisplay(cell);
                            return (
                              <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[2] }}>
                                <Icon name="check" size={14} color={theme.textSecondary} />
                                <AppText style={[typeScale.caption, { color: theme.textSecondary, flex: 1 }]}>{t(label)}</AppText>
                                <AppText tabular style={[typeScale.captionStrong, { color: theme.text }]}>{sub ? `${main} ${sub}` : main}</AppText>
                              </View>
                            );
                          })}
                        </View>
                        <Button
                          label={trialDays ? t('paywall.startTrial', { days: trialDays })
                            : term === 'lifetime' ? t('paywall.buyLifetime')
                            : t('paywall.upgradeTo', { plan: t(TIER_NAME_KEY[id]) })}
                          variant={lead ? 'action' : 'outline'}
                          loading={purchasing === id}
                          disabled={purchasing !== null}
                          onPress={() => void buy(id, term)}
                        />
                        {trialDays && yearly ? (
                          <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>
                            {t('paywall.trialLine', { days: trialDays, price: `${inr(yearly)}${t('billing.perYear')}` })}
                          </AppText>
                        ) : null}
                      </View>
                    );
                  })}
                </ScrollView>
              )}
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
