// Usage & spend — the metered half of billing, on its own page.
//
// This was a section of the billing screen, below the plan cards, invoices and
// auto-buy controls. That page answered two unrelated questions at once ("what
// am I paying for" and "how much have I used this month"), so it now splits:
// /settings/billing is plan and pricing only, and this screen owns the meters
// plus the spending controls that limit them.
//
// A counter that is about to run out is the one thing a person opens this page
// for, so it sorts to the top and carries the caution colour rather than a
// neutral one.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, Alert, Linking } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { api } from '@/lib/client';
import { fetchUsage, fetchEntitlements } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import Skeleton from '@/components/Skeleton';
import Toggle from '@/components/Toggle';
import { Meta, Screen, SectionHeader, StatusPill } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

interface Counter { key: string; used: number; limit: number; resetsAt: string | null }
interface UsageView { periodStart: string | null; counters: Counter[] }

export default function UsageScreen() {
  const theme = useTheme();
  const [usage, setUsage] = useState<UsageView | null>(null);
  const [plan, setPlan] = useState<string>('free');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [autoBuy, setAutoBuy] = useState(false);
  const [perTxCap, setPerTxCap] = useState('500');
  const [mandateLinked, setMandateLinked] = useState(false);

  const load = useCallback(async () => {
    try {
      const [u, ent] = await Promise.all([
        fetchUsage(),
        fetchEntitlements().catch(() => null),
      ]);
      setUsage(u as unknown as UsageView);
      if (ent?.plan) setPlan(ent.plan);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    }
    try {
      const res = await api.get<{
        enabled: boolean;
        perTransactionCapInr: number;
        upiMandateId: string | null;
      }>('/me/autobuy');
      setAutoBuy(Boolean(res.enabled));
      setPerTxCap(String(res.perTransactionCapInr ?? 500));
      setMandateLinked(Boolean(res.upiMandateId));
    } catch {
      // Auto-buy may be ahead of this build; the meters still render.
    }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const persistAutoBuy = useCallback(async (enabled: boolean, cap: number) => {
    try {
      await api.patch('/me/autobuy', { enabled, perTransactionCapInr: cap });
    } catch (e) {
      Alert.alert(t('settings.couldNotSaveTitle'), e instanceof Error ? e.message : t('errors.unknown'));
      void load();
    }
  }, [load]);

  const createMandate = useCallback(async () => {
    try {
      await api.post('/me/autobuy/mandate', {});
      setMandateLinked(true);
    } catch (e) {
      Alert.alert(t('settings.linkMandate'), e instanceof Error ? e.message : t('settings.autobuyUpiNote'));
    }
  }, []);

  /** Counters that are at or past 90% float to the top: they are the reason
   *  anyone opens this page. */
  const counters = useMemo(() => {
    const all = usage?.counters ?? [];
    const isWarn = (c: Counter) => c.limit > 0 && c.used / c.limit >= 0.9;
    return [...all].sort((a, b) => Number(isWarn(b)) - Number(isWarn(a)));
  }, [usage]);

  if (loading) {
    return (
      <Screen topInset={false}>
        <ChoplyTopBar />
        <Reveal>
          <AppText variant="display">{t('usage.title')}</AppText>
        </Reveal>
        <View style={styles.skeleton} accessibilityRole="progressbar" accessibilityLabel={t('common.loadingContent')} accessibilityState={{ busy: true }}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={styles.skeletonRow}>
              <Skeleton width="40%" height={14} />
              <Skeleton width="100%" height={8} radius={radius.pill} />
            </View>
          ))}
        </View>
      </Screen>
    );
  }

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />

      <Reveal>
        <View style={styles.header}>
          <AppText variant="display">{t('usage.title')}</AppText>
          <Meta>
            {usage?.periodStart
              ? t('usage.resets', { date: new Date(usage.periodStart).toLocaleDateString() })
              : t('usage.noLimits')}
          </Meta>
        </View>
      </Reveal>

      {error ? (
        <View style={[styles.errorRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="triangle-alert" size={18} color={theme.error} />
          <Meta>{error}</Meta>
        </View>
      ) : null}

      <Reveal index={1}>
        <View style={styles.section}>
          <SectionHeader title={t('settings.yourPlan')} />
          <Card level={1} style={styles.plate}>
            <View style={styles.kvRow}>
              <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]}>
                {plan.charAt(0).toUpperCase() + plan.slice(1)}
              </AppText>
              <StatusPill icon="circle-check" label={t('billing.activeNow')} tone="ok" />
            </View>
            <MotionPressable
              onPress={() => router.push('/settings/billing')}
              accessibilityRole="button"
              accessibilityLabel={t('settings.yourPlan')}
              style={[styles.linkRow, { borderColor: theme.border }]}
            >
              <AppText style={[typeScale.captionStrong, { color: theme.text, flex: 1 }]}>
                {t('settings.yourPlan')}
              </AppText>
              <Icon name="arrow-right" size={16} color={theme.textSecondary} />
            </MotionPressable>
          </Card>
        </View>
      </Reveal>

      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={t('usage.title')} />
          <Card level={1} style={styles.plate}>
            {counters.length === 0 ? (
              <Meta>{t('usage.noLimits')}</Meta>
            ) : (
              counters.map((c) => {
                const unlimited = c.limit <= 0;
                const pct = unlimited ? 0 : Math.min(100, Math.round((c.used / c.limit) * 100));
                const warn = !unlimited && pct >= 90;
                return (
                  <View key={c.key} style={styles.counter}>
                    <View style={styles.counterHead}>
                      <AppText style={[typeScale.body, styles.counterName, { color: theme.text }]}>
                        {c.key.replace(/_/g, ' ')}
                      </AppText>
                      {warn ? <Icon name="triangle-alert" size={14} color={theme.warningText} /> : null}
                      <AppText
                        style={[
                          typeScale.caption,
                          { color: warn ? theme.warningText : theme.textSecondary, fontVariant: ['tabular-nums'] },
                        ]}
                      >
                        {unlimited ? t('usage.unlimited') : t('usage.used', { used: c.used, limit: c.limit })}
                      </AppText>
                    </View>
                    {!unlimited ? (
                      <View style={[styles.track, { backgroundColor: theme.surfaceMuted }]}>
                        <View
                          style={[
                            styles.trackFill,
                            { width: `${pct}%`, backgroundColor: warn ? theme.warning : theme.ink },
                          ]}
                        />
                      </View>
                    ) : null}
                    {c.resetsAt ? <Meta>{t('usage.resets', { date: new Date(c.resetsAt).toLocaleDateString() })}</Meta> : null}
                  </View>
                );
              })
            )}
          </Card>
        </View>
      </Reveal>

      <Reveal index={3}>
        <View style={styles.section}>
          <SectionHeader title={t('settings.autoBuy')} />
          <Card level={1} style={styles.plate}>
            <View style={styles.kvRow}>
              <View style={{ flex: 1, gap: 2 }}>
                <AppText style={[typeScale.body, { color: theme.text }]}>{t('settings.autoBuy')}</AppText>
                <Meta>{t('settings.autoBuyDesc')}</Meta>
              </View>
              <Toggle
                value={autoBuy}
                onValueChange={(v) => {
                  setAutoBuy(v);
                  void persistAutoBuy(v, Number(perTxCap) || 500);
                }}
                accessibilityLabel={t('settings.autoBuy')}
              />
            </View>
            <View style={styles.kvRow}>
              <AppText style={[typeScale.caption, { color: theme.textSecondary, flex: 1 }]}>
                {t('settings.autobuyCapLimit')}
              </AppText>
              <AppText style={[typeScale.caption, { color: theme.text, fontVariant: ['tabular-nums'] }]}>
                ₹{perTxCap}
              </AppText>
            </View>
            {!mandateLinked ? (
              <Button label={t('settings.linkMandate')} variant="quiet" small onPress={() => void createMandate()} />
            ) : (
              <Meta>{t('settings.mandateLinked')}</Meta>
            )}
            <MotionPressable
              onPress={() => { void Linking.openURL('https://razorpay.com'); }}
              accessibilityRole="link"
              accessibilityLabel={t('settings.autobuyUpiNote')}
              style={styles.linkRow}
            >
              <Icon name="info" size={14} color={theme.textSecondary} />
              <Meta>{t('settings.autobuyUpiNote')}</Meta>
            </MotionPressable>
          </Card>
        </View>
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[1] },
  section: { gap: spacing[2] },
  plate: { gap: spacing[3] },
  kvRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  linkRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 44,
    paddingHorizontal: spacing[2], borderRadius: radius.control, borderWidth: 1,
    borderColor: 'transparent',
  },
  counter: { gap: spacing[1] },
  counterHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  counterName: { flex: 1, textTransform: 'capitalize' },
  track: { height: 8, borderRadius: radius.pill, overflow: 'hidden' },
  trackFill: { height: '100%', borderRadius: radius.pill },
  errorRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  skeleton: { gap: spacing[4] },
  skeletonRow: { gap: spacing[2] },
});
