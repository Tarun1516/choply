// AI Discovery tab (F2): chat history list; chat streams land in ai/chat/[id].
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, FlatList, RefreshControl, Alert } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { router } from 'expo-router';
import { api } from '@/lib/client';
import { listChats, type ChatBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import AppText from '@/components/AppText';

export default function AiTabScreen() {
  const theme = useTheme();
  const [chats, setChats] = useState<ChatBrief[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await listChats();
      setChats(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const newChat = useCallback(async () => {
    try {
      const res = await api.post<{ id: string }>('/ai/chats', {});
      router.push(`/ai/chat/${res.id}`);
    } catch (e) {
      Alert.alert(t('ai.couldNotStartChat'), e instanceof Error ? e.message : t('errors.unknown'));
    }
  }, []);

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, gap: 12 }}
      data={chats}
      keyExtractor={(c) => c.id}
      ListHeaderComponent={
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <AppText style={{ ...typeScale.title, color: theme.text }}>{t('ai.discovery')}</AppText>
            <Pressable onPress={() => router.push('/ai/history')} accessibilityLabel={t('ai.chatHistory')} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('ai.allHistory')}</AppText>
            </Pressable>
          </View>
          <Pressable onPress={newChat} style={{ backgroundColor: theme.primary, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 8 }}>
            <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>+ {t('ai.newChat')}</AppText>
          </Pressable>
        </View>
      }
      ListEmptyComponent={
        <EmptyState
          image={Illustrations.aiEmpty}
          title={error ? `${error} — ${t('common.tapToRetry')}` : t('ai.emptyHint')}
        />
      }
      renderItem={({ item }) => (
        <Pressable onPress={() => router.push(`/ai/chat/${item.id}`)} style={{ padding: 16, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
          <AppText style={{ fontWeight: '600', color: theme.text }}>{item.title}</AppText>
          <AppText style={{ color: theme.textSecondary }}>{t('ai.messagesAndDate', { n: item.messageCount, date: new Date(item.lastMessageAt).toLocaleString() })}</AppText>
        </Pressable>
      )}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    />
  );
}
