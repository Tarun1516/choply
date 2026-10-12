// C10 — M6 admin console. Enterprise tier only. Lists workspaces across
// the org from GET /admin/workspaces (Team/Enterprise gated server-side).

import { useEffect, useState, useCallback } from 'react';
import { View, Text, FlatList, RefreshControl } from 'react-native';
import { api } from '@/lib/client';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useSession } from '@/lib/session';
import { t } from '@/lib/i18n';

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
      <View style={{ flex: 1, backgroundColor: theme.bg, padding: 20, justifyContent: 'center', alignItems: 'center' }}>
        <Text style={{ color: theme.text }}>{t('workspaces.adminEnterpriseOnly')}</Text>
      </View>
    );
  }

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 12 }}
      data={rows}
      keyExtractor={(r) => r.id}
      ListHeaderComponent={
        <View>
          <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('workspaces.adminTitle')}</Text>
          <Text style={{ color: theme.textSecondary, marginBottom: 12 }}>{t('workspaces.adminSubtitle', { email: user.email ?? 'org' })}</Text>
        </View>
      }
      ListEmptyComponent={
        <Text style={{ color: theme.textSecondary, textAlign: 'center', marginTop: 30 }}>
          {error ? t('workspaces.adminFailed', { error }) : t('workspaces.adminEmpty')}
        </Text>
      }
      renderItem={({ item }) => (
        <View style={{ padding: 14, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '700', color: theme.text }}>{item.name}</Text>
            <Text style={{ color: theme.textSecondary }}>{item.type}</Text>
          </View>
          <Text style={{ color: theme.textSecondary }}>{t('workspaces.adminMemberUtil', { count: item.memberCount, pct: Math.round(item.seatUtilization * 100) })}</Text>
        </View>
      )}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} />}
    />
  );
}
