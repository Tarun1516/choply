// Discovery chat (FR-2.1..2.6): SSE streaming, SourceCards, ProposalCards.
// Contract: POST /ai/chats/:id/messages → text/event-stream {token,sources,proposal,error,done}
//
// "Paper & Ink": the two speakers are told apart by MATERIAL, not hue — the
// assistant is a white plate with a hairline, the cook is a block of ink with
// paper type. Each keeps one squared corner as its tail. The only filled
// control is the send disc; everything else is rule or quiet.
//
// The header is the shared <UneatsTopBar /> — the same bar every other pushed
// screen wears, back plate included — and it is rendered once, above the body,
// so loading, empty, streaming and error states all keep a working way out of
// the screen. <Screen topInset={false}> is required: the bar pads the status
// bar itself, and padding twice pushes the page ~47pt down (see
// __tests__/chrome.test.ts).
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, TextInput, FlatList, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import { IconButton, Meta, Screen } from '@/components/ui';
import { api } from '@/lib/client';
import { sendChatMessage } from '@/lib/endpoints';
import { readChatStream, type ChatProposal, type ChatSourceCard } from '@/lib/chatStream';
import { t, translateLiteral } from '@/lib/i18n';

import CitationChip from './CitationChip';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale, fontFamily } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sourceCards?: ChatSourceCard[];
  proposal?: Proposal;
}
interface Proposal extends ChatProposal {
  recipe: { title: string; summary?: string };
  citations: ChatSourceCard[];
}

/** The floating dock occupies `insets.bottom + 62` at the bottom of every app
 *  route. <Screen scroll={false}> no longer adds a dock spacer (it used to push
 *  a flex:1 body under the dock), so the composer owns the full clearance. */
function dockRemainder(insetBottom: number): number {
  return Math.max(insetBottom, 12) + 62;
}

