// NF3 — savings receipt (new_features.md): what cooking at home saved you.
// The card is free by design; the PDF export is Pro-gated server-side.
//
// Presentation: this is the app's statistics screen, so it is also the place
// where "Paper & Ink" has to prove itself without colour. The headline is one
// counting figure drawn in `ink` on paper, the trend beneath it is the same ink
// at 2px over a fading fill, and every meaning that used to be carried by a
// green or a red now carries an `arrow-up` glyph plus its amount. The ledger
// below is ruled rather than carded — a receipt is a ruled page, not a stack of
// tiles — so only the hero and the three figures sit on elevation.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { listSavings, refreshSavings, type SavingsSnapshot } from '@/lib/endpoints';
import { api } from '@/lib/client';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation } from '@/lib/theme/surfaces';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import Icon from '@/components/Icon';
import Skeleton from '@/components/Skeleton';
import { LoadError } from '@/components/LoadError';
import { Meta, Screen, StatusPill } from '@/components/ui';
import AreaChart, { type AreaChartPoint } from '@/components/charts/AreaChart';
import AnimatedNumber from '@/lib/motion/AnimatedNumber';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

function inr(minor: number): string {
  return `₹${(minor / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

function monthLabel(periodStart: string): string {
  const d = new Date(periodStart);
  return Number.isNaN(d.getTime())
    ? periodStart.slice(0, 7)
    : d.toLocaleDateString(undefined, { month: 'short' });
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
  const previous = rows[1];

  // The API returns newest-first; a chart of time reads left-to-right.
  const trend: AreaChartPoint[] = useMemo(
    () => [...rows].reverse().map((r) => ({ label: monthLabel(r.periodStart), value: r.vsOrderingSavedMinor / 100 })),
    [rows],
  );

  const delta = latest && previous ? latest.vsOrderingSavedMinor - previous.vsOrderingSavedMinor : null;
  const up = delta !== null && delta >= 0;

  const exportPdf = async () => {
    try {
      // Raw fetch bypassed ApiClient, so this route always answered 401 to
      // the authenticated PDF export. requestRaw keeps the bearer token.
      const res = await api.requestRaw('/savings/pdf', { headers: { Accept: 'application/pdf' } });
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
    <Screen topInset={false}>
      <ChoplyTopBar />
      {/* ── Header ──────────────────────────────────────────────────────── */}
      <Reveal>
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <AppText variant="display">{t('nf.savingsTitle')}</AppText>
            <Meta>{t('nf.savingsSubtitle')}</Meta>
          </View>
          <MotionPressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={t('common.done')}
            style={styles.done}
          >
            <AppText style={[typeScale.captionStrong, { color: theme.ink }]}>{t('common.done')}</AppText>
          </MotionPressable>
        </View>
      </Reveal>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {loading ? <HeroSkeleton /> : null}

      {!loading && !latest && !error ? (
        <EmptyState image={Illustrations.budgetAgent} title={t('nf.savingsEmpty')} />
      ) : null}

      {/* ── The headline: one big counting figure over its own trend ────── */}
      {latest ? (
        <Reveal index={1}>
          <Card level={2} style={styles.metricCard}>
            <View style={styles.metricTop}>
              <View style={styles.metricValueRow}>
                <AnimatedNumber
                  value={latest.vsOrderingSavedMinor}
                  format={(v) => inr(v)}
                  style={[typeScale.display, styles.metricValue, { color: theme.ink }]}
                  accessibilityLabel={`${inr(latest.vsOrderingSavedMinor)} ${t('nf.savingsVsOrdering')}`}
                />
                {delta !== null ? (
                  <StatusPill
                    icon={up ? 'arrow-up' : 'arrow-up-down'}
                    label={inr(Math.abs(delta))}
                    tone={up ? 'ok' : 'neutral'}
                  />
                ) : null}
              </View>
              <Meta tabular>
                {t('nf.savingsVsOrdering')} · {latest.periodStart.slice(0, 7)}
              </Meta>
            </View>

            {trend.length > 1 ? (
              <View style={styles.chartWrap}>
                <AreaChart
                  data={trend}
                  height={148}
                  color={theme.ink}
                  formatValue={(v) => `₹${Math.round(v).toLocaleString('en-IN')}`}
                  accessibilityLabel={`Monthly savings, ${trend.length} months`}
                />
              </View>
            ) : null}
          </Card>
        </Reveal>
      ) : null}

      {/* ── This month in three figures ─────────────────────────────────── */}
      {latest ? (
        <Reveal index={2}>
          <View style={styles.statRow}>
            <StatTile label={t('nf.savingsFoodSaved')} value={inr(latest.foodSavedMinor)} theme={theme} />
            <StatTile label={t('nf.savingsWasteLost')} value={inr(latest.wasteLostMinor)} theme={theme} />
            <StatTile label={t('nf.savingsMealsCooked')} value={String(latest.mealsCooked)} theme={theme} tabular />
          </View>
        </Reveal>
      ) : null}

      {latest && latest.streakWeeks > 1 ? (
        <Reveal index={3}>
          <View style={[styles.streak, { backgroundColor: theme.surfaceMuted }]}>
            <Icon name="flame" size={18} color={theme.ink} />
            <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]}>
              {t('nf.savingsStreak', { weeks: latest.streakWeeks })}
            </AppText>
          </View>
        </Reveal>
      ) : null}

      {/* ── The ledger: every unlocked month, oldest last ───────────────── */}
      {rows.length > 1 ? (
        <Reveal index={4} style={styles.section}>
          <AppText style={[typeScale.title, { color: theme.text }]}>Monthly ledger</AppText>
          <Card padded={false}>
            {rows.slice(1).map((r, i) => (
              <View
                key={r.periodStart}
                style={[styles.ledgerRow, i > 0 && { borderTopWidth: 1, borderTopColor: theme.border }]}
              >
                <View style={styles.ledgerCopy}>
                  <AppText style={[typeScale.body, { color: theme.text }]}>{r.periodStart.slice(0, 7)}</AppText>
                  <Meta tabular>
                    {r.mealsCooked} · {inr(r.foodSavedMinor)}
                  </Meta>
                </View>
                <AppText style={[typeScale.titleMedium, styles.tabular, { color: theme.ink }]}>
                  {inr(r.vsOrderingSavedMinor)}
                </AppText>
              </View>
            ))}
          </Card>
        </Reveal>
      ) : null}

      {rows.length > 0 ? (
        <Button
          label={monthsUnlocked >= 24 ? t('nf.savingsExportPdf') : `${t('nf.savingsExportPdf')} · Pro`}
          variant={monthsUnlocked >= 24 ? 'action' : 'quiet'}
          onPress={() => void exportPdf()}
          disabled={monthsUnlocked < 24}
          style={styles.fullButton}
        />
      ) : null}

      <MotionPressable
        onPress={() => void refreshSavings().then(load)}
        accessibilityRole="button"
        accessibilityLabel={t('common.refresh')}
        style={styles.refresh}
      >
        <Icon name="arrow-up-down" size={14} color={theme.ink} />
        <AppText style={[typeScale.captionStrong, { color: theme.ink }]}>{t('common.refresh')}</AppText>
      </MotionPressable>
    </Screen>
  );
}

/** The hero's resting shape, so the screen never jumps when the figure lands. */
function HeroSkeleton() {
  const theme = useTheme();
  return (
    <View
      style={[styles.metricCard, styles.skeletonCard, { backgroundColor: theme.surface, borderColor: theme.border }]}
      accessibilityRole="progressbar"
      accessibilityLabel={t('common.loadingContent')}
      accessibilityState={{ busy: true }}
    >
      <Skeleton width="52%" height={38} radius={radius.control} />
      <Skeleton width="38%" height={14} />
      <Skeleton height={148} radius={radius.control} />
    </View>
  );
}

function StatTile({
  label,
  value,
  theme,
  tabular,
}: {
  label: string;
  value: string;
  theme: ReturnType<typeof useTheme>;
  tabular?: boolean;
}) {
  return (
    <View
      style={[
        styles.statTile,
        { backgroundColor: theme.surface, borderColor: theme.border },
        elevation(1, theme, theme.mode),
      ]}
    >
      <AppText style={[typeScale.titleMedium, tabular && styles.tabular, { color: theme.text }]} numberOfLines={1}>
        {value}
      </AppText>
      <AppText style={[typeScale.caption, { color: theme.textSecondary }]} numberOfLines={2}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  headerCopy: { flex: 1, gap: spacing[1] },
  done: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  metricCard: { gap: spacing[3] },
  metricTop: { gap: spacing[1] },
  metricValueRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3], flexWrap: 'wrap',
  },
  metricValue: { fontSize: 38, lineHeight: 44, fontVariant: ['tabular-nums'] },
  chartWrap: { marginHorizontal: -spacing[2], marginBottom: -spacing[2] },
  skeletonCard: { borderWidth: 1, padding: spacing[5] },
  statRow: { flexDirection: 'row', gap: spacing[2] },
  statTile: {
    flex: 1, padding: spacing[3], borderRadius: radius.card, borderWidth: 1,
    gap: 2, minHeight: 76, justifyContent: 'center',
  },
  streak: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.card, minHeight: 56,
  },
  section: { gap: spacing[3] },
  ledgerRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[4], paddingVertical: spacing[3], minHeight: 56,
  },
  ledgerCopy: { flex: 1, gap: 2 },
  tabular: { fontVariant: ['tabular-nums'] },
  fullButton: { width: '100%' },
  refresh: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: spacing[2], minHeight: 44,
  },
});
