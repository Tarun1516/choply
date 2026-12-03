// NF4 — Cooking IQ (new_features.md): per-recipe technique aggregates from the
// user's own session history. AI insights ride the memories surface and are
// badged here when present.
//
// The screen's headline is a ring: one figure (your average rating across every
// dish you have cooked) drawn as a sweep, then each technique listed with its
// own repeat bar. A ring is the right mark here because the value is a
// proportion of a known maximum, which is exactly what a gauge says.
//
// Presentation: the ring is worth `ink` on paper, not the AI grey — it is your
// score, not a suggestion. AI presence keeps its own value step (`ai`) plus the
// `sparkles` glyph, so it still reads apart without a hue.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { listTechniqueStats, listMemories, type TechniqueStat } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import Icon from '@/components/Icon';
import Skeleton from '@/components/Skeleton';
import { LoadError } from '@/components/LoadError';
import { Meta, Screen, StatusPill } from '@/components/ui';
import RingGauge from '@/components/charts/RingGauge';
import AnimatedNumber from '@/lib/motion/AnimatedNumber';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

export default function CookingIqScreen() {
  const theme = useTheme();
  const [stats, setStats] = useState<TechniqueStat[]>([]);
  const [insights, setInsights] = useState<Array<{ id: string; text: string; recipeId?: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [statsRes, memRes] = await Promise.all([
        listTechniqueStats(),
        listMemories('technique_insight').catch(() => ({ data: [] as Array<{ id: string; text: string | null; recipeId: string | null }> })),
      ]);
      setStats(statsRes.data);
      setInsights(
        (memRes.data as Array<{ id: string; text: string | null; recipeId: string | null }>)
          .filter((m) => m.text)
          .map((m) => ({ id: m.id, text: m.text as string, recipeId: m.recipeId ?? undefined })),
      );
      if (insights.length > 0) track(ANALYTICS_EVENTS.techniqueInsightShown, { recipeId: insights[0]!.recipeId ?? '' });
      setError(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      setError(msg || 'Failed to load');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rated = stats.filter((s) => s.avgRating != null);
  const avgRating = useMemo(() => {
    if (rated.length === 0) return null;
    return rated.reduce((sum, s) => sum + (s.avgRating ?? 0), 0) / rated.length;
  }, [rated]);
  const totalCooks = stats.reduce((sum, s) => sum + s.timesCooked, 0);
  const maxCooks = Math.max(1, ...stats.map((s) => s.timesCooked));
  const proGated = error?.includes('402') || error?.toLowerCase().includes('plan');

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      {/* ── Header ──────────────────────────────────────────────────────── */}
      <Reveal>
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <AppText variant="display">{t('nf.cookingIqTitle')}</AppText>
            <Meta>{t('nf.cookingIqSubtitle')}</Meta>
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

      {proGated ? (
        <MotionPressable
          onPress={() => router.push('/settings/billing')}
          accessibilityRole="button"
          accessibilityLabel={`${t('nf.cookingIqTitle')} · Pro`}
          style={[
            styles.proCard,
            { backgroundColor: theme.aiSoft, borderColor: theme.border },
          ]}
        >
          <Icon name="sparkles" size={20} color={theme.ai} />
          <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]}>{t('nf.cookingIqTitle')} · Pro</AppText>
          <Icon name="chevron-right" size={18} color={theme.textSecondary} />
        </MotionPressable>
      ) : error ? (
        <LoadError message={error} onRetry={() => void load()} />
      ) : null}

      {loading ? <GaugeSkeleton /> : null}

      {/* ── The ring ────────────────────────────────────────────────────── */}
      {avgRating != null ? (
        <Reveal index={1}>
          <Card level={2} style={styles.gaugeCard}>
            <RingGauge
              value={avgRating / 5}
              size={168}
              color={theme.ink}
              accessibilityLabel={`Average rating ${avgRating.toFixed(1)} out of 5`}
            >
              <AnimatedNumber
                value={avgRating * 10}
                format={(v) => (v / 10).toFixed(1)}
                style={[typeScale.display, styles.gaugeValue, { color: theme.text }]}
                accessibilityLabel={avgRating.toFixed(1)}
              />
              <View style={styles.stars}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <Icon
                    key={n}
                    name="star"
                    size={14}
                    filled={avgRating >= n - 0.5}
                    color={avgRating >= n - 0.5 ? theme.ink : theme.border}
                  />
                ))}
              </View>
            </RingGauge>
            <AppText style={[typeScale.caption, styles.gaugeCaption, { color: theme.textSecondary }]}>
              {`Across ${rated.length} ${rated.length === 1 ? 'recipe' : 'recipes'} · ${totalCooks} ${
                totalCooks === 1 ? 'cook' : 'cooks'
              }`}
            </AppText>
          </Card>
        </Reveal>
      ) : null}

      {/* ── Insights ────────────────────────────────────────────────────── */}
      {insights.map((ins, i) => (
        <Reveal key={ins.id} index={i + 2}>
          <View style={[styles.insight, { backgroundColor: theme.aiSoft, borderColor: theme.border }]}>
            <StatusPill icon="sparkles" label={t('nf.cookingIqInsightBadge')} tone="ai" />
            <AppText style={[typeScale.body, { color: theme.text }]}>{ins.text}</AppText>
          </View>
        </Reveal>
      ))}

      {!loading && stats.length === 0 && !error ? (
        <EmptyState icon="flame" title={t('nf.cookingIqEmpty')} />
      ) : null}

      {/* ── Technique list ──────────────────────────────────────────────── */}
      {stats.length > 0 ? (
        <View style={styles.section}>
          <AppText style={[typeScale.title, { color: theme.text }]}>Your technique</AppText>
          <View style={styles.list}>
            {stats.map((s, i) => (
              <Reveal key={s.recipeId} index={i + 2} distance={8}>
                <MotionPressable
                  onPress={() => router.push(`/recipe/${s.recipeId}`)}
                  accessibilityRole="button"
                  accessibilityLabel={s.recipeTitle ?? 'Recipe'}
                  style={[
                    styles.techCard,
                    { backgroundColor: theme.surface, borderColor: theme.border },
                  ]}
                >
                  <View style={styles.techTop}>
                    <AppText style={[typeScale.titleMedium, { color: theme.text, flex: 1 }]} numberOfLines={2}>
                      {s.recipeTitle ?? s.recipeId.slice(0, 8)}
                    </AppText>
                    {s.insightsAvailable ? (
                      <StatusPill icon="sparkles" label={t('nf.cookingIqInsightBadge')} tone="ai" />
                    ) : null}
                  </View>

                  <View style={styles.techMeta}>
                    <Meta>{t('nf.cookingIqTimesCooked', { count: s.timesCooked })}</Meta>
                    {s.avgSessionSeconds != null ? (
                      <Meta>{t('nf.cookingIqAvgTime', { minutes: Math.round(s.avgSessionSeconds / 60) })}</Meta>
                    ) : null}
                    {s.avgRating != null ? (
                      <View style={styles.ratingInline}>
                        <Icon name="star" size={14} filled color={theme.ink} />
                        <AppText style={[typeScale.captionStrong, { color: theme.text }]}>
                          {s.avgRating.toFixed(1)}
                        </AppText>
                      </View>
                    ) : null}
                  </View>

                  {/* Repeat bar: how often you come back to this dish, relative to
                      your most-cooked one. A proportion, so it is a bar. */}
                  <View style={[styles.track, { backgroundColor: theme.surfaceMuted }]}>
                    <View
                      style={[
                        styles.trackFill,
                        { width: `${Math.round((s.timesCooked / maxCooks) * 100)}%`, backgroundColor: theme.ink },
                      ]}
                    />
                  </View>
                </MotionPressable>
              </Reveal>
            ))}
          </View>
        </View>
      ) : null}
    </Screen>
  );
}

