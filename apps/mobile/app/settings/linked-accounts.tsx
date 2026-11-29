// Linked grocery accounts (FR-4.2): Blinkit/Zepto/Instamart/BigBasket + ONDC
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, FlatList, Alert, TextInput } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

interface Linked { id: string; platform: string; status: string; linkedAt: string; scopes: string[] }

const PROVIDERS = ['blinkit','zepto','instamart','bigbasket','ondc'] as const;

export default function LinkedAccountsScreen() {
  const theme = useTheme();
  const [rows, setRows] = useState<Linked[]>([]);
  const [platform, setPlatform] = useState('bigbasket');
  const [code, setCode] = useState('');

  const load = useCallback(async () => {
    try { const r = await api.get<{ data: Linked[] }>('/shopping/linked-accounts'); setRows(r.data); } catch { /* ignore */ }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const link = useCallback(async () => {
    if (!code.trim()) { Alert.alert(t('settings.linkedAccountsEnterAuthCode')); return; }
    try { await api.post('/shopping/linked-accounts', { platform, authCode: code.trim() }); Alert.alert(t('settings.linkedAccountsLinkedTitle'), t('settings.linkedAccountsLinkedBody', { platform })); setCode(''); void load(); }
    catch (e) { Alert.alert(t('settings.linkedAccountsCouldNotLinkTitle'), e instanceof Error ? e.message : t('common.unknown')); }
  }, [platform, code, load]);

  const unlink = useCallback(async (id: string) => {
    try { await api.del(`/shopping/linked-accounts/${id}`); void load(); } catch { /* ignore */ }
  }, [load]);

  return (
    <View style={{ flex:1, backgroundColor:theme.bg, padding:16, gap:12 }}>
      <AppText style={{ ...typeScale.title,}}>{t('settings.linkedGroceryAccounts')}</AppText>
      <AppText style={{ color:theme.textSecondary }}>{t('settings.linkedAccountsDesc')}</AppText>
      <FlatList data={rows} keyExtractor={r=>r.id} contentContainerStyle={{ gap:8 }} renderItem={({item})=>(
        <View style={{ flexDirection:'row', justifyContent:'space-between', padding:12, borderRadius:12, backgroundColor: theme.surface, borderWidth:1, borderColor:theme.border }}>
          <View><AppText style={{ fontWeight:'600' }}>{item.platform}</AppText><AppText style={{ color:theme.textSecondary, ...typeScale.caption }}>{item.status} · {new Date(item.linkedAt).toLocaleDateString()}</AppText></View>
          <Pressable onPress={() => void unlink(item.id)} style={{ paddingHorizontal:12, justifyContent:'center' }}><AppText style={{ color:theme.error, fontWeight:'600' }}>{t('settings.unlink')}</AppText></Pressable>
        </View>
      )} ListEmptyComponent={<AppText style={{ color:theme.textSecondary }}>{t('settings.linkedAccountsEmpty')}</AppText>} />
      <View style={{ flexDirection:'row', gap:8, flexWrap:'wrap' }}>
        {PROVIDERS.map(p=>(
          <Pressable key={p} onPress={()=>setPlatform(p)} style={{ paddingHorizontal:12, paddingVertical:8, borderRadius:999, backgroundColor: platform===p?theme.ai:theme.surface, borderWidth:1, borderColor: platform===p?theme.ai:theme.border }}>
            <AppText style={{ color: platform===p?theme.onAi:theme.textSecondary, fontWeight:'600' }}>{p}</AppText>
          </Pressable>
        ))}
      </View>
      <TextInput value={code} onChangeText={setCode} placeholder={t('settings.authCodePlaceholder')} style={{ borderWidth:1, borderColor:theme.border, borderRadius:12, padding:12, backgroundColor: theme.surface }} />
      <Pressable onPress={link} style={{ padding:16, borderRadius:12, alignItems:'center', backgroundColor:theme.primary }}><AppText style={{ color: theme.onPrimary, fontWeight:'700' }}>{t('settings.linkPlatform', { platform })}</AppText></Pressable>
    </View>
  );
}
