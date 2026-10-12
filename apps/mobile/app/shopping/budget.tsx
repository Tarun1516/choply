// Budget Agent surface (FR-4.4): month-to-date grocery spend vs the monthly
// cap from GET /shopping/budget/summary, plus connected store accounts from
// GET /shopping/linked-accounts. NOTE the shape vs the brief: the route
// returns aggregate totals + a per-label breakdown (topLabels), not a raw
// entries[] ledger, and there is no autobuy block in this payload — the
// monthly limit is budget.monthlyCapMinor, which is null until the user sets
// one (shopping.budgetUnset).
import { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, ScrollView, ActivityIndicator, RefreshControl } from 'react-native';
import { router, Stack } from 'expo-router';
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

function PlatformName({ platform }: { platform: string }) {
  const known = (PLATFORMS as string[]).includes(platform) ? platformLabel(platform as CheckoutPlatform) : null;
  return <Text style={{ fontWeight: '600' }}>{known ?? platform}</Text>;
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
        <Text style={{ color: theme.textSecondary, marginTop: 10 }}>{t('common.loading')}</Text>
      </View>
    );
  }

  if (error || !summary) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
        <Text style={{ color: theme.error, textAlign: 'center' }}>{error ?? t('shopping.loadFailed')}</Text>
        <Pressable onPress={() => void load()} style={{ backgroundColor: theme.primary, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10 }}>
          <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('common.retry')}</Text>
        </Pressable>
        <Pressable onPress={() => router.back()} accessibilityRole="button">
          <Text style={{ color: theme.textSecondary }}>{t('shopping.backToShopping')}</Text>
        </Pressable>
      </View>
    );
  }

  const capMinor = summary.budget.monthlyCapMinor;
  const remainingMinor = capMinor != null ? capMinor - summary.totalMinor : null;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.primary} />}
    >
      <Stack.Screen options={{ title: t('shopping.budgetHeader') }} />

      <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ alignSelf: 'flex-start' }}>
        <Text style={{ color: theme.textSecondary, fontWeight: '600' }}>← {t('shopping.backToShopping')}</Text>
      </Pressable>

      <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('shopping.budgetHeader')}</Text>
      <Text style={{ color: theme.textSecondary, marginTop: -8 }}>{summary.month}</Text>

      {/* Spent / limit / remaining — overBudget turns the row error-red */}
      <View style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: summary.budget.alert ? theme.error : theme.border, gap: 10 }}>
        <Text style={{ fontSize: 26, fontWeight: '700', color: theme.text }}>
          {t('shopping.spentThisMonth', { amount: formatMinor(summary.totalMinor) })}
        </Text>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={{ color: theme.textSecondary }}>{t('shopping.monthlyLimit')}</Text>
          <Text style={{ color: theme.text, fontWeight: '600' }}>
            {capMinor == null ? t('shopping.budgetUnset') : formatMinor(capMinor)}
          </Text>
        </View>
        {remainingMinor != null ? (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ color: theme.textSecondary }}>
              {remainingMinor >= 0 ? t('shopping.remaining', { amount: formatMinor(remainingMinor) }) : t('shopping.overBudget', { amount: formatMinor(-remainingMinor) })}
            </Text>
            <Text style={{ color: summary.budget.alert ? theme.error : theme.success, fontWeight: '700' }}>{summary.budget.pct}%</Text>
          </View>
        ) : null}
        {/* Utilization bar (QuotaBar-style, screen-local to avoid shared edits) */}
        {capMinor != null && capMinor > 0 ? (
          <View style={{ height: 8, borderRadius: 999, backgroundColor: theme.surfaceMuted, overflow: 'hidden' }}>
            <View
              style={{
                height: 8,
                borderRadius: 999,
                width: `${Math.min(100, summary.budget.pct)}%`,
                backgroundColor: summary.budget.alert ? theme.error : theme.primary,
              }}
            />
          </View>
        ) : null}
      </View>

      {/* Per-label breakdown (route caps this at the 5 biggest merchants) */}
      <View style={{ gap: 8 }}>
        <Text style={{ fontSize: 16, fontWeight: '700', color: theme.text }}>{t('shopping.items')}</Text>
        {summary.topLabels.length === 0 ? (
          <Text style={{ color: theme.textSecondary }}>{t('common.empty')}</Text>
        ) : (
          summary.topLabels.map((l) => (
            <View
              key={l.label}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
            >
              <Text style={{ color: theme.text, flex: 1 }} numberOfLines={1}>
                {l.label}
              </Text>
              <Text style={{ color: theme.text, fontWeight: '600' }}>{formatMinor(l.amountMinor)}</Text>
            </View>
          ))
        )}
        <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
          {t('shopping.itemCount', { count: summary.entryCount })}
        </Text>
      </View>

      {/* Connected store accounts (FR-4.2 rails) */}
      <View style={{ gap: 8 }}>
        <Text style={{ fontSize: 16, fontWeight: '700', color: theme.text }}>{t('shopping.linkAccounts')}</Text>
        {accounts.length === 0 ? (
          <Text style={{ color: theme.textSecondary }}>{t('shopping.noLinkedAccounts')}</Text>
        ) : (
          accounts.map((a) => (
            <View
              key={a.id}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <PlatformName platform={a.platform} />
                <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                  {new Date(a.linkedAt).toLocaleDateString()}
                  {a.scopes.length > 0 ? ` · ${a.scopes.join(', ')}` : ''}
                </Text>
              </View>
              <Text style={{ color: a.status === 'linked' ? theme.success : theme.warning, fontWeight: '600', fontSize: 12 }}>
                {a.status}
              </Text>
            </View>
          ))
        )}
      </View>

      <PaywallSheet visible={paywall} trigger="budget_summary" onClose={() => setPaywall(false)} />
    </ScrollView>
  );
}
