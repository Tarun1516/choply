// PaywallSheet (FR-1 caps → conversion): shown when a 402 ENTITLEMENT_LIMIT
// fires or the user taps an upgrade CTA. Renders PRD §8 pricing verbatim from
// GET /v1/billing/plans and emits `paywall_shown{trigger}` for the funnel tile
// (docs/12 §8). Purchase rail: Razorpay subscription → hosted mandate page
// (UPI AutoPay / card e-mandate; the subscription.activated/charged webhooks
// grant and renew the tier server-side).
import { useCallback, useEffect, useState } from 'react';
import { Modal, View, Pressable, ActivityIndicator, ScrollView, Linking, Alert } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { listPlans, createRazorpaySubscription, type PlanView } from '@/lib/endpoints';
import { planPriceLabel } from '@/lib/planPrice';
import { purchasePlan, purchasesConfigured } from '@/lib/purchases';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import AppText from '@/components/AppText';
import SheetClose from '@/components/SheetClose';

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

export default function PaywallSheet({
  visible,
  trigger,
  onClose,
}: {
  visible: boolean;
  trigger: string;
  onClose: () => void;
}) {
  const theme = useTheme();
  const [plans, setPlans] = useState<PlanView[] | null>(null);
  const [term, setTerm] = useState<'monthly' | 'yearly'>('monthly');
  const [error, setError] = useState<string | null>(null);
  const [purchasing, setPurchasing] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    // Funnel tile: paywall_shown{trigger} → plan_purchased (PRD §11).
    track(ANALYTICS_EVENTS.paywallShown, { trigger });
    let cancelled = false;
    void (async () => {
      try {
        const res = await listPlans();
        if (!cancelled) setPlans(res.plans.filter((p) => p.id !== 'free' && p.id !== 'enterprise'));
        setError(null);
      } catch {
        if (!cancelled) setError(t('common.loadFailed'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, trigger]);

  const choose = useCallback(
    async (plan: PlanView) => {
      if (plan.id !== 'pro' && plan.id !== 'ai_pro_plus' && plan.id !== 'team') return;
      setPurchasing(plan.id);
      try {
        // Prefer the app-store rail (RevenueCat) when the SDK is live; fall
        // back to the Razorpay hosted rail otherwise (web, Expo Go, no key).
        if (purchasesConfigured()) {
          const res = await purchasePlan(plan.id as 'pro' | 'ai_pro_plus' | 'team', term);
          if (res.ok) {
            track(ANALYTICS_EVENTS.planPurchased, { plan: plan.id, term, rail: 'revenuecat' });
            onClose();
            return;
          }
          if (res.cancelled) return; // user dismissed the store sheet
          if (!res.unavailable) {
            Alert.alert(t('common.error'), res.error ?? t('errors.unknown'));
            return;
          }
          // unavailable → drop through to Razorpay
        }
        const sub = await createRazorpaySubscription(plan.id, term);
        // Hosted mandate authorisation — subscription.activated/charged
        // webhooks grant and auto-renew the tier; entitlements refresh on
        // next launch. Amounts above UPI AutoPay's ₹15,000 per-debit cap
        // (team yearly) must be authorised with a card on the same page.
        const url = sub.paymentUrl;
        if (!url) {
          // A created subscription with no hosted page is a server/config
          // problem (Razorpay keys present but the response had no short_url).
          // Saying "saved" here would claim a purchase the cook never made.
          Alert.alert(t('paywall.noPaymentPageTitle'), t('paywall.noPaymentPageBody'));
          return;
        }
        await Linking.openURL(url);
        track(ANALYTICS_EVENTS.planPurchased, { plan: plan.id, term, rail: 'razorpay' });
        onClose();
      } catch (e) {
        // The most common failure is that payment keys are not configured on
        // the API (Razorpay answers 502 PROVIDER_ERROR). A bare "Razorpay not
        // configured" reads like a bug in the app, so name the cause and what
        // to do instead of dead-ending the upgrade button.
        const message = e instanceof Error ? e.message : t('errors.unknown');
        if (/razorpay|payment|provider/i.test(message) && /not configured|provider error|502/i.test(message)) {
          Alert.alert(t('paywall.paymentsUnavailableTitle'), t('paywall.paymentsUnavailableBody'));
        } else {
          Alert.alert(t('common.error'), message);
        }
      } finally {
        setPurchasing(null);
      }
    },
    [onClose, term],
  );

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: theme.overlay }} onPress={onClose}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={{
            position: 'absolute', left: 0, right: 0, bottom: 0,
            maxHeight: '85%', borderTopLeftRadius: 24, borderTopRightRadius: 24,
            backgroundColor: theme.bg, padding: 20, gap: 16,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
            <AppText style={{ ...typeScale.title, color: theme.text, flex: 1 }}>{t('paywall.capHit', { limit: '', feature: '' })}</AppText>
            <SheetClose onClose={onClose} />
          </View>
          <AppText style={{ color: theme.textSecondary }}>{t('paywall.features')}</AppText>

          <View style={{ flexDirection: 'row', backgroundColor: theme.surfaceMuted, borderRadius: 10, padding: 4 }}>
            {(['monthly', 'yearly'] as const).map((tm) => (
              <Pressable key={tm} onPress={() => setTerm(tm)} style={{ flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 10, backgroundColor: term === tm ? theme.surface : 'transparent' }}>
                <AppText style={{ fontWeight: '600', color: theme.text }}>{tm === 'monthly' ? t('billing.monthly') : t('paywall.yearlyDiscount', { pct: 25 })}</AppText>
              </Pressable>
            ))}
          </View>

          {plans === null && !error ? (
            <ActivityIndicator color={theme.primary} style={{ paddingVertical: 24 }} />
          ) : error ? (
            <AppText style={{ color: theme.error }}>{error}</AppText>
          ) : (
            <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 12 }}>
              {(plans ?? []).map((p) => (
                <View key={p.id} style={{ borderRadius: 16, borderWidth: 1, borderColor: p.id === 'ai_pro_plus' ? theme.primary : theme.border, backgroundColor: theme.surface, padding: 16 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <AppText style={{ ...typeScale.titleMedium, color: theme.text }}>{planTitle(p.id)}</AppText>
                    <AppText style={{ ...typeScale.titleMedium, color: theme.primaryText }}>
                      {planPriceLabel(p, term, {
                        custom: t('common.unknown'),
                        perMonth: t('billing.perMonth'),
                        perYear: t('billing.perYear'),
                      })}
                    </AppText>
                  </View>
                  <AppText style={{ color: theme.textSecondary, marginTop: 4 }}>
                    {t('paywall.features')}
                  </AppText>
                  <Pressable
                    onPress={() => void choose(p)}
                    disabled={purchasing !== null}
                    style={{ marginTop: 12, padding: 12, borderRadius: 10, alignItems: 'center', backgroundColor: theme.primary }}
                  >
                    {purchasing === p.id ? (
                      <ActivityIndicator color={theme.onPrimary} />
                    ) : (
                      <AppText style={{ color: theme.onFilled, fontWeight: '600' }}>{t('paywall.upgradeTo', { plan: planTitle(p.id) })}</AppText>
                    )}
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          )}

          <Pressable onPress={onClose} style={{ alignItems: 'center', paddingVertical: 8 }}>
            <AppText style={{ color: theme.textSecondary }}>{t('common.close')}</AppText>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
