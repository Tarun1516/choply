// Custom role bundles (Team, FR-7.2)
import { useCallback, useEffect, useState } from 'react';
import { View, TextInput, Pressable, FlatList, Alert } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import { useLocalSearchParams } from 'expo-router';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

interface Role { id: string; key: string; name: string; permissions: string[] }

export default function RolesScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [roles, setRoles] = useState<Role[]>([]);
  const [name, setName] = useState('');
  const [perms, setPerms] = useState('recipes.read,pantry.read');
  const load = useCallback(async () => {
    if (!id) return;
    try { const r = await api.get<{ data: Role[] }>(`/workspaces/${id}/roles`); setRoles(r.data); } catch {}
  }, [id]);
  useEffect(()=>{ void load(); }, [load]);

  const create = useCallback(async () => {
    if (!id || !name.trim()) return;
    const permissions = perms.split(',').map(s=>s.trim()).filter(Boolean);
    try { await api.post(`/workspaces/${id}/roles`, { name: name.trim(), permissions }); setName(''); void load(); }
    catch (e) { Alert.alert(t('workspaces.couldNotCreateRole'), e instanceof Error? e.message:'Unknown'); }
  }, [id, name, perms, load]);

  return (
    <View style={{ flex: 1 }}>
      <ChoplyTopBar />
      <View style={{ flex:1, backgroundColor:theme.bg, padding:16, gap:12 }}>
        <AppText style={{ ...typeScale.title,}}>{t('workspaces.rolesTitle')}</AppText>
        <FlatList data={roles} keyExtractor={r=>r.id} contentContainerStyle={{ gap:8 }} renderItem={({item})=>(
          <View style={{ padding:12, borderRadius:12, backgroundColor: theme.surface, borderWidth:1, borderColor:theme.border }}>
            <AppText style={{ fontWeight:'600' }}>{item.name} · {item.key}</AppText>
            <AppText style={{ color:theme.textSecondary, ...typeScale.caption }}>{item.permissions.join(', ')}</AppText>
          </View>
        )} />
        <AppText style={{ fontWeight:'600', marginTop:8 }}>{t('workspaces.newRoleLabel')}</AppText>
        <TextInput value={name} onChangeText={setName} placeholder={t('workspaces.roleNamePlaceholder')} placeholderTextColor={theme.textSecondary} style={{ borderWidth:1, borderColor:theme.border, borderRadius:10, padding:12, color: theme.text, backgroundColor: theme.surface }} />
        <TextInput value={perms} onChangeText={setPerms} placeholder={t('workspaces.permsPlaceholder')} placeholderTextColor={theme.textSecondary} style={{ borderWidth:1, borderColor:theme.border, borderRadius:10, padding:12, color: theme.text, backgroundColor: theme.surface }} />
        <Pressable onPress={create} style={{ padding:16, borderRadius:10, alignItems:'center', backgroundColor:theme.primary }}><AppText style={{ color: theme.onPrimary, fontWeight:'600' }}>{t('workspaces.createRoleAction')}</AppText></Pressable>
      </View>
    </View>
  );
}
