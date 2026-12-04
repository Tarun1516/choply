// Ask Choply (AI tab) — the inline Discovery chat.
//
// "Paper & Ink": the page carries the fixed wash, the top bar is floating
// glass, the two speakers are told apart by material — the assistant is a paper
// plate with a hairline, the cook is a block of ink with paper type.
//
// The header is the shared <ChoplyTopBar /> with its back plate visible: the
// tab used to render `showBack={false}`, which left the screen with no way back
// at all. <Screen topInset={false}> is required because the bar pads the status
// bar itself (see __tests__/chrome.test.ts).
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, ScrollView, StyleSheet, KeyboardAvoidingView, Platform, Linking } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Tag from '@/components/Tag';
import Input from '@/components/Input';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import EmptyState from '@/components/EmptyState';
import { Meta, IconButton, Screen } from '@/components/ui';
import {
  createChat,
  sendChatMessage,
  listChats,
  listChatMessages,
  acceptProposal,
  declineProposal,
  type DiscoveryMessage,
} from '@/lib/endpoints';
import { readChatStream, type ChatProposal, type ChatSourceCard } from '@/lib/chatStream';
import { useEndpoint } from '@/lib/useEndpoint';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { haptics } from '@/lib/haptics';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

const SUGGESTION_KEYS = ['ai.suggestDinner', 'ai.suggestBasil', 'ai.suggestSubstitute', 'ai.suggestScale'] as const;

