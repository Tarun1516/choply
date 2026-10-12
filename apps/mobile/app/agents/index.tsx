// Agent Hub landing — 7 agents as cards with icon, name, description, and an
// "Open" CTA. Run history link at top. Reachable from the (tabs) agent tab
// and via the universal "Agents" entry point.
import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, RefreshControl } from 'react-native';
import { router } from 'expo-router';
import { listAgents, type AgentBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';

const ICONS: Record<string, string> = {
  shopping: '🛒',
  nutrition: '🥗',
  budget: '💰',
  learning: '📚',
  recipe_improvement: '✨',
  event_planning: '🎉',
  kitchen_management: '🧊',
};

export default function AgentsHubScreen() {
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
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('agents.title')}</Text>
        <Pressable
          onPress={() => router.push('/agents/history')}
          accessibilityRole="button"
          accessibilityLabel={t('agents.runHistory')}
          style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
        >
          <Text style={{ color: theme.ai, fontWeight: '600', fontSize: 12 }}>{t('agents.runHistory')}</Text>
        </Pressable>
      </View>

      {error ? <Text style={{ color: theme.error }}>{error}</Text> : null}

      {agents.map((a) => (
        <Pressable
          key={a.type}
          onPress={() => a.available && router.push(`/agents/${a.type}/index`)}
          disabled={!a.available}
          accessibilityRole="button"
          accessibilityLabel={`Open ${a.name}`}
          style={{ padding: 16, borderRadius: 16, gap: 6, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, opacity: a.available ? 1 : 0.55 }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text style={{ fontSize: 28 }}>{ICONS[a.type] ?? '🤖'}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 17, fontWeight: '700', color: theme.text }}>{a.name}</Text>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{a.description}</Text>
            </View>
            <Text style={{ color: a.available ? theme.success : theme.textSecondary, fontWeight: '700' }}>{a.available ? t('agents.open') : t('agents.locked')}</Text>
          </View>
          {a.runsRemaining !== null ? <Text style={{ color: theme.textSecondary, fontSize: 11 }}>{a.runsRemaining} {t('agents.runsLeft')}</Text> : null}
          {a.requiresPlan ? <Text style={{ color: theme.warning, fontSize: 11 }}>{t('agents.needsPlan', { plan: a.requiresPlan })}</Text> : null}
        </Pressable>
      ))}
    </ScrollView>
  );
}
