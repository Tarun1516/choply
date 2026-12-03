// Budget Agent surface (FR-4.4): month-to-date grocery spend vs the monthly
// cap from GET /shopping/budget/summary, plus connected store accounts from
// GET /shopping/linked-accounts. NOTE the shape vs the brief: the route
// returns aggregate totals + a per-label breakdown (topLabels), not a raw
// entries[] ledger, and there is no autobuy block in this payload — the
// monthly limit is budget.monthlyCapMinor, which is null until the user sets
// one (shopping.budgetUnset).
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, ScrollView, ActivityIndicator, RefreshControl } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import { router, Stack } from 'expo-router';
import Icon from '@/components/Icon';
import {
  fetchBudgetSummary,
  fetchLinkedAccounts,
  isEntitlementError,
  apiErrorMessage,
  formatMinor,
  type BudgetSummary,
  type LinkedAccount,
} from '@/lib/shoppingApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import PaywallSheet from '@/components/PaywallSheet';
import { platformLabel, PLATFORMS } from '@/components/shopping/PlatformPicker';
import type { CheckoutPlatform } from '@/lib/shoppingApi';
import AppText from '@/components/AppText';

function PlatformName({ platform }: { platform: string }) {
  const known = (PLATFORMS as string[]).includes(platform) ? platformLabel(platform as CheckoutPlatform) : null;
  return <AppText style={{ fontWeight: '600' }}>{known ?? platform}</AppText>;
}

export default function BudgetScreen() {
  const theme = useTheme();
  const [summary, setSummary] = useState<BudgetSummary | null>(null);
  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState(false);

  const load = useCallback(async () => {
    try {
      const [budget, linked] = await Promise.all([
        fetchBudgetSummary(),
        fetchLinkedAccounts().catch(() => ({ data: [] as LinkedAccount[] })), // non-fatal
      ]);
      setSummary(budget);
      setAccounts(linked.data);
      setError(null);
    } catch (e) {
      if (isEntitlementError(e)) setPaywall(true);
      else setError(apiErrorMessage(e, t('shopping.loadFailed')));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color={theme.primary} />
        <AppText style={{ color: theme.textSecondary, marginTop: 12 }}>{t('common.loading')}</AppText>
      </View>
    );
  }

  if (error || !summary) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
        <AppText style={{ color: theme.error, textAlign: 'center' }}>{error ?? t('shopping.loadFailed')}</AppText>
        <Pressable onPress={() => void load()} style={{ backgroundColor: theme.primary, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12 }}>
          <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('common.retry')}</AppText>
        </Pressable>
        <Pressable onPress={() => router.back()} accessibilityRole="button">
          <AppText style={{ color: theme.textSecondary }}>{t('shopping.backToShopping')}</AppText>
        </Pressable>
      </View>
    );
  }

  const capMinor = summary.budget.monthlyCapMinor;
  const remainingMinor = capMinor != null ? capMinor - summary.totalMinor : null;

  return (
    <View style={{ flex: 1 }}>
      <ChoplyTopBar />
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.primary} />}
      >
        <Stack.Screen options={{ title: t('shopping.budgetHeader') }} />

        <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name="chevron-left" size={16} color={theme.textSecondary} />
          <AppText style={{ color: theme.textSecondary, fontWeight: '600' }}>{t('shopping.backToShopping')}</AppText>
        </Pressable>

        <AppText style={{ ...typeScale.title, color: theme.text }}>{t('shopping.budgetHeader')}</AppText>
        <AppText style={{ color: theme.textSecondary, marginTop: -8 }}>{summary.month}</AppText>

        {/* Spent / limit / remaining — overBudget turns the row error-red */}
        <View style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: summary.budget.alert ? theme.error : theme.border, gap: 12 }}>
          <AppText style={{ ...typeScale.display, color: theme.text }}>
            {t('shopping.spentThisMonth', { amount: formatMinor(summary.totalMinor) })}
          </AppText>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <AppText style={{ color: theme.textSecondary }}>{t('shopping.monthlyLimit')}</AppText>
            <AppText style={{ color: theme.text, fontWeight: '600' }}>
              {capMinor == null ? t('shopping.budgetUnset') : formatMinor(capMinor)}
            </AppText>
          </View>
          {remainingMinor != null ? (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <AppText style={{ color: theme.textSecondary }}>
                {remainingMinor >= 0 ? t('shopping.remaining', { amount: formatMinor(remainingMinor) }) : t('shopping.overBudget', { amount: formatMinor(-remainingMinor) })}
              </AppText>
              <AppText style={{ color: summary.budget.alert ? theme.error : theme.success, fontWeight: '600' }}>{summary.budget.pct}%</AppText>
            </View>
          ) : null}
          {/* Utilization bar (QuotaBar-style, screen-local to avoid shared edits) */}
          {capMinor != null && capMinor > 0 ? (
            <View style={{ height: 8, borderRadius: 10, backgroundColor: theme.surfaceMuted, overflow: 'hidden' }}>
              <View
                style={{
                  height: 8,
                  borderRadius: 10,
                  width: `${Math.min(100, summary.budget.pct)}%`,
                  backgroundColor: summary.budget.alert ? theme.error : theme.primary,
                }}
              />
            </View>
          ) : null}
        </View>

        {/* Per-label breakdown (route caps this at the 5 biggest merchants) */}
        <View style={{ gap: 8 }}>
          <AppText style={{ ...typeScale.titleMedium, color: theme.text }}>{t('shopping.items')}</AppText>
          {summary.topLabels.length === 0 ? (
            <AppText style={{ color: theme.textSecondary }}>{t('common.empty')}</AppText>
          ) : (
            summary.topLabels.map((l) => (
              <View
                key={l.label}
                style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 12, borderRadius: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
              >
                <AppText style={{ color: theme.text, flex: 1 }} numberOfLines={1}>
                  {l.label}
                </AppText>
                <AppText style={{ color: theme.text, fontWeight: '600' }}>{formatMinor(l.amountMinor)}</AppText>
              </View>
            ))
          )}
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
            {t('shopping.itemCount', { count: summary.entryCount })}
          </AppText>
        </View>

        {/* Connected store accounts (FR-4.2 rails) */}
        <View style={{ gap: 8 }}>
          <AppText style={{ ...typeScale.titleMedium, color: theme.text }}>{t('shopping.linkAccounts')}</AppText>
          {accounts.length === 0 ? (
            <AppText style={{ color: theme.textSecondary }}>{t('shopping.noLinkedAccounts')}</AppText>
          ) : (
            accounts.map((a) => (
              <View
                key={a.id}
                style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 12, borderRadius: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}
              >
                <View style={{ flex: 1, gap: 4 }}>
                  <PlatformName platform={a.platform} />
                  <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
                    {new Date(a.linkedAt).toLocaleDateString()}
                    {a.scopes.length > 0 ? ` · ${a.scopes.join(', ')}` : ''}
                  </AppText>
                </View>
                <AppText style={{ color: a.status === 'linked' ? theme.success : theme.warningText, ...typeScale.captionStrong }}>
                  {a.status}
                </AppText>
              </View>
            ))
          )}
        </View>

        <PaywallSheet visible={paywall} trigger="budget_summary" onClose={() => setPaywall(false)} />
      </ScrollView>
    </View>
  );
}