export default function AiScreen() {
  const theme = useTheme();
  const [chatId, setChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<DiscoveryMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [streaming, setStreaming] = useState('');
  const [error, setError] = useState<string | null>(null);
  // FR-2.2 citation cards + FR-2.3 proposal card for the current turn.
  const [sources, setSources] = useState<ChatSourceCard[]>([]);
  const [proposal, setProposal] = useState<ChatProposal | null>(null);
  const [proposalBusy, setProposalBusy] = useState(false);
  // The ask that failed, so the banner can offer a real retry.
  const lastAskRef = useRef<string | null>(null);

  const loadHistory = useCallback(async () => {
    const chats = await listChats();
    const first = chats.data?.[0];
    if (!first) return { id: null as string | null, messages: [] as DiscoveryMessage[] };
    const history = await listChatMessages(first.id);
    return { id: first.id, messages: (history.data ?? []) as DiscoveryMessage[] };
  }, []);
  const history = useEndpoint(loadHistory);

  useEffect(() => {
    if (!history.loading && history.data && !chatId) {
      setChatId(history.data.id);
      setMessages(history.data.messages);
    }
  }, [history.loading, history.data, chatId]);

  const send = useCallback(
    async (text: string) => {
      const content = text.trim();
      if (!content || sending) return;
      lastAskRef.current = content;
      setError(null);
      setInput('');
      setSources([]);
      setProposal(null);
      setStreaming('');
      const userMessage: DiscoveryMessage = {
        id: `local-${Date.now()}`,
        role: 'user',
        content,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, userMessage]);
      setSending(true);
      try {
        let activeChat = chatId;
        if (!activeChat) {
          activeChat = (await createChat()).id;
          setChatId(activeChat);
        }
        track(ANALYTICS_EVENTS.discoveryMessage);
        const res = await sendChatMessage(activeChat, content);
        const result = await readChatStream(res, {
          onToken: setStreaming,
          onSources: setSources,
          onProposal: (p) => setProposal(p),
        });
        // Never lose the answer: a partial reply cut off by a provider failure
        // is still an answer, and the empty case gets a real message instead of
        // a silent no-op.
        if (result.text.trim()) {
          setMessages((prev) => [
            ...prev,
            {
              id: result.messageId ?? `local-ai-${Date.now()}`,
              role: 'assistant',
              content: result.text,
              createdAt: new Date().toISOString(),
            },
          ]);
        }
        if (result.error) setError(result.error);
        else if (!result.text.trim()) setError(t('ai.replyEmpty'));
      } catch (e) {
        setError(e instanceof Error ? e.message : t('errors.unknown'));
        // The turn never reached the server — drop the optimistic bubble.
        setMessages((prev) => prev.filter((m) => m.id !== userMessage.id));
      } finally {
        setStreaming('');
        setSending(false);
      }
    },
    [chatId, sending],
  );

  const retry = useCallback(() => {
    const last = lastAskRef.current;
    if (last) void send(last);
  }, [send]);

  /** Start over: the next send creates a fresh chat row instead of appending to
   *  the one being resumed. */
  const startNewChat = useCallback(() => {
    haptics.selection();
    setChatId(null);
    setMessages([]);
    setSources([]);
    setProposal(null);
    setError(null);
    setInput('');
  }, []);

  const resolveProposal = useCallback(
    async (accept: boolean) => {
      if (!proposal || proposalBusy) return;
      setProposalBusy(true);
      try {
        if (accept) {
          track(ANALYTICS_EVENTS.proposalAdded);
          const res = await acceptProposal(proposal.id);
          setProposal(null);
          if (res?.recipeId) router.push(`/recipe/${res.recipeId}` as never);
        } else {
          track(ANALYTICS_EVENTS.proposalShown, { outcome: 'declined' });
          await declineProposal(proposal.id);
          setProposal(null);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : t('errors.unknown'));
      } finally {
        setProposalBusy(false);
      }
    },
    [proposal, proposalBusy],
  );

  const closed = sending || !input.trim();

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen topInset={false} scroll={false} contentStyle={styles.page}>
        <ChoplyTopBar />

        <View style={styles.heading}>
          <View style={styles.headingCopy}>
            <View style={styles.titleRow}>
              <AppText variant="display">{t('ai.askChoply')}</AppText>
              <View style={[styles.aiBadge, { backgroundColor: theme.aiSoft }]}>
                <Icon name="bot" size={14} color={theme.ai} />
              </View>
            </View>
            <Meta>{t('ai.chatSubtitle')}</Meta>
          </View>
          <IconButton name="plus" label={t('ai.newChat')} onPress={startNewChat} />
          <IconButton name="book-open" label={t('ai.chatHistory')} onPress={() => router.push('/ai/history')} />
        </View>

        {error || history.error ? (
          <View style={[styles.banner, { backgroundColor: theme.errorSoft, borderColor: theme.error }]}>
            <Icon name="triangle-alert" size={18} color={theme.error} />
            <View style={styles.bannerCopy}>
              <AppText style={[typeScale.captionStrong, { color: theme.text }]}>{t('ai.replyFailed')}</AppText>
              <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>
                {error ?? history.error}
              </AppText>
            </View>
            <Button
              label={t('common.retry')}
              variant="outline"
              small
              hitSlop={4}
              disabled={sending}
              onPress={error ? retry : history.retry}
            />
          </View>
        ) : null}

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.chat}>
            {/* Starter prompts belong to an empty conversation, not to a
                transcript: floating them above a 2000-character answer was
                clutter. The surface adapts — prompts while there is nothing to
                read, plain transcript once there is. */}
            {messages.length === 0 && !history.loading && !sending ? (
              <Reveal>
                <EmptyState icon="bot" title={t('ai.askAbout')} body={t('ai.askAboutBody')} />
                <View style={styles.suggestions}>
                  {SUGGESTION_KEYS.map((key) => (
                    <Tag
                      key={key}
                      label={t(key)}
                      onPress={() => {
                        haptics.selection();
                        void send(t(key));
                      }}
                    />
                  ))}
                </View>
              </Reveal>
            ) : null}

            {messages.map((m, i) => {
              const mine = m.role === 'user';
              return (
                <Reveal key={m.id} index={Math.min(i, 4)} distance={6}>
                  <View
                    style={[
                      styles.bubble,
                      mine ? styles.bubbleUser : styles.bubbleAi,
                      {
                        backgroundColor: mine ? theme.ink : theme.surface,
                        borderColor: mine ? theme.ink : theme.border,
                      },
                      !mine && elevation(1, theme, theme.mode),
                    ]}
                  >
                    {!mine ? (
                      <View style={styles.aiLabel}>
                        <Icon name="bot" size={14} color={theme.textSecondary} />
                        <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>Choply</AppText>
                      </View>
                    ) : null}
                    <AppText style={[typeScale.body, { color: mine ? theme.onInverseSurface : theme.text }]}>
                      {m.content}
                    </AppText>
                  </View>
                </Reveal>
              );
            })}

            {/* The live answer — or three quiet dots while the model is still
                thinking, so the screen is never silent mid-turn. */}
            {sending ? (
              <View style={[styles.bubble, styles.bubbleAi, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <View style={styles.aiLabel}>
                  <Icon name="bot" size={14} color={theme.textSecondary} />
                  <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>Choply</AppText>
                </View>
                {streaming ? (
                  <AppText style={[typeScale.body, { color: theme.text }]}>{streaming}</AppText>
                ) : (
                  <View
                    style={styles.dotsRow}
                    accessibilityRole="progressbar"
                    accessibilityLabel={t('ai.thinking')}
                  >
                    {[0, 1, 2].map((i) => (
                      <View
                        key={i}
                        style={[styles.dot, { backgroundColor: theme.textSecondary, opacity: i === 1 ? 0.5 : 0.25 }]}
                      />
                    ))}
                  </View>
                )}
              </View>
            ) : null}

            {/* FR-2.2: citation / source cards (title · site, tap opens the source) */}
            {sources.length > 0 ? (
              <View style={styles.sources}>
                <AppText style={[typeScale.overline, { color: theme.textSecondary }]}>{t('ai.sources')}</AppText>
                {sources.slice(0, 4).map((s) => (
                  <MotionPressable
                    key={`${s.url}-${s.title}`}
                    onPress={() => void Linking.openURL(s.url).catch(() => undefined)}
                    accessibilityRole="link"
                    accessibilityLabel={s.title}
                    style={[styles.sourceCard, { borderColor: theme.border, backgroundColor: theme.surface }]}
                  >
                    <View style={[styles.sourceGlyph, { backgroundColor: theme.surfaceMuted }]}>
                      <Icon name="link" size={14} color={theme.textSecondary} />
                    </View>
                    <View style={styles.sourceCopy}>
                      <AppText style={[typeScale.captionStrong, { color: theme.text }]} numberOfLines={1}>
                        {s.title}
                      </AppText>
                      <Meta>{s.site}</Meta>
                    </View>
                    <Icon name="arrow-up-right" size={14} color={theme.textSecondary} />
                  </MotionPressable>
                ))}
              </View>
            ) : null}

            {/* FR-2.3: proposal card — add it, or say no thanks. */}
            {proposal ? (
              <View
                style={[
                  styles.proposal,
                  { borderColor: theme.border, backgroundColor: theme.surface },
                  elevation(2, theme, theme.mode),
                ]}
              >
                <View style={styles.proposalHead}>
                  <View style={[styles.sourceGlyph, { backgroundColor: theme.surfaceMuted }]}>
                    <Icon name="cooking-pot" size={16} color={theme.text} />
                  </View>
                  <AppText style={[typeScale.titleMedium, styles.proposalTitle, { color: theme.text }]} numberOfLines={2}>
                    {proposal.recipe?.title ?? t('ai.proposal.fallbackTitle')}
                  </AppText>
                </View>
                {proposal.recipe?.summary ? (
                  <AppText style={[typeScale.body, { color: theme.textSecondary }]} numberOfLines={3}>
                    {proposal.recipe.summary}
                  </AppText>
                ) : null}
                {proposal.aiCreated ? <Meta>{t('ai.proposal.aiCreated')}</Meta> : null}
                <View style={styles.proposalActions}>
                  <Button
                    label={t('ai.proposal.add')}
                    variant="ai"
                    small
                    loading={proposalBusy}
                    onPress={() => void resolveProposal(true)}
                  />
                  <Button
                    label={t('ai.proposal.dismiss')}
                    variant="quiet"
                    small
                    disabled={proposalBusy}
                    onPress={() => void resolveProposal(false)}
                  />
                </View>
              </View>
            ) : null}
          </View>
        </ScrollView>

        {/* The composer: a shell with the input inside and a round send disc,
            so the primary action reads as one object rather than a row of two. */}
        <View
          style={[
            styles.composer,
            { backgroundColor: theme.surface, borderColor: theme.border },
            elevation(1, theme, theme.mode),
          ]}
        >
          <View style={styles.composerField}>
            <Input
              placeholder={t('ai.askPlaceholder')}
              value={input}
              onChangeText={setInput}
              onSubmitEditing={() => void send(input)}
              returnKeyType="send"
              accessibilityLabel={t('ai.askPlaceholder')}
              icon={<Icon name="message-circle" size={18} color={theme.textSecondary} />}
            />
          </View>
          <MotionPressable
            onPress={() => {
              haptics.impact();
              void send(input);
            }}
            disabled={closed}
            accessibilityRole="button"
            accessibilityLabel={sending ? t('ai.thinking') : t('ai.sendMessage')}
            accessibilityState={{ disabled: closed, busy: sending }}
            style={[styles.sendDisc, { backgroundColor: theme.ink, opacity: closed ? 0.45 : 1 }]}
          >
            <Icon name="arrow-up" size={20} color={theme.onInverseSurface} />
          </MotionPressable>
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // The dock floats over the bottom of every app route, so the composer keeps
  // clearance for it rather than hiding under the pill.
  page: { flex: 1, gap: 0 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingTop: spacing[3] },
  headingCopy: { flex: 1, gap: spacing[1] },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  aiBadge: { width: 24, height: 24, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  banner: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    marginTop: spacing[3], padding: spacing[3],
    borderRadius: radius.control, borderWidth: 1,
  },
  bannerCopy: { flex: 1, gap: spacing[1] },
  scroll: { flex: 1 },
  content: { paddingTop: spacing[3], paddingBottom: 140, gap: spacing[4] },
  // Wrapped, not horizontally scrollable: four starter prompts fit a phone in
  // two rows, and a nested horizontal scroller inside a vertical one is a trap.
  suggestions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2], marginTop: spacing[3] },
  chat: { gap: spacing[3] },
  bubble: { maxWidth: '88%', padding: spacing[4], borderRadius: radius.card, borderWidth: 1, gap: spacing[2] },
  // One squared corner on each side is what tells the eye who is speaking
  // without needing an avatar column.
  bubbleUser: { alignSelf: 'flex-end', borderBottomRightRadius: 6 },
  bubbleAi: { alignSelf: 'flex-start', borderBottomLeftRadius: 6 },
  aiLabel: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  dotsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingVertical: spacing[1] },
  dot: { width: 7, height: 7, borderRadius: radius.pill },
  sources: { gap: spacing[2], alignSelf: 'flex-start', maxWidth: '100%', width: '100%' },
  sourceCard: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1, minHeight: 48,
  },
  sourceGlyph: { width: 30, height: 30, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  sourceCopy: { flex: 1, gap: spacing[1] },
  proposal: { padding: spacing[4], borderRadius: radius.card, borderWidth: 1, gap: spacing[3], alignSelf: 'stretch' },
  proposalHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  proposalTitle: { flex: 1 },
  proposalActions: { flexDirection: 'row', gap: spacing[2] },
  composer: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    marginTop: spacing[2],
    // <Screen> ends its column with a 92pt dock spacer; the dock needs
    // `insets.bottom + 62`, so only the remainder has to be made up here.
    marginBottom: spacing[2],
    paddingLeft: spacing[1], paddingRight: spacing[1], paddingVertical: spacing[1],
    borderRadius: radius.card, borderWidth: 1,
  },
  composerField: { flex: 1 },
  sendDisc: { width: 44, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
});
