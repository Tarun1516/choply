// Agent Hub landing — 7 agents as cards with icon, name, description, and an
// "Open" CTA. Run history link at top. Reachable from the (tabs) agent tab
// and via the universal "Agents" entry point.
import { useCallback, useEffect, useState } from 'react';
import { View, ScrollView, Pressable, RefreshControl } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { router } from 'expo-router';
import { listAgents, type AgentBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Icon, { type IconName } from '@/components/Icon';
import AppText from '@/components/AppText';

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
      contentContainerStyle={{ padding: 16, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <AppText style={{ ...typeScale.title, color: theme.text }}>{t('agents.title')}</AppText>
        <Pressable
          onPress={() => router.push('/agents/history')}
          accessibilityRole="button"
          accessibilityLabel={t('agents.runHistory')}
          style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
        >
          <AppText style={{ color: theme.ai, ...typeScale.captionStrong }}>{t('agents.runHistory')}</AppText>
        </Pressable>
      </View>

      {error ? <AppText style={{ color: theme.error }}>{error}</AppText> : null}

      {agents.map((a) => (
        <Pressable
          key={a.type}
          onPress={() => a.available && router.push(`/agents/${a.type}/index`)}
          disabled={!a.available}
          accessibilityRole="button"
          accessibilityLabel={`Open ${a.name}`}
          style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, opacity: a.available ? 1 : 0.55 }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Icon name={ICONS[a.type] ?? 'bot'} size={24} color={theme.primaryText} />
            <View style={{ flex: 1 }}>
              <AppText style={{ ...typeScale.titleMedium, color: theme.text }}>{a.name}</AppText>
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{a.description}</AppText>
            </View>
            <AppText style={{ color: a.available ? theme.success : theme.textSecondary, fontWeight: '700' }}>{a.available ? t('agents.open') : t('agents.locked')}</AppText>
          </View>
          {a.runsRemaining !== null ? <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{a.runsRemaining} {t('agents.runsLeft')}</AppText> : null}
          {a.requiresPlan ? <AppText style={{ color: theme.warningText, ...typeScale.caption }}>{t('agents.needsPlan', { plan: a.requiresPlan })}</AppText> : null}
        </Pressable>
      ))}
    </ScrollView>
  );
}
