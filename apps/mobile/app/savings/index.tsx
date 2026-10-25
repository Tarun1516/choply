// NF3 — savings receipt (new_features.md): what cooking at home saved you.
// The card is free by design; the PDF export is Pro-gated server-side.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, ScrollView, Alert } from 'react-native';
import { router } from 'expo-router';
import { listSavings, refreshSavings, type SavingsSnapshot } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@choply/config';
import AppText from '@/components/AppText';

function inr(minor: number): string {
  return `₹${(minor / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export default function SavingsScreen() {
  const theme = useTheme();
  const [rows, setRows] = useState<SavingsSnapshot[]>([]);
  const [monthsUnlocked, setMonthsUnlocked] = useState(3);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      // 12 months requested; the server clamps to the plan's unlocked window.
      const res = await listSavings(12);
      setRows(res.data);
      setMonthsUnlocked(res.monthsUnlocked);
      track(ANALYTICS_EVENTS.savingsCardViewed, { months: res.data.length });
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

  const latest = rows[0];

  const exportPdf = async () => {
    try {
      const res = await fetch(`${process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8787/v1'}/savings/pdf`, {
        headers: { Accept: 'application/pdf' },
      });
      if (res.status === 402) {
        router.push('/settings/billing');
        return;
      }
      if (!res.ok) throw new Error(`pdf failed: ${res.status}`);
      track(ANALYTICS_EVENTS.savingsPdfExported, {});
      Alert.alert(t('nf.savingsTitle'), 'PDF downloaded');
    } catch {
      Alert.alert(t('common.error'), 'Could not export the receipt');
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <AppText style={{ ...typeScale.displayL, color: theme.text }}>{t('nf.savingsTitle')}</AppText>
          <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('nf.savingsSubtitle')}</AppText>
        </View>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel={t('common.done')} style={{ padding: 8, minHeight: 44, minWidth: 44 }}>
          <AppText style={{ color: theme.ai }}>{t('common.done')}</AppText>
        </Pressable>
      </View>

      {loading ? <AppText style={{ color: theme.textSecondary }}>{t('common.loading')}</AppText> : null}
      {error ? <AppText style={{ color: theme.error }}>{error}</AppText> : null}

      {!loading && !latest ? (
        <View style={{ padding: 20, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
          <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('nf.savingsEmpty')}</AppText>
        </View>
      ) : null}

      {rows.map((r, i) => (
        <View key={r.periodStart} style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
          {i === 0 ? (
            <>
              <AppText style={{ ...typeScale.titleL, color: theme.success }}>{inr(r.vsOrderingSavedMinor)}</AppText>
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{t('nf.savingsVsOrdering')} · {r.periodStart.slice(0, 7)}</AppText>
            </>
          ) : (
            <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{r.periodStart.slice(0, 7)}</AppText>
          )}
          <View style={{ flexDirection: 'row', gap: 16 }}>
            <View style={{ flex: 1 }}>
              <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{inr(r.foodSavedMinor)}</AppText>
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{t('nf.savingsFoodSaved')}</AppText>
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{inr(r.wasteLostMinor)}</AppText>
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{t('nf.savingsWasteLost')}</AppText>
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{r.mealsCooked}</AppText>
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{t('nf.savingsMealsCooked')}</AppText>
            </View>
          </View>
          {i === 0 && r.streakWeeks > 1 ? (
            <AppText style={{ ...typeScale.caption, color: theme.primary }}>{t('nf.savingsStreak', { weeks: r.streakWeeks })}</AppText>
          ) : null}
        </View>
      ))}

      {rows.length > 0 ? (
        <Pressable
          onPress={() => void exportPdf()}
          disabled={monthsUnlocked < 24}
          accessibilityRole="button"
          style={{ padding: 16, borderRadius: 16, backgroundColor: monthsUnlocked >= 24 ? theme.primary : theme.surfaceMuted, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}
        >
          <AppText style={{ ...typeScale.bodyStrong, color: monthsUnlocked >= 24 ? theme.onPrimary : theme.textSecondary }}>
            {monthsUnlocked >= 24 ? t('nf.savingsExportPdf') : t('nf.savingsExportPdf') + ' · Pro'}
          </AppText>
        </Pressable>
      ) : null}

      <Pressable onPress={() => void refreshSavings().then(load)} accessibilityRole="button" style={{ padding: 8, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
        <AppText style={{ color: theme.ai }}>{t('common.refresh')}</AppText>
      </Pressable>
    </ScrollView>
  );
}