export default function ChatScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { id, seedAsk, contextRecipeId } = useLocalSearchParams<{
    id: string;
    seedAsk?: string;
    contextRecipeId?: string;
  }>();

  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  // The answer as it arrives. Without this the screen stayed silent until the
  // whole turn was done, which read as "the AI never replied".
  const [streaming, setStreaming] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  // A failed turn, kept so the cook can retry it instead of retyping.
  const [sendError, setSendError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  // FR-2.3: the proposal card offers variants ("make it vegan").
  const [variantOpen, setVariantOpen] = useState(false);
  const [variantText, setVariantText] = useState('');
  const [variantBusy, setVariantBusy] = useState(false);
  const [variantPending, setVariantPending] = useState<string | null>(null);

  const listRef = useRef<FlatList<Msg>>(null);
  const seedSentRef = useRef(false);
  // Sources/proposal arrive as their own frames; a ref survives the async
  // stream callback so the committed bubble keeps its citations.
  const sourcesRef = useRef<ChatSourceCard[]>([]);
  const lastAskRef = useRef<{ text: string; ctxRecipeId?: string } | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get<{ data: Msg[] }>(`/ai/chats/${id}/messages`);
      setMsgs(res.data);
      setLoadError(null);
      // FR-2.4: restore the most recent proposal card on reload.
      const restored = [...res.data].reverse().find((m) => m.proposal)?.proposal;
      if (restored) setProposal((current) => current ?? restored);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : t('common.loadFailed'));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const sendText = useCallback(
    async (raw: string, ctxRecipeId?: string) => {
      if (!id || !raw.trim() || busy) return;
      const text = raw.trim();
      lastAskRef.current = { text, ctxRecipeId };
      setBusy(true);
      setSendError(null);
      setStreaming('');
      setProposal(null);
      setVariantOpen(false);
      sourcesRef.current = [];
      const optimistic: Msg = { id: `tmp-${Date.now()}`, role: 'user', content: text };
      setMsgs((m) => [...m, optimistic]);
      // docs/12 "AI retention" tile measures D30 from this event; it is
      // consent-gated in lib/analytics.
      track(ANALYTICS_EVENTS.discoveryMessage, { chat_id: id });

      try {
        const res = await sendChatMessage(id, text, ctxRecipeId);
        const result = await readChatStream(res, {
          onToken: setStreaming,
          onSources: (cards) => {
            sourcesRef.current = cards;
          },
          onProposal: (p) => {
            setProposal(p as Proposal);
            // F2 funnel: a proposal that is never shown cannot be added.
            track(ANALYTICS_EVENTS.proposalShown, { chat_id: id });
          },
        });

        // Commit whatever came back — including a partial answer cut off by a
        // provider failure. Losing streamed text was the old bug.
        if (result.text.trim()) {
          setMsgs((m) => [
            ...m,
            {
              id: result.messageId ?? `a-${Date.now()}`,
              role: 'assistant',
              content: result.text,
              sourceCards: sourcesRef.current.length ? sourcesRef.current : undefined,
            },
          ]);
        }
        if (result.error) {
          setSendError(result.error);
        } else if (!result.text.trim()) {
          // Neither text nor a reason: never a silent no-op.
          setSendError(t('ai.replyEmpty'));
        }
      } catch (e) {
        setSendError(e instanceof Error ? e.message : t('errors.unknown'));
        // The turn never reached the server, so the optimistic bubble is a lie.
        setMsgs((m) => m.filter((x) => x.id !== optimistic.id));
      } finally {
        setStreaming('');
        setBusy(false);
      }
    },
    [id, busy],
  );

  const send = useCallback(() => {
    const text = input.trim();
    if (!text) return;
    setInput('');
    void sendText(text);
  }, [input, sendText]);

  // FR-2.6: arriving from "Find similar" auto-sends the seeded ask once.
  useEffect(() => {
    if (seedAsk && !seedSentRef.current && !busy) {
      seedSentRef.current = true;
      void sendText(seedAsk, contextRecipeId);
    }
  }, [seedAsk, contextRecipeId, busy, sendText]);

  const retry = useCallback(() => {
    const last = lastAskRef.current;
    if (!last) return;
    void sendText(last.text, last.ctxRecipeId);
  }, [sendText]);

  // Accepting a proposal is the first half of the agentic loop; the second
  // half is acting on it. `then` decides where the cook lands: the recipe in
  // the library, or straight into a Cooking Partner session with it.
  const acceptProposal = useCallback(async (then: 'library' | 'cook' = 'library') => {
    if (!proposal) return;
    try {
      const res = await api.post<{ recipeId: string }>(`/ai/proposals/${proposal.id}/accept`, {});
      track(ANALYTICS_EVENTS.proposalAdded, { recipe_id: res.recipeId });
      setProposal(null);
      if (then === 'cook') {
        router.push({ pathname: '/partner/setup', params: { recipeId: res.recipeId } } as never);
      } else {
        router.push(`/recipe/${res.recipeId}` as never);
      }
    } catch (e) {
      setSendError(e instanceof Error ? e.message : t('errors.unknown'));
    }
  }, [proposal]);

  const requestVariant = useCallback(async () => {
    const instruction = variantText.trim();
    if (!proposal || !instruction) return;
    setVariantBusy(true);
    try {
      const res = await api.post<{ proposalId: string; parentId: string }>(
        `/ai/proposals/${proposal.id}/variants`,
        { instruction },
      );
      setVariantPending(res.proposalId);
      setVariantText('');
      setVariantOpen(false);
    } catch (e) {
      setSendError(e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setVariantBusy(false);
    }
  }, [proposal, variantText]);

  const dismissProposal = useCallback(async () => {
    if (!proposal) return;
    const id = proposal.id;
    setProposal(null);
    try {
      await api.post(`/ai/proposals/${id}/decline`, {});
    } catch {
      /* discard is best-effort; the card is already dismissed */
    }
  }, [proposal]);

  const sendDisabled = busy || !input.trim();

  // The newest assistant turn is the one the cook can turn into a recipe.
  const lastAssistantId = [...msgs].reverse().find((m) => m.role === 'assistant')?.id;

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen topInset={false} scroll={false} contentStyle={styles.page}>
      <UneatsTopBar />

      <View style={styles.titleRow}>
        <View style={styles.titleCopy}>
          <AppText variant="display">{t('ai.askUneats')}</AppText>
          <Meta>{t('ai.chatSubtitle')}</Meta>
        </View>
        <IconButton
          name="book-open"
          label={t('ai.chatHistory')}
          onPress={() => router.push('/ai/history')}
        />
      </View>

      {loadError ? (
        <View style={[styles.banner, { backgroundColor: theme.errorSoft, borderColor: theme.error }]}>
          <Icon name="triangle-alert" size={18} color={theme.error} />
          <AppText style={[typeScale.caption, styles.bannerCopy, { color: theme.text }]}>{loadError}</AppText>
          <Button label={t('common.retry')} variant="outline" small hitSlop={4} onPress={() => void load()} />
        </View>
      ) : null}

      {sendError ? (
        <View style={[styles.banner, { backgroundColor: theme.errorSoft, borderColor: theme.error }]}>
          <Icon name="triangle-alert" size={18} color={theme.error} />
          <View style={styles.bannerCopy}>
            <AppText style={[typeScale.captionStrong, { color: theme.text }]}>{t('ai.replyFailed')}</AppText>
            <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{sendError}</AppText>
          </View>
          <Button
            label={t('common.retry')}
            variant="outline"
            small
            hitSlop={4}
            disabled={busy}
            onPress={retry}
          />
        </View>
      ) : null}

      <FlatList
        ref={listRef}
        style={styles.listWrap}
        contentContainerStyle={styles.list}
        data={msgs}
        keyExtractor={(m) => m.id}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        renderItem={({ item, index }) => {
          const mine = item.role === 'user';
          return (
            <Reveal index={Math.min(index, 8)} distance={6}>
              <View
                style={[
                  styles.bubble,
                  mine ? styles.bubbleUser : styles.bubbleAi,
                  mine
                    ? { backgroundColor: theme.ink, borderColor: theme.ink }
                    : { backgroundColor: theme.surface, borderColor: theme.border },
                  !mine ? elevation(1, theme, theme.mode) : null,
                ]}
              >
                {!mine ? (
                  <View style={styles.aiLabel}>
                    <Icon name="ask-uneats" size={14} color={theme.textSecondary} />
                    <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>Uneats</AppText>
                  </View>
                ) : null}
                <AppText style={[typeScale.body, { color: mine ? theme.onInverseSurface : theme.text }]}>
                  {item.content}
                </AppText>
                {item.sourceCards?.length
                  ? item.sourceCards.slice(0, 3).map((s) => <CitationChip key={s.url} citation={s} />)
                  : null}
                {/* Act on the answer, not just read it: the cook can have the
                    agent turn this reply into a structured recipe. The
                    extraction runs in this same chat, so the answer becomes a
                    proposal card with Add / Start cooking on it. */}
                {!mine && item.id === lastAssistantId ? (
                  <View style={styles.messageActions}>
                    <Button
                      label={translateLiteral('Save this recipe')}
                      variant="outline"
                      small
                      hitSlop={4}
                      disabled={busy}
                      onPress={() => {
                        void sendText(
                          `EXTRACT_RECIPE: Extract this recipe into ingredients and steps.\n\n${item.content}`,
                        );
                      }}
                    />
                  </View>
                ) : null}
              </View>
            </Reveal>
          );
        }}
        ListEmptyComponent={
          busy ? null : <EmptyState image={Illustrations.aiChatEmpty} title={t('ai.emptyChatHint')} body={t('ai.emptyChatBody')} />
        }
      />

      {/* The live answer. While the model is still thinking this is a bubble
          with three dots, so the screen is never silent mid-turn. */}
      {busy ? (
        <View style={styles.streamWrap}>
          <View style={[styles.bubble, styles.bubbleAi, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <View style={styles.aiLabel}>
              <Icon name="ask-uneats" size={14} color={theme.textSecondary} />
              <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>Uneats</AppText>
            </View>
            {streaming ? (
              <AppText style={[typeScale.body, { color: theme.text }]}>{streaming}</AppText>
            ) : (
              <View style={styles.dots} accessibilityRole="progressbar" accessibilityLabel={t('ai.thinking')}>
                <ActivityDots color={theme.textSecondary} />
              </View>
            )}
          </View>
        </View>
      ) : null}

      {proposal ? (
        <View
          style={[
            styles.proposal,
            { backgroundColor: theme.surface, borderColor: theme.border },
            elevation(2, theme, theme.mode),
          ]}
        >
          <View style={styles.proposalHead}>
            <View style={[styles.proposalGlyph, { backgroundColor: theme.surfaceMuted }]}>
              <Icon name="cooking-pot" size={18} color={theme.text} />
            </View>
            <AppText style={[typeScale.titleMedium, styles.proposalTitle, { color: theme.text }]} numberOfLines={2}>
              {proposal.recipe.title}
            </AppText>
          </View>
          {proposal.aiCreated ? (
            <View style={styles.tagRow}>
              <Icon name="info" size={14} color={theme.textSecondary} />
              <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{t('ai.proposal.aiCreated')}</AppText>
            </View>
          ) : null}
          {proposal.personalized ? (
            <View style={styles.tagRow}>
              <Icon name="ask-uneats" size={14} color={theme.textSecondary} />
              <AppText style={[typeScale.caption, styles.proposalTitle, { color: theme.textSecondary }]}>
                {t('ai.proposal.whySuggested')}
              </AppText>
            </View>
          ) : null}
          {(proposal.reasons ?? []).slice(0, 3).map((reason) => (
            <AppText key={reason} style={[typeScale.caption, { color: theme.textSecondary }]}>{reason}</AppText>
          ))}
          {(proposal.citations ?? []).slice(0, 3).map((c) => <CitationChip key={c.url} citation={c} />)}
          <View style={styles.proposalActions}>
            <Button label={t('ai.proposal.add')} variant="support" small hitSlop={4} onPress={() => void acceptProposal('library')} />
            {/* Act on it, don't just file it: the same proposal can open a
                Cooking Partner session straight away. */}
            <Button
              label={translateLiteral('Start cooking this recipe')}
              variant="outline"
              small
              hitSlop={4}
              onPress={() => void acceptProposal('cook')}
            />
            <Button
              label={t('ai.proposal.dismiss')}
              accessibilityLabel={t('ai.dismissProposal')}
              variant="quiet"
              small
              hitSlop={4}
              onPress={() => void dismissProposal()}
            />
            <Button
              label={t('ai.proposal.variant')}
              variant="outline"
              small
              hitSlop={4}
              onPress={() => setVariantOpen((v) => !v)}
            />
          </View>
          {variantPending ? (
            <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>
              {t('ai.proposal.variantPending')}
            </AppText>
          ) : null}
          {variantOpen ? (
            <View style={styles.variantRow}>
              <TextInput
                value={variantText}
                onChangeText={setVariantText}
                placeholder={t('ai.proposal.variantPlaceholder')}
                placeholderTextColor={theme.textSecondary}
                accessibilityLabel={t('ai.proposal.variantPlaceholder')}
                style={[{ fontFamily: fontFamily.system }, [styles.field, { borderColor: theme.border, backgroundColor: theme.surfaceMuted, color: theme.text }]]}
                onSubmitEditing={() => void requestVariant()}
              />
              <Button
                label={t('ai.proposal.variantSubmit')}
                variant="support"
                small
                hitSlop={4}
                loading={variantBusy}
                disabled={variantBusy || !variantText.trim()}
                onPress={() => void requestVariant()}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      <View
        style={[
          styles.composer,
          {
            borderTopColor: theme.border,
            backgroundColor: theme.surface,
            paddingBottom: dockRemainder(insets.bottom) + spacing[3],
          },
        ]}
      >
        <TextInput
          aria-label={t('ai.askUneats')}
          value={input}
          onChangeText={setInput}
          placeholder={t('ai.askPlaceholder')}
          placeholderTextColor={theme.textSecondary}
          style={[{ fontFamily: fontFamily.system }, [
            styles.field,
            styles.composerField,
            { borderColor: theme.border, backgroundColor: theme.surfaceMuted, color: theme.text },
          ]]}
          onSubmitEditing={send}
          returnKeyType="send"
          editable={!busy}
        />
        {/* The one filled control on this screen. */}
        <MotionPressable
          onPress={() => {
            haptics.impact();
            send();
          }}
          disabled={sendDisabled}
          accessibilityRole="button"
          accessibilityLabel={t('ai.sendMessage')}
          accessibilityHint={t('ai.sendMessageHint')}
          accessibilityState={{ disabled: sendDisabled, busy }}
          style={[styles.sendDisc, { backgroundColor: theme.ink, opacity: sendDisabled ? 0.45 : 1 }]}
        >
          <Icon name="arrow-up" size={20} color={theme.onInverseSurface} />
        </MotionPressable>
      </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}

/** Three dots that pulse while the assistant is thinking. */
function ActivityDots({ color }: { color: string }) {
  return (
    <View style={styles.dotsRow}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={[styles.dot, { backgroundColor: color, opacity: i === 1 ? 0.5 : 0.25 }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // The keyboard wrapper owns the wash so the rounded edges of the page are not
  // visible while the keyboard slides the composer up.
  root: { flex: 1 },
  // Screen supplies the wash; the chat owns its own gutters so the list can run
  // edge to edge under the bubbles.
  page: { flex: 1, gap: 0, paddingHorizontal: 0 },
  titleRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[4], paddingBottom: spacing[2],
  },
  titleCopy: { flex: 1, gap: spacing[1] },
  banner: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    marginHorizontal: spacing[4], marginBottom: spacing[2],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  bannerCopy: { flex: 1, gap: spacing[1] },
  listWrap: { flex: 1 },
  list: {
    paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[4], gap: spacing[3],
  },
  // One squared (top) corner per side is the tail — it tells the eye who is
  // speaking without an avatar column.
  bubble: {
    maxWidth: '88%', padding: spacing[4],
    borderRadius: radius.card, borderWidth: 1, gap: spacing[2],
  },
  bubbleUser: { alignSelf: 'flex-end', borderTopRightRadius: 0 },
  bubbleAi: { alignSelf: 'flex-start', borderTopLeftRadius: 0 },
  aiLabel: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  messageActions: { flexDirection: 'row', gap: spacing[2], flexWrap: 'wrap', marginTop: spacing[1] },
  dots: { paddingVertical: spacing[1] },
  dotsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  dot: { width: 7, height: 7, borderRadius: radius.pill },
  streamWrap: { paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
  proposal: {
    marginHorizontal: spacing[4], marginBottom: spacing[3], padding: spacing[4],
    borderRadius: radius.card, borderWidth: 1, gap: spacing[3],
  },
  proposalHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  proposalGlyph: { width: 32, height: 32, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  proposalTitle: { flex: 1 },
  proposalActions: { flexDirection: 'row', gap: spacing[2], flexWrap: 'wrap' },
  tagRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[1] },
  variantRow: { flexDirection: 'row', gap: spacing[2], alignItems: 'center' },
  field: {
    flex: 1, minHeight: 44,
    borderRadius: radius.control, borderWidth: 1,
    paddingHorizontal: spacing[4], paddingVertical: spacing[2],
  },
  composer: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingHorizontal: spacing[3], paddingTop: spacing[3], borderTopWidth: 1,
  },
  composerField: { minHeight: 48 },
  sendDisc: {
    width: 44, height: 44, borderRadius: radius.pill,
    alignItems: 'center', justifyContent: 'center',
  },
});
