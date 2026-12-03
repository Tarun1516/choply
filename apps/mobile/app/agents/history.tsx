// Run History (FR-4.9): filter by agent + status
//
// Presentation: a log. Every row is the same three facts in the same order —
// which agent, how it ended, and when — so a long history can be scanned
// vertically. The status is icon + word; read-from-top-and-check-the-colour is
// not available in a monochrome world, and it was never the better habit.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, FlatList, RefreshControl } from 'react-native';

import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import { router } from 'expo-router';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import Icon from '@/components/Icon';
import Skeleton from '@/components/Skeleton';
import Tag from '@/components/Tag';
import { Meta, StatusPill } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

interface Row { id: string; type: string; status: string; createdAt: string; finishedAt: string | null }

export default function AgentHistoryScreen() {
  const theme = useTheme();
  const [rows, setRows] = useState<Row[]>([]);
  const [filter, setFilter] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    const q = filter ? `?type=${filter}` : '';
    try { const r = await api.get<{ data: Row[] }>(`/agents/runs${q}`); setRows(r.data); } catch {} finally { setLoading(false); }
  }, [filter]);
  useEffect(()=>{ void load(); }, [load]);

  const statusMark = (status: string) => {
    switch (status) {
      case 'succeeded': return { icon: 'circle-check', tone: 'ok' } as const;
      case 'failed': return { icon: 'octagon-alert', tone: 'bad' } as const;
      case 'cancelled': return { icon: 'x', tone: 'neutral' } as const;
      case 'running': return { icon: 'loader-2', tone: 'ai' } as const;
      default: return { icon: 'hourglass', tone: 'neutral' } as const;
    }
  };

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={[styles.page, { paddingTop: spacing[4] }]}
      data={rows}
      keyExtractor={(r) => r.id}
      ListHeaderComponent={
        <View style={styles.header}>
      <ChoplyTopBar />
          <Reveal>
            <View style={styles.heading}>
              <AppText variant="display">{t('agents.runHistoryTitle')}</AppText>
              <Meta tabular>{rows.length}</Meta>
            </View>
          </Reveal>
          <Reveal index={1}>
            <View style={styles.filters}>
              {([null, 'shopping', 'nutrition', 'budget', 'learning'] as const).map((f) => (
                <Tag
                  key={String(f)}
                  label={f ?? t('agents.filterAll')}
                  selected={filter === f}
                  onPress={() => setFilter(f as string | null)}
                />
              ))}
            </View>
          </Reveal>
          {loading ? (
            <View
              style={styles.skeleton}
              accessibilityRole="progressbar"
              accessibilityLabel={t('common.loadingContent')}
              accessibilityState={{ busy: true }}
            >
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} height={68} radius={radius.card} />
              ))}
            </View>
          ) : null}
        </View>
      }
      ListEmptyComponent={loading ? null : <EmptyState icon="bot" title={t('agents.noRunsYet')} />}
      renderItem={({ item }) => {
        const mark = statusMark(item.status);
        return (
          <Card padded={false}>
            <MotionPressable
              onPress={() => router.push(`/agents/run/${item.id}`)}
              accessibilityRole="button"
              accessibilityLabel={`${item.type} · ${item.status}`}
              style={styles.row}
            >
              <View style={styles.rowCopy}>
                <AppText style={[typeScale.body, { color: theme.text, fontWeight: '600' }]}>{item.type}</AppText>
                <Meta>{new Date(item.createdAt).toLocaleString()}</Meta>
              </View>
              <StatusPill icon={mark.icon} label={item.status} tone={mark.tone} />
              <Icon name="chevron-right" size={18} color={theme.textSecondary} />
            </MotionPressable>
          </Card>
        );
      }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    />
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing[4], paddingBottom: spacing[8], gap: spacing[3] },
  header: { gap: spacing[6] },
  heading: { gap: spacing[1] },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], padding: spacing[4], minHeight: 68 },
  rowCopy: { flex: 1, gap: 2 },
  skeleton: { gap: spacing[3] },
});
