// AI Discovery tab (F2): chat history list; chat streams land in ai/chat/[id].
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Pressable, FlatList, RefreshControl, Alert } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { router, useLocalSearchParams } from 'expo-router';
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

  // FR-2.6: arriving from a recipe's "Find similar" carries a seed prompt and
  // the source recipe. Create the chat row and forward both to the chat screen.
  const { seedAsk, contextRecipeId } = useLocalSearchParams<{ seedAsk?: string; contextRecipeId?: string }>();
  const newChat = useCallback(async (seed?: string) => {
    try {
      const res = await api.post<{ id: string }>('/ai/chats', {});
      const params = new URLSearchParams();
      if (seed) params.set('seedAsk', seed);
      if (contextRecipeId) params.set('contextRecipeId', contextRecipeId);
      const qs = params.toString();
      router.push(`/ai/chat/${res.id}${qs ? `?${qs}` : ''}` as never);
    } catch (e) {
      Alert.alert(t('ai.couldNotStartChat'), e instanceof Error ? e.message : t('errors.unknown'));
    }
  }, [contextRecipeId]);

  // A seed from "Find similar" opens a chat with the question pre-loaded once.
  const seedOpened = useRef(false);
  useEffect(() => {
    if (!seedAsk || seedOpened.current) return;
    seedOpened.current = true;
    void newChat(seedAsk);
  }, [seedAsk, newChat]);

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
          <Pressable onPress={() => void newChat()} style={{ backgroundColor: theme.primary, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 8 }}>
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
