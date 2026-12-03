// Audit log viewer (Team+ 30d, Enterprise 1-7yr FR-7.7)
import { useCallback, useEffect, useState } from 'react';
import { View, FlatList } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import { useLocalSearchParams } from 'expo-router';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

interface Row { id: string; actorId: string; action: string; targetType: string | null; targetId: string | null; createdAt: string }

export default function AuditScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [rows, setRows] = useState<Row[]>([]);
  const load = useCallback(async () => {
    if (!id) return;
    try { const r = await api.get<{ data: Row[] }>(`/workspaces/${id}/audit-log`); setRows(r.data); } catch {}
  }, [id]);
  useEffect(()=>{ void load(); }, [load]);
  return (
    <View style={{ flex: 1 }}>
      <ChoplyTopBar />
      <View style={{ flex:1, backgroundColor:theme.bg, padding:16, gap:12 }}>
        <AppText style={{ ...typeScale.title,}}>{t('workspaces.auditLog')}</AppText>
        <AppText style={{ color:theme.textSecondary }}>{t('workspaces.auditSubtitle')}</AppText>
        <FlatList data={rows} keyExtractor={r=>r.id} contentContainerStyle={{ gap:8 }} renderItem={({item})=>(
          <View style={{ padding:12, borderRadius:12, backgroundColor: theme.surface, borderWidth:1, borderColor:theme.border }}>
            <AppText style={{ fontWeight:'600' }}>{item.action}</AppText>
            <AppText style={{ color:theme.textSecondary, ...typeScale.caption }}>{item.targetType ?? ''} {item.targetId?.slice(0,8) ?? ''} · {new Date(item.createdAt).toLocaleString()}</AppText>
            <AppText style={{ color:theme.textSecondary, ...typeScale.caption }}>{t('workspaces.byActor', { actor: item.actorId.slice(0,8) })}</AppText>
          </View>
        )} ListEmptyComponent={<AppText style={{ color:theme.textSecondary, textAlign:'center', marginTop:20 }}>{t('workspaces.noAudit')}</AppText>} />
      </View>
    </View>
  );
}
