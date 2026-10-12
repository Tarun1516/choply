// Chat history with search; re-add discarded proposals (FR-2.4)
import { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, FlatList, TextInput, Alert } from 'react-native';
import { router } from 'expo-router';
import { api } from '@/lib/client';
import { listChats, listProposals, type ChatBrief, type ProposalBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';

export default function ChatHistoryScreen() {
  const theme = useTheme();
  const [chats, setChats] = useState<ChatBrief[]>([]);
  const [discarded, setDiscarded] = useState<ProposalBrief[]>([]);
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    try { const r = await listChats(); setChats(r.data); } catch {}
    // FR-2.3/2.4: discarded proposals stay recoverable — surface them here.
    try { const r = await listProposals('discarded'); setDiscarded(r.data); } catch {}
  }, []);
  useEffect(()=>{ void load(); }, [load]);

  const filtered = q ? chats.filter(c => c.title.toLowerCase().includes(q.toLowerCase())) : chats;

  const readd = useCallback(async (proposalId: string) => {
    try {
      await api.post(`/ai/proposals/${proposalId}/accept`, {});
      Alert.alert(t('ai.addedToLibrary'));
      setDiscarded(d => d.filter(p => p.id !== proposalId));
    } catch (e) { Alert.alert(t('ai.couldNotAdd'), e instanceof Error? e.message: t('errors.unknown')); }
    void load();
  }, [load]);

  return (
    <View style={{ flex:1, backgroundColor:theme.bg, padding:16, gap:12 }}>
      <Text style={{ fontSize:22, fontWeight:'700' }}>{t('ai.history')}</Text>
      <TextInput value={q} onChangeText={setQ} placeholder={t('ai.searchChats')} style={{ borderWidth:1, borderColor:theme.border, borderRadius:12, padding:12, backgroundColor: theme.surface }} />
      <FlatList data={filtered} keyExtractor={c=>c.id} contentContainerStyle={{ gap:8 }} renderItem={({item})=>(
        <Pressable onPress={()=>router.push(`/ai/chat/${item.id}`)} style={{ padding:12, borderRadius:12, backgroundColor: theme.surface, borderWidth:1, borderColor:theme.border }}>
          <Text style={{ fontWeight:'600' }}>{item.title}</Text>
          <Text style={{ color:theme.textSecondary }}>{t('ai.messageCountDate', { n: item.messageCount, date: new Date(item.lastMessageAt).toLocaleDateString() })}</Text>
        </Pressable>
      )} ListEmptyComponent={<Text style={{ color:theme.textSecondary, textAlign:'center', marginTop:30 }}>{t('ai.noChatsYet')}</Text>} />
      {discarded.length > 0 ? (
        <View style={{ gap:8 }}>
          <Text style={{ fontSize:16, fontWeight:'700' }}>{t('ai.discardedProposals')}</Text>
          {discarded.slice(0,5).map(p => (
            <View key={p.id} style={{ padding:12, borderRadius:12, backgroundColor: theme.surface, borderWidth:1, borderColor:theme.border, flexDirection:'row', alignItems:'center', gap:8 }}>
              <View style={{ flex:1 }}>
                <Text style={{ fontWeight:'600' }}>{p.title}</Text>
                {p.chatTitle ? <Text style={{ color:theme.textSecondary, fontSize:12 }}>{p.chatTitle}</Text> : null}
              </View>
              <Pressable onPress={() => void readd(p.id)} accessibilityRole="button" style={{ padding:8, paddingHorizontal:14, borderRadius:999, backgroundColor:theme.ai }}>
                <Text style={{ color: theme.onAi, fontWeight:'600' }}>{t('ai.proposal.add')}</Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <Text style={{ color:theme.textSecondary, fontSize:12 }}>{t('ai.retentionNote')}</Text>
    </View>
  );
}
