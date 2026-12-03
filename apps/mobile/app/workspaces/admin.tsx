// C10 — M6 admin console. Enterprise tier only. Lists workspaces across
// the org from GET /admin/workspaces (Team/Enterprise gated server-side).

import { useEffect, useState, useCallback } from 'react';
import { View, FlatList, RefreshControl } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import { api } from '@/lib/client';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useSession } from '@/lib/session';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

interface AdminWorkspaceRow {
  id: string;
  name: string;
  type: string;
  memberCount: number;
  seatUtilization: number; // 0..1
}

export default function AdminConsoleScreen() {
  const { user } = useSession();
  const theme = useTheme();
  const [rows, setRows] = useState<AdminWorkspaceRow[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await api.get<{ data: AdminWorkspaceRow[] }>('/admin/workspaces');
      setRows(res.data ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (user?.plan === 'enterprise') void load();
  }, [user?.plan, load]);

  if (user?.plan !== 'enterprise') {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, padding: 16, justifyContent: 'center', alignItems: 'center' }}>
        <AppText style={{ color: theme.text }}>{t('workspaces.adminEnterpriseOnly')}</AppText>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <ChoplyTopBar />
      <FlatList
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        data={rows}
        keyExtractor={(r) => r.id}
        ListHeaderComponent={
          <View>
            <AppText style={{ ...typeScale.title, color: theme.text }}>{t('workspaces.adminTitle')}</AppText>
            <AppText style={{ color: theme.textSecondary, marginBottom: 12 }}>{t('workspaces.adminSubtitle', { email: user.email ?? 'org' })}</AppText>
          </View>
        }
        ListEmptyComponent={
          <AppText style={{ color: theme.textSecondary, textAlign: 'center', marginTop: 32 }}>
            {error ? t('workspaces.adminFailed', { error }) : t('workspaces.adminEmpty')}
          </AppText>
        }
        renderItem={({ item }) => (
          <View style={{ padding: 16, borderRadius: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 4 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <AppText style={{ fontWeight: '600', color: theme.text }}>{item.name}</AppText>
              <AppText style={{ color: theme.textSecondary }}>{item.type}</AppText>
            </View>
            <AppText style={{ color: theme.textSecondary }}>{t('workspaces.adminMemberUtil', { count: item.memberCount, pct: Math.round(item.seatUtilization * 100) })}</AppText>
          </View>
        )}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} />}
      />
    </View>
  );
}
