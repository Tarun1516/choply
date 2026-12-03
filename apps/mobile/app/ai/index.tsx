// AI Discovery tab (F2): chat history list; chat streams land in ai/chat/[id].
//
// "Paper & Ink": the page carries the fixed wash, the top bar is floating
// glass, every chat is a paper plate with a hairline. One filled plate — the
// New chat action — and the rest are quiet chips.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, FlatList, RefreshControl, Alert, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import EmptyState from '@/components/EmptyState';
import { Meta } from '@/components/ui';
import { api } from '@/lib/client';
import { listChats, type ChatBrief } from '@/lib/endpoints';
import { Illustrations } from '@/lib/illustrations';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { gradientDirections, gradients } from '@/lib/theme/surfaces';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';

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
    <View style={styles.root}>
      <LinearGradient
        colors={gradients(theme, theme.mode).page}
        {...gradientDirections.toBottom}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <ChoplyTopBar />
      <FlatList
        style={styles.root}
        contentContainerStyle={styles.content}
        data={chats}
        keyExtractor={(c) => c.id}
        ListHeaderComponent={
          <Reveal>
            <View style={styles.header}>
              <View style={styles.headerRow}>
                <AppText variant="display">{t('ai.discovery')}</AppText>
                <MotionPressable
                  onPress={() => { haptics.selection(); router.push('/ai/history'); }}
                  accessibilityRole="button"
                  accessibilityLabel={t('ai.chatHistory')}
                  style={[styles.historyChip, { backgroundColor: theme.surface, borderColor: theme.border }]}
                >
                  <Icon name="book-open" size={14} color={theme.textSecondary} />
                  <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{t('ai.allHistory')}</AppText>
                </MotionPressable>
              </View>
              {/* The screen's one filled plate. */}
              <Button label={t('ai.newChat')} variant="action" icon={<Icon name="plus" size={18} color={theme.onPrimary} />} onPress={() => void newChat()} style={styles.newChat} />
            </View>
          </Reveal>
        }
        ListEmptyComponent={
          <EmptyState
            image={Illustrations.aiEmpty}
            title={error ? `${error} — ${t('common.tapToRetry')}` : t('ai.emptyHint')}
          />
        }
        renderItem={({ item, index }) => (
          <Reveal index={Math.min(index + 1, 8)} distance={8}>
            <MotionPressable
              onPress={() => router.push(`/ai/chat/${item.id}`)}
              accessibilityRole="button"
              accessibilityLabel={item.title}
              style={[styles.row, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <View style={[styles.rowGlyph, { backgroundColor: theme.surfaceMuted }]}>
                <Icon name="message-circle" size={18} color={theme.textSecondary} />
              </View>
              <View style={styles.rowBody}>
                <AppText variant="titleMedium" numberOfLines={1}>{item.title}</AppText>
                <Meta>{t('ai.messagesAndDate', { n: item.messageCount, date: new Date(item.lastMessageAt).toLocaleString() })}</Meta>
              </View>
              <Icon name="chevron-right" size={18} color={theme.textSecondary} />
            </MotionPressable>
          </Reveal>
        )}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={theme.textSecondary}
            onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }}
          />
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: spacing[4], paddingBottom: 130, gap: spacing[3] },
  header: { gap: spacing[3], paddingBottom: spacing[2] },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3], flexWrap: 'wrap' },
  historyChip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    paddingHorizontal: spacing[3], minHeight: 44,
    borderRadius: radius.control, borderWidth: 1,
  },
  newChat: { width: '100%' },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.card, borderWidth: 1, minHeight: 64,
  },
  rowGlyph: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  rowBody: { flex: 1, gap: spacing[1] },
});
