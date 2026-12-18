// Chat history with search; re-add discarded proposals (FR-2.4)
//
// "Paper & Ink": paper plates with hairlines, a quiet search field, and the
// recoverable proposals as rows whose action is a strong secondary (ink rule on
// paper) rather than a tinted pill — the app has exactly one filled plate per
// screen and this screen spends it on nothing else.
//
// Header: the shared <ChoplyTopBar /> (back plate included) inside
// <Screen topInset={false}> — the bar already pads the status bar.
import { useCallback, useEffect, useState } from 'react';
import { View, Alert, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import { Meta, Screen, SectionHeader } from '@/components/ui';
import { api } from '@/lib/client';
import { listChats, listProposals, type ChatBrief, type ProposalBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

export default function ChatHistoryScreen() {
  const theme = useTheme();
  const [chats, setChats] = useState<ChatBrief[]>([]);
  const [discarded, setDiscarded] = useState<ProposalBrief[]>([]);
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await listChats();
      setChats(r.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    }
    // FR-2.3/2.4: discarded proposals stay recoverable — surface them here.
    try {
      const r = await listProposals('discarded');
      setDiscarded(r.data);
    } catch {
      /* the recoverable list is optional enrichment */
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const filtered = q ? chats.filter((c) => c.title.toLowerCase().includes(q.toLowerCase())) : chats;

  const readd = useCallback(
    async (proposalId: string) => {
      try {
        await api.post(`/ai/proposals/${proposalId}/accept`, {});
        Alert.alert(t('ai.proposal.added'));
        setDiscarded((d) => d.filter((p) => p.id !== proposalId));
      } catch (e) {
        Alert.alert(t('ai.couldNotAdd'), e instanceof Error ? e.message : t('errors.unknown'));
      }
      void load();
    },
    [load],
  );

  return (
    <Screen topInset={false} contentStyle={styles.content}>
      <ChoplyTopBar />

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

      {error ? (
        <MotionPressable
          onPress={() => void load()}
          accessibilityRole="button"
          accessibilityLabel={t('common.tapToRetry')}
          style={[styles.errorRow, { backgroundColor: theme.errorSoft, borderColor: theme.error }]}
        >
          <Icon name="triangle-alert" size={18} color={theme.error} />
          <AppText style={[typeScale.caption, styles.errorCopy, { color: theme.text }]}>
            {`${error} — ${t('common.tapToRetry')}`}
          </AppText>
        </MotionPressable>
      ) : null}

      {filtered.length === 0 && !error ? (
        <EmptyState image={Illustrations.aiChatEmpty} title={t('ai.noChatsYet')} />
      ) : null}

      {filtered.map((item, index) => (
        <Reveal key={item.id} index={Math.min(index, 8)} distance={8}>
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
              <AppText variant="titleMedium" numberOfLines={1}>
                {item.title}
              </AppText>
              <Meta>
                {t('ai.messageCountDate', {
                  n: item.messageCount,
                  date: new Date(item.lastMessageAt).toLocaleDateString(),
                })}
              </Meta>
            </View>
            <Icon name="chevron-right" size={18} color={theme.textSecondary} />
          </MotionPressable>
        </Reveal>
      ))}

      {discarded.length > 0 ? (
        <Reveal style={styles.discarded}>
          <SectionHeader title={t('ai.discardedProposals')} />
          {discarded.slice(0, 5).map((p) => (
            <View
              key={p.id}
              style={[styles.proposalRow, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <View style={styles.rowBody}>
                <AppText variant="titleMedium" numberOfLines={1}>
                  {p.title}
                </AppText>
                {p.chatTitle ? <Meta>{p.chatTitle}</Meta> : null}
              </View>
              <Button
                label={t('ai.proposal.add')}
                variant="support"
                small
                hitSlop={4}
                onPress={() => void readd(p.id)}
              />
            </View>
          ))}
        </Reveal>
      ) : null}

      <Meta>{t('ai.retentionNote')}</Meta>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing[3] },
  errorRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1, minHeight: 48,
  },
  errorCopy: { flex: 1 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.card, borderWidth: 1, minHeight: 64,
  },
  rowGlyph: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  rowBody: { flex: 1, gap: spacing[1] },
  discarded: { gap: spacing[2] },
  proposalRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.card, borderWidth: 1, minHeight: 56,
  },
});
