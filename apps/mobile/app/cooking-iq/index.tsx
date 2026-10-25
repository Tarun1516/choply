// NF4 — Cooking IQ (new_features.md): per-recipe technique aggregates from the
// user's own session history. AI insights ride the memories surface and are
// badged here when present.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, ScrollView } from 'react-native';
import { router } from 'expo-router';
import { listTechniqueStats, listMemories, type TechniqueStat } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@choply/config';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';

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

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <AppText style={{ ...typeScale.displayL, color: theme.text }}>{t('nf.cookingIqTitle')}</AppText>
          <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('nf.cookingIqSubtitle')}</AppText>
        </View>
        <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ padding: 8, minHeight: 44, minWidth: 44 }}>
          <AppText style={{ color: theme.ai }}>{t('common.done')}</AppText>
        </Pressable>
      </View>

      {loading ? <AppText style={{ color: theme.textSecondary }}>{t('common.loading')}</AppText> : null}
      {error?.includes('402') || error?.toLowerCase().includes('plan') ? (
        <Pressable onPress={() => router.push('/settings/billing')} accessibilityRole="button" style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
          <AppText style={{ ...typeScale.body, color: theme.text }}>{t('nf.cookingIqTitle')} · Pro</AppText>
        </Pressable>
      ) : error ? (
        <AppText style={{ color: theme.error }}>{error}</AppText>
      ) : null}

      {insights.map((ins) => (
        <View key={ins.id} style={{ padding: 16, borderRadius: 16, backgroundColor: theme.aiSoft, borderWidth: 1, borderColor: theme.ai, gap: 4 }}>
          <AppText style={{ ...typeScale.caption, color: theme.ai }}>{t('nf.cookingIqInsightBadge')}</AppText>
          <AppText style={{ ...typeScale.body, color: theme.text }}>{ins.text}</AppText>
        </View>
      ))}

      {!loading && stats.length === 0 && !error ? (
        <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('nf.cookingIqEmpty')}</AppText>
      ) : null}

      {stats.map((s) => (
        <View key={s.recipeId} style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{s.recipeTitle ?? s.recipeId.slice(0, 8)}</AppText>
            {s.insightsAvailable ? (
              <View style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, backgroundColor: theme.aiSoft }}>
                <AppText style={{ ...typeScale.caption, color: theme.ai }}>{t('nf.cookingIqInsightBadge')}</AppText>
              </View>
            ) : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
            <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>
              {t('nf.cookingIqTimesCooked', { count: s.timesCooked })}
            </AppText>
            {s.avgSessionSeconds != null ? (
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>
                {' · '}{t('nf.cookingIqAvgTime', { minutes: Math.round(s.avgSessionSeconds / 60) })}
              </AppText>
            ) : null}
            {s.avgRating != null ? (
              <>
                <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>·</AppText>
                <Icon name="star" size={12} color={theme.secondaryText} />
                <AppText style={{ ...typeScale.caption, color: theme.secondaryText }}>{s.avgRating.toFixed(1)}</AppText>
              </>
            ) : null}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}
