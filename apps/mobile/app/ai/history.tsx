// Chat history with search; re-add discarded proposals (FR-2.4)
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, FlatList, TextInput, Alert } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { router } from 'expo-router';
import { api } from '@/lib/client';
import { listChats, listProposals, type ChatBrief, type ProposalBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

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
      <AppText style={{ ...typeScale.title,}}>{t('ai.history')}</AppText>
      <TextInput value={q} onChangeText={setQ} placeholder={t('ai.searchChats')} style={{ borderWidth:1, borderColor:theme.border, borderRadius:12, padding:12, backgroundColor: theme.surface }} />
      <FlatList data={filtered} keyExtractor={c=>c.id} contentContainerStyle={{ gap:8 }} renderItem={({item})=>(
        <Pressable onPress={()=>router.push(`/ai/chat/${item.id}`)} style={{ padding:12, borderRadius:12, backgroundColor: theme.surface, borderWidth:1, borderColor:theme.border }}>
          <AppText style={{ fontWeight:'600' }}>{item.title}</AppText>
          <AppText style={{ color:theme.textSecondary }}>{t('ai.messageCountDate', { n: item.messageCount, date: new Date(item.lastMessageAt).toLocaleDateString() })}</AppText>
        </Pressable>
      )} ListEmptyComponent={<AppText style={{ color:theme.textSecondary, textAlign:'center', marginTop:32 }}>{t('ai.noChatsYet')}</AppText>} />
      {discarded.length > 0 ? (
        <View style={{ gap:8 }}>
          <AppText style={{ ...typeScale.titleMedium,}}>{t('ai.discardedProposals')}</AppText>
          {discarded.slice(0,5).map(p => (
            <View key={p.id} style={{ padding:12, borderRadius:12, backgroundColor: theme.surface, borderWidth:1, borderColor:theme.border, flexDirection:'row', alignItems:'center', gap:8 }}>
              <View style={{ flex:1 }}>
                <AppText style={{ fontWeight:'600' }}>{p.title}</AppText>
                {p.chatTitle ? <AppText style={{ color:theme.textSecondary, ...typeScale.caption }}>{p.chatTitle}</AppText> : null}
              </View>
              <Pressable onPress={() => void readd(p.id)} accessibilityRole="button" style={{ padding:8, paddingHorizontal:16, borderRadius:999, backgroundColor:theme.ai }}>
                <AppText style={{ color: theme.onAi, fontWeight:'600' }}>{t('ai.proposal.add')}</AppText>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <AppText style={{ color:theme.textSecondary, ...typeScale.caption }}>{t('ai.retentionNote')}</AppText>
    </View>
  );
}