/** The ring's footprint while the aggregates load. */
function GaugeSkeleton() {
  const theme = useTheme();
  return (
    <View
      style={[styles.gaugeCard, styles.skeletonCard, { backgroundColor: theme.surface, borderColor: theme.border }]}
      accessibilityRole="progressbar"
      accessibilityLabel={t('common.loadingContent')}
      accessibilityState={{ busy: true }}
    >
      <Skeleton width={168} height={168} radius={radius.pill} />
      <Skeleton width="58%" height={14} />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  headerCopy: { flex: 1, gap: spacing[1] },
  done: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  proCard: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[4], borderRadius: radius.card, borderWidth: 1, minHeight: 60,
  },
  gaugeCard: {
    alignItems: 'center', gap: spacing[3], padding: spacing[5],
  },
  skeletonCard: { borderWidth: 1 },
  gaugeValue: { fontSize: 34, lineHeight: 40, fontVariant: ['tabular-nums'] },
  stars: { flexDirection: 'row', gap: 2, marginTop: 2 },
  gaugeCaption: { textAlign: 'center' },
  insight: { padding: spacing[4], borderRadius: radius.card, borderWidth: 1, gap: spacing[2] },
  section: { gap: spacing[3] },
  list: { gap: spacing[3] },
  techCard: { padding: spacing[4], borderRadius: radius.card, borderWidth: 1, gap: spacing[2] },
  techTop: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  techMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], flexWrap: 'wrap' },
  ratingInline: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 2 },
  trackFill: { height: '100%', borderRadius: 3 },
});
