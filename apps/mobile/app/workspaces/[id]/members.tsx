// Workspace members + invites/join-requests (FR-7.2-7.4)
import { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, FlatList, TextInput, Alert } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { useTheme } from '@/lib/theme/ThemeProvider';

interface Member { userId: string; displayName: string | null; role: string; joinedAt: string }

export default function WorkspaceMembersScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [members, setMembers] = useState<Member[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('member');

  const load = useCallback(async () => {
    if (!id) return;
    try { const r = await api.get<{ data: Member[] }>(`/workspaces/${id}/members`); setMembers(r.data); } catch {}
  }, [id]);
  useEffect(()=>{ void load(); }, [load]);

  const invite = useCallback(async () => {
    if (!id || !email.trim()) return;
    try { await api.post(`/workspaces/${id}/invites`, { email: email.trim(), role }); track(ANALYTICS_EVENTS.wsInviteSent, { role, workspace_id: id }); Alert.alert(t('workspaces.inviteSent'), t('workspaces.inviteSentBody', { email })); setEmail(''); void load(); }
    catch (e) { Alert.alert(t('workspaces.couldNotInvite'), e instanceof Error? e.message:'Unknown'); }
  }, [id, email, role, load]);

  return (
    <View style={{ flex:1, backgroundColor:theme.bg, padding:16, gap:12 }}>
      <Text style={{ fontSize:20, fontWeight:'700' }}>{t('workspaces.membersTitle')}</Text>
      <FlatList data={members} keyExtractor={m=>m.userId} contentContainerStyle={{ gap:8 }} renderItem={({item})=>(
        <View style={{ flexDirection:'row', justifyContent:'space-between', padding:12, borderRadius:12, backgroundColor: theme.surface, borderWidth:1, borderColor:theme.border }}>
          <View><Text style={{ fontWeight:'600' }}>{item.displayName ?? item.userId.slice(0,8)}</Text><Text style={{ color:theme.textSecondary, fontSize:12 }}>{new Date(item.joinedAt).toLocaleDateString()}</Text></View>
          <View style={{ backgroundColor:theme.surfaceMuted, paddingHorizontal:10, paddingVertical:6, borderRadius:999, alignSelf:'center' }}><Text style={{ color:theme.textSecondary, fontWeight:'600' }}>{item.role}</Text></View>
        </View>
      )} />
      <Text style={{ fontWeight:'600', marginTop:8 }}>{t('workspaces.inviteByEmailLabel')}</Text>
      <TextInput value={email} onChangeText={setEmail} placeholder={t('workspaces.invitePlaceholder')} keyboardType="email-address" style={{ borderWidth:1, borderColor:theme.border, borderRadius:12, padding:12, backgroundColor: theme.surface }} />
      <View style={{ flexDirection:'row', gap:8 }}>
        {(['member','editor','admin'] as const).map(r=>(
          <Pressable key={r} onPress={()=>setRole(r)} style={{ paddingHorizontal:12, paddingVertical:8, borderRadius:999, backgroundColor: role===r?theme.ai:'#FFFFFF', borderWidth:1, borderColor: role===r?theme.ai:theme.border }}>
            <Text style={{ color: role===r?'#fff':theme.textSecondary, fontWeight:'600' }}>{r}</Text>
          </Pressable>
        ))}
      </View>
      <Pressable onPress={invite} style={{ padding:14, borderRadius:12, alignItems:'center', backgroundColor:theme.ai }}><Text style={{ color: theme.onAi, fontWeight:'700' }}>{t('workspaces.sendInvite')}</Text></Pressable>
      <Text style={{ color:theme.textSecondary, fontSize:12 }}>{t('workspaces.inviteFootnote')}</Text>
    </View>
  );
}
