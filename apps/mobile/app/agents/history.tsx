// Run History (FR-4.9): filter by agent + status
import { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, FlatList } from 'react-native';
import { router } from 'expo-router';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';

interface Row { id: string; type: string; status: string; createdAt: string; finishedAt: string | null }

export default function AgentHistoryScreen() {
  const theme = useTheme();
  const [rows, setRows] = useState<Row[]>([]);
  const [filter, setFilter] = useState<string | null>(null);
  const load = useCallback(async () => {
    const q = filter ? `?type=${filter}` : '';
    try { const r = await api.get<{ data: Row[] }>(`/agents/runs${q}`); setRows(r.data); } catch {}
  }, [filter]);
  useEffect(()=>{ void load(); }, [load]);
  return (
    <View style={{ flex:1, backgroundColor:theme.bg, padding:16, gap:12 }}>
      <Text style={{ fontSize:20, fontWeight:'700' }}>{t('agents.runHistoryTitle')}</Text>
      <View style={{ flexDirection:'row', gap:8, flexWrap:'wrap' }}>
        {([null,'shopping','nutrition','budget','learning'] as const).map(f=>(
          <Pressable key={String(f)} onPress={()=>setFilter(f as string | null)} style={{ paddingHorizontal:12, paddingVertical:8, borderRadius:999, backgroundColor: filter===f?theme.ai:'#FFFFFF', borderWidth:1, borderColor: filter===f?theme.ai:theme.border }}>
            <Text style={{ color: filter===f?'#fff':theme.textSecondary, fontWeight:'600' }}>{f ?? t('agents.filterAll')}</Text>
          </Pressable>
        ))}
      </View>
      <FlatList data={rows} keyExtractor={r=>r.id} contentContainerStyle={{ gap:8 }} renderItem={({item})=>(
        <Pressable onPress={()=>router.push(`/agents/run/${item.id}`)} style={{ padding:12, borderRadius:12, backgroundColor: theme.surface, borderWidth:1, borderColor:theme.border }}>
          <Text style={{ fontWeight:'600' }}>{item.type} · {item.status}</Text>
          <Text style={{ color:theme.textSecondary, fontSize:12 }}>{new Date(item.createdAt).toLocaleString()}</Text>
        </Pressable>
      )} ListEmptyComponent={<Text style={{ color:theme.textSecondary, textAlign:'center', marginTop:20 }}>{t('agents.noRunsYet')}</Text>} />
    </View>
  );
}
