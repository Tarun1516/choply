// Chat history with search; re-add discarded proposals (FR-2.4)
//
// "Paper & Ink": paper plates with hairlines, a quiet search field, and the
// recoverable proposals as rows whose action is a strong secondary (ink rule on
// paper) rather than a tinted pill — the app has exactly one filled plate per
// screen and this screen spends it on nothing else.
import { useCallback, useEffect, useState } from 'react';
import { View, FlatList, Alert, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import { Meta, SectionHeader } from '@/components/ui';
import { api } from '@/lib/client';
import { listChats, listProposals, type ChatBrief, type ProposalBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { gradientDirections, gradients } from '@/lib/theme/surfaces';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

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
    } catch (e) { Alert.alert(t('ai.couldNotAdd'), e instanceof Error ? e.message: t('errors.unknown')); }
    void load();
  }, [load]);

  return (
    <View style={styles.root}>
      <LinearGradient
        colors={gradients(theme, theme.mode).page}
        {...gradientDirections.toBottom}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <ChoplyTopBar />
      <View style={styles.content}>
        <Reveal>
          <AppText variant="display">{t('ai.history')}</AppText>
        </Reveal>
        <Input
          value={q}
          onChangeText={setQ}
          placeholder={t('ai.searchChats')}
          accessibilityLabel={t('ai.searchChats')}
          icon={<Icon name="search" size={18} color={theme.textSecondary} />}
        />
        <FlatList
          data={filtered}
          keyExtractor={c=>c.id}
          contentContainerStyle={styles.list}
          renderItem={({item, index})=>(
            <Reveal index={Math.min(index, 8)} distance={8}>
              <MotionPressable
                onPress={()=>router.push(`/ai/chat/${item.id}`)}
                accessibilityRole="button"
                accessibilityLabel={item.title}
                style={[styles.row, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <View style={[styles.rowGlyph, { backgroundColor: theme.surfaceMuted }]}>
                  <Icon name="message-circle" size={18} color={theme.textSecondary} />
                </View>
                <View style={styles.rowBody}>
                  <AppText variant="titleMedium" numberOfLines={1}>{item.title}</AppText>
                  <Meta>{t('ai.messageCountDate', { n: item.messageCount, date: new Date(item.lastMessageAt).toLocaleDateString() })}</Meta>
                </View>
                <Icon name="chevron-right" size={18} color={theme.textSecondary} />
              </MotionPressable>
            </Reveal>
          )}
          ListEmptyComponent={<AppText style={[typeScale.body, styles.empty, { color: theme.textSecondary }]}>{t('ai.noChatsYet')}</AppText>}
        />
        {discarded.length > 0 ? (
          <Reveal style={styles.discarded}>
            <SectionHeader title={t('ai.discardedProposals')} />
            {discarded.slice(0,5).map(p => (
              <View key={p.id} style={[styles.proposalRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <View style={styles.rowBody}>
                  <AppText variant="titleMedium" numberOfLines={1}>{p.title}</AppText>
                  {p.chatTitle ? <Meta>{p.chatTitle}</Meta> : null}
                </View>
                <Button label={t('ai.proposal.add')} variant="support" small hitSlop={4} onPress={() => void readd(p.id)} />
              </View>
            ))}
          </Reveal>
        ) : null}
        <Meta>{t('ai.retentionNote')}</Meta>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { flex: 1, paddingHorizontal: spacing[4], paddingBottom: spacing[4], gap: spacing[3] },
  list: { gap: spacing[2] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.card, borderWidth: 1, minHeight: 64,
  },
  rowGlyph: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  rowBody: { flex: 1, gap: spacing[1] },
  empty: { textAlign: 'center', marginTop: spacing[8] },
  discarded: { gap: spacing[2] },
  proposalRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.card, borderWidth: 1, minHeight: 56,
  },
});
