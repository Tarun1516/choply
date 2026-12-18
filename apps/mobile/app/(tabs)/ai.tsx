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
import { View, ScrollView, StyleSheet, KeyboardAvoidingView, Platform, Linking, TextInput } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Tag from '@/components/Tag';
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
import { t, translateLiteral } from '@/lib/i18n';

import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import { Illustrations } from '@/lib/illustrations';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { haptics } from '@/lib/haptics';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

const SUGGESTION_KEYS = ['ai.suggestDinner', 'ai.suggestBasil', 'ai.suggestSubstitute', 'ai.suggestScale'] as const;

export default function AiScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [chatId, setChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<DiscoveryMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  // Android needs an explicit height for a multiline field to grow; iOS
  // auto-grows through onContentSizeChange.
  const [composerHeight, setComposerHeight] = useState(44);
  const inputRef = useRef<TextInput>(null);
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
    async (accept: boolean, then: 'library' | 'cook' = 'library') => {
      if (!proposal || proposalBusy) return;
      setProposalBusy(true);
      try {
        if (accept) {
          track(ANALYTICS_EVENTS.proposalAdded);
          const res = await acceptProposal(proposal.id);
          setProposal(null);
          if (res?.recipeId) {
            // The agentic loop has two exits: file the recipe, or open a
            // Cooking Partner session with it.
            if (then === 'cook') {
              router.push({ pathname: '/partner/setup', params: { recipeId: res.recipeId } } as never);
            } else {
              router.push(`/recipe/${res.recipeId}` as never);
            }
          }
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

  // The newest assistant turn is the one the cook can turn into a recipe.
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;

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
                <Icon name="sparkles" size={14} color={theme.ai} />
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
                <EmptyState image={Illustrations.aiChatEmpty} title={t('ai.askAbout')} body={t('ai.askAboutBody')} />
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
                        <Icon name="sparkles" size={14} color={theme.textSecondary} />
                        <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>Choply</AppText>
                      </View>
                    ) : null}
                    <AppText style={[typeScale.body, { color: mine ? theme.onInverseSurface : theme.text }]}>
                      {m.content}
                    </AppText>
                    {/* Act on the answer: the agent can transcribe this reply
                        into a structured recipe, which then becomes a
                        proposal card with Add / Start cooking on it. */}
                    {!mine && m.id === lastAssistantId ? (
                      <View style={styles.messageActions}>
                        <Button
                          label={translateLiteral('Save this recipe')}
                          variant="outline"
                          small
                          disabled={sending}
                          onPress={() => {
                            void send(`EXTRACT_RECIPE: Extract this recipe into ingredients and steps.\n\n${m.content}`);
                          }}
                        />
                      </View>
                    ) : null}
                  </View>
                </Reveal>
              );
            })}

            {/* The live answer — or three quiet dots while the model is still
                thinking, so the screen is never silent mid-turn. */}
            {sending ? (
              <View style={[styles.bubble, styles.bubbleAi, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <View style={styles.aiLabel}>
                  <Icon name="sparkles" size={14} color={theme.textSecondary} />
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
                    label={translateLiteral('Start cooking this recipe')}
                    variant="outline"
                    small
                    disabled={proposalBusy}
                    onPress={() => void resolveProposal(true, 'cook')}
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

        {/* The composer. The text field is a raw TextInput (not the shared `Input`,
            which is a fixed 48pt single-line box): a chat composer has to be
            multiline, grow with the message, and submit from the keyboard. The
            fixed wrapper is what made the field untappable on some devices —
            the inner input had height:'100%' inside an auto-height parent. */}
        <View
          style={[
            styles.composer,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
              marginBottom: Math.max(insets.bottom, 12) + 62,
            },
            elevation(1, theme, theme.mode),
          ]}
        >
          <View style={[styles.composerGlyph, { backgroundColor: theme.aiSoft }]}>
            <Icon name="sparkles" size={16} color={theme.ai} />
          </View>
          <TextInput
            ref={inputRef}
            value={input}
            onChangeText={setInput}
            placeholder={t('ai.askPlaceholder')}
            placeholderTextColor={theme.textSecondary}
            accessibilityLabel={t('ai.askPlaceholder')}
            multiline
            maxLength={4000}
            onContentSizeChange={(e) => {
              const h = e.nativeEvent.contentSize.height;
              setComposerHeight(Math.min(120, Math.max(44, h)));
            }}
            onKeyPress={(e) => {
              // Multi-line inputs never fire onSubmitEditing: on web Enter
              // inserts a newline into the textarea, and on native it always
              // adds a line. Without this the composer looked live but sending
              // with the keyboard did nothing at all. Enter sends; Shift+Enter
              // keeps the newline (the convention every chat composer uses).
              const native = e.nativeEvent as { key?: string; shiftKey?: boolean };
              if (native.key === 'Enter' && !native.shiftKey) {
                e.preventDefault?.();
                void send(input);
              }
            }}
            style={[
              styles.composerInput,
              { color: theme.text, height: composerHeight },
            ]}
          />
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
  messageActions: { flexDirection: 'row', gap: spacing[2], flexWrap: 'wrap', marginTop: spacing[1] },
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
  composerGlyph: {
    width: 28, height: 28, borderRadius: radius.control,
    alignItems: 'center', justifyContent: 'center',
  },
  composerInput: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    paddingTop: 12,
    paddingBottom: 12,
    paddingHorizontal: spacing[1],
    ...typeScale.body,
  },
  sendDisc: { width: 44, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
});
