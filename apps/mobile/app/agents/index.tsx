// Agent Hub landing — 7 agents as cards with icon, name, description, and an
// "Open" CTA. Run history link at top. Reachable from the (tabs) agent tab
// and via the universal "Agents" entry point.
//
// Presentation: seven peers on one page must read as one set, so every agent is
// the same plate with the same anatomy — glyph, name, one-line description,
// availability as icon + word. Availability never rides on a tint: `circle-check`
// opens, `lock` does not, and the reason is spelled out underneath.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, RefreshControl } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { listAgents, type AgentBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import Icon, { type IconName } from '@/components/Icon';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import Skeleton from '@/components/Skeleton';
import { LoadError } from '@/components/LoadError';
import { Meta, Screen, SectionHeader, StatusPill } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

const ICONS: Record<string, IconName> = {
  shopping: 'shopping-cart',
  nutrition: 'salad',
  budget: 'wallet',
  learning: 'book-open',
  recipe_improvement: 'sparkles',
  event_planning: 'party-popper',
  kitchen_management: 'refrigerator',
};

export default function AgentsHubScreen() {
  const theme = useTheme();
  const [agents, setAgents] = useState<AgentBrief[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await listAgents();
      setAgents(res.data);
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

  return (
    <Screen
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
     topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <AppText variant="display">{t('agents.title')}</AppText>
            <Meta>{t('agents.subtitle')}</Meta>
          </View>
          <Button
            label={t('agents.runHistory')}
            variant="quiet"
            small
            onPress={() => router.push('/agents/history')}
          />
        </View>
      </Reveal>

      {/* NF11–NF16 — the kitchen agents share one workspace because they hand
          work to each other: the plan builds the week, the week builds the
          shopping list, the list opens the cart. */}
      <Reveal index={1}>
        <Card>
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <AppText variant="titleMedium">{t('kitchen.title')}</AppText>
              <Meta>{t('kitchen.subtitle')}</Meta>
            </View>
            <Button label={t('agents.open')} small inline onPress={() => router.push('/agents/kitchen')} />
          </View>
        </Card>
      </Reveal>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}

      {loading ? (
        <View
          style={styles.skeleton}
          accessibilityRole="progressbar"
          accessibilityLabel={t('common.loadingContent')}
          accessibilityState={{ busy: true }}
        >
          <Skeleton width="40%" height={20} />
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={92} radius={radius.card} />
          ))}
        </View>
      ) : null}

      {!loading && agents.length === 0 && !error ? (
        <EmptyState icon="bot" title={t('agents.title')} body={t('agents.subtitle')} />
      ) : null}

      {agents.length > 0 ? (
        <Reveal index={1}>
          <View style={styles.section}>
            <SectionHeader title={t('agents.title')} />
            <View style={styles.list}>
              {agents.map((a, i) => (
                <Reveal key={a.type} index={i} distance={8}>
                  <Card padded={false}>
                    <MotionPressable
                      onPress={() => a.available && router.push(`/agents/${a.type}/index`)}
                      disabled={!a.available}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${a.name}`}
                      accessibilityState={{ disabled: !a.available }}
                      style={styles.row}
                    >
                      <View style={[styles.mark, { backgroundColor: a.available ? theme.inkSoft : theme.surfaceMuted }]}>
                        <Icon name={ICONS[a.type] ?? 'bot'} size={20} color={a.available ? theme.ink : theme.textSecondary} />
                      </View>
                      <View style={styles.rowCopy}>
                        <AppText style={[typeScale.titleMedium, { color: theme.text }]} numberOfLines={2}>
                          {a.name}
                        </AppText>
                        <AppText style={[typeScale.caption, { color: theme.textSecondary }]} numberOfLines={2}>
                          {a.description}
                        </AppText>
                        {a.runsRemaining !== null ? (
                          <Meta tabular>{a.runsRemaining} {t('agents.runsLeft')}</Meta>
                        ) : null}
                        {a.requiresPlan ? <Meta>{t('agents.needsPlan', { plan: a.requiresPlan })}</Meta> : null}
                      </View>
                      <View style={styles.rowEnd}>
                        <StatusPill
                          icon={a.available ? 'circle-check' : 'lock'}
                          label={a.available ? t('agents.open') : t('agents.locked')}
                          tone={a.available ? 'ok' : 'neutral'}
                        />
                        {a.available ? <Icon name="chevron-right" size={18} color={theme.textSecondary} /> : null}
                      </View>
                    </MotionPressable>
                  </Card>
                </Reveal>
              ))}
            </View>
          </View>
        </Reveal>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  headerCopy: { flex: 1, gap: spacing[1] },
  section: { gap: spacing[3] },
  list: { gap: spacing[3] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], padding: spacing[4], minHeight: 84 },
  rowCopy: { flex: 1, gap: spacing[1] },
  rowEnd: { alignItems: 'flex-end', gap: spacing[1] },
  mark: { width: 44, height: 44, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  skeleton: { gap: spacing[3] },
});
