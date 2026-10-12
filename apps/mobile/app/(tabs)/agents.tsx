// Agent Hub (F4): catalog with runs-remaining from /agents.
import { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, FlatList, RefreshControl } from 'react-native';
import { listAgents, type AgentBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { router } from 'expo-router';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import { useTheme } from '@/lib/theme/ThemeProvider';

export default function AgentsTabScreen() {
  const theme = useTheme();
  const [agents, setAgents] = useState<AgentBrief[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await listAgents();
      setAgents(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 12 }}
      data={agents}
      keyExtractor={(a) => a.type}
      ListHeaderComponent={
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ fontSize: 22, fontWeight: '700' }}>{t('agents.title')}</Text>
          <Pressable
            onPress={() => router.push('/agents/history')}
            accessibilityRole="button"
            accessibilityLabel={t('agents.runHistory')}
            style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
          >
            <Text style={{ color: theme.ai, fontWeight: '600', fontSize: 12 }}>{t('agents.runHistory')}</Text>
          </Pressable>
        </View>
      }
      ListEmptyComponent={
        <EmptyState image={Illustrations.kitchenTeam} title={error ?? t('agents.noAgentsAvailable')} />
      }
      renderItem={({ item }) => (
        <Pressable
          onPress={() => item.available && router.push(`/agents/${item.type}`)}
          style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, opacity: item.available ? 1 : 0.55 }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontWeight: '600' }}>{item.name}</Text>
            <Text style={{ color: theme.textSecondary }} numberOfLines={1}>
              {item.runsRemaining === null ? t('agents.unlimitedThisCycle') : t('agents.runsLeftCount', { count: item.runsRemaining })}
              {item.requiresPlan ? ` ${t('agents.needsPlan', { plan: item.requiresPlan })}` : ''}
            </Text>
          </View>
          <Text style={{ color: item.available ? theme.success : theme.textSecondary, fontWeight: '600' }}>{item.available ? t('agents.run') : t('agents.locked')}</Text>
        </Pressable>
      )}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    />
  );
}