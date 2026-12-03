// Discovery chat (FR-2.1..2.6): SSE streaming, SourceCards, ProposalCards.
// Contract: POST /ai/chats/:id/messages → text/event-stream {token,sources,proposal,done}
//
// "Paper & Ink": the two speakers are told apart by MATERIAL, not hue — the
// assistant is a white plate with a hairline, the cook is a block of ink with
// paper type. Each keeps one squared corner as its tail. The only filled
// control is the send disc; everything else is rule or quiet.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, TextInput, FlatList, ActivityIndicator, Alert, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import { useLocalSearchParams } from 'expo-router';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import CitationChip from './CitationChip';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation, gradientDirections, gradients } from '@/lib/theme/surfaces';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';

interface Msg { id: string; role: 'user' | 'assistant'; content: string; sourceCards?: { title: string; site: string; url: string }[]; proposalId?: string; proposal?: Proposal }
interface Proposal { id: string; recipe: { title: string; summary?: string }; citations: { title: string; site: string; url: string }[]; aiCreated?: boolean; personalized?: boolean; reasons?: string[] }

export default function ChatScreen() {
  const theme = useTheme();
  const { id, seedAsk, contextRecipeId } = useLocalSearchParams<{ id: string; seedAsk?: string; contextRecipeId?: string }>();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  // FR-2.3: the proposal card offers variants ("make it vegan"). The server
  // route POST /ai/proposals/:id/variants existed with zero callers, so the
  // whole refine loop was unreachable from the app.
  const [variantOpen, setVariantOpen] = useState(false);
  const [variantText, setVariantText] = useState('');
  const [variantBusy, setVariantBusy] = useState(false);
  // The last variant we asked for, so the SSE stream can show it arriving.
  const [variantPending, setVariantPending] = useState<string | null>(null);
  const listRef = useRef<FlatList>(null);
  const seedSentRef = useRef(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get<{ data: Msg[] }>(`/ai/chats/${id}/messages`);
      setMsgs(res.data);
      // FR-2.4: restore the most recent proposal card on reload. The server
      // now returns proposals with their messages; without this the add /
      // refine controls vanished after leaving the chat.
      const restored = [...res.data].reverse().find((m) => m.proposal)?.proposal;
      if (restored) setProposal((current) => current ?? restored);
    } catch { /* ignore */ }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  const sendText = useCallback(async (raw: string, ctxRecipeId?: string) => {
    if (!id || !raw.trim() || busy) return;
    const text = raw.trim();
    setBusy(true);
    const optimistic: Msg = { id: `tmp-${Date.now()}`, role: 'user', content: text };
    setMsgs(m => [...m, optimistic]);
    setProposal(null);
    // docs/12 "AI retention" tile measures D30 from this event; it is
    // consent-gated in lib/analytics, so a user who has not consented is
    // dropped rather than silently attributed.
    track(ANALYTICS_EVENTS.discoveryMessage, { chat_id: id });
    try {
      // SSE: use fetch streaming; fallback to JSON if SSE not available
      const token = (api as unknown as { opts: { getToken: () => Promise<string | null>; baseUrl: string } }).opts;
      const bearer = token ? await token.getToken() : null;
      const res = await fetch(`${token?.baseUrl ?? ''}/ai/chats/${id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify({ content: text, ...(ctxRecipeId ? { contextRecipeId: ctxRecipeId } : {}) }),
      });
      const ctype = res.headers.get('content-type') ?? '';
      if (ctype.includes('text/event-stream')) {
        const reader = res.body?.getReader();
        const dec = new TextDecoder();
        let buf = '';
        let assistant = '';
        if (reader) {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            const parts = buf.split('\n\n');
            buf = parts.pop() ?? '';
            for (const part of parts) {
              const line = part.trim().replace(/^data:\s*/, '');
              if (!line) continue;
              try {
                const evt = JSON.parse(line) as { type?: string; delta?: string; sourceCards?: { title: string; site: string; url: string }[]; proposal?: Proposal; messageId?: string };
                if (evt.type === 'token' && evt.delta !== undefined) assistant += evt.delta;
                if (evt.type === 'sources' && evt.sourceCards) setMsgs(m => [...m, { id: `src-${Date.now()}`, role: 'assistant', content: '', sourceCards: evt.sourceCards }]);
                if (evt.type === 'proposal' && evt.proposal) {
                  setProposal(evt.proposal);
                  // F2 funnel: a proposal that is never shown cannot be added.
                  track(ANALYTICS_EVENTS.proposalShown, { chat_id: id });
                }
                if (evt.type === 'done') {
                  if (assistant) setMsgs(m => [...m, { id: evt.messageId ?? `a-${Date.now()}`, role: 'assistant', content: assistant }]);
                }
              } catch { /* ignore parse */ }
            }
          }
        }
      } else {
        // FR-2.1 off-topic refusal arrives as plain JSON (not SSE).
        try {
          const j = JSON.parse(await res.clone().text()) as { refused?: boolean; reply?: string };
          if (j.refused && j.reply) setMsgs(m => [...m, { id: `refusal-${Date.now()}`, role: 'assistant', content: j.reply! }]);
        } catch { /* not a refusal payload */ }
        await load();
      }
    } catch (e) {
      Alert.alert(t('ai.couldNotSend'), e instanceof Error ? e.message : t('errors.unknown'));
      // rollback optimistic
      setMsgs(m => m.filter(x => x.id !== optimistic.id));
    } finally {
      setBusy(false);
    }
  }, [id, busy, load]);

  const send = useCallback(() => {
    if (!input.trim()) return;
    const text = input.trim();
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

  const acceptProposal = useCallback(async () => {
    if (!proposal) return;
    try {
      const res = await api.post<{ recipeId: string }>(`/ai/proposals/${proposal.id}/accept`, {});
      track(ANALYTICS_EVENTS.proposalAdded, { recipe_id: res.recipeId });
      Alert.alert(t('ai.addedToLibrary'), t('ai.recipeSaved', { id: res.recipeId }));
      setProposal(null);
    } catch (e) {
      Alert.alert(t('ai.couldNotAdd'), e instanceof Error ? e.message : t('errors.unknown'));
    }
  }, [proposal]);

  // FR-2.3: ask for a variant of the current proposal. The server stores the
  // new proposal and returns its id; the refreshed card arrives over the same
  // SSE stream that carries a first proposal.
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
      Alert.alert(t('ai.variantFailed'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setVariantBusy(false);
    }
  }, [proposal, variantText]);

  // FR-2.3: dismiss persists the discard server-side so the card stays
  // recoverable from history (GET /ai/proposals?status=discarded).
  const dismissProposal = useCallback(async () => {
    if (!proposal) return;
    const id = proposal.id;
    setProposal(null);
    try {
      await api.post(`/ai/proposals/${id}/decline`, {});
    } catch { /* discard is best-effort; the card is already dismissed */ }
  }, [proposal]);

  const sendDisabled = busy || !input.trim();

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
        ref={listRef}
        style={styles.root}
        contentContainerStyle={styles.list}
        data={msgs}
        keyExtractor={m => m.id}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        renderItem={({ item, index }) => {
          const mine = item.role === 'user';
          return (
            <Reveal index={Math.min(index, 8)} distance={6}>
              <View
                style={[
                  styles.bubble,
                  mine ? styles.bubbleUser : styles.bubbleAi,
                  // Material, not hue: paper plate for the assistant, ink plate
                  // for the cook. The squared corner is the tail.
                  mine
                    ? { backgroundColor: theme.ink, borderColor: theme.ink }
                    : { backgroundColor: theme.surface, borderColor: theme.border },
                  !mine ? elevation(1, theme, theme.mode) : null,
                ]}
              >
                {!mine ? (
                  <View style={styles.aiLabel}>
                    <Icon name="sparkles" size={14} color={theme.textSecondary} />
                    <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>Choply</AppText>
                  </View>
                ) : null}
                <AppText style={[typeScale.body, { color: mine ? theme.onInverseSurface : theme.text }]}>
                  {item.content || (item.sourceCards ? t('ai.proposal.sources') : '')}
                </AppText>
                {item.sourceCards ? item.sourceCards.map((s: { title: string; site: string; url: string }) => (
                  <CitationChip key={s.url} citation={s} />
                )) : null}
              </View>
            </Reveal>
          );
        }}
        ListEmptyComponent={<EmptyState image={Illustrations.stories} title={t('ai.emptyChatHint')} />}
      />
      {proposal ? (
        <View style={[styles.proposal, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(2, theme, theme.mode)]}>
          <View style={styles.proposalHead}>
            <View style={[styles.proposalGlyph, { backgroundColor: theme.surfaceMuted }]}>
              <Icon name="sparkles" size={18} color={theme.text} />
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
              <Icon name="sparkles" size={14} color={theme.textSecondary} />
              <AppText style={[typeScale.caption, styles.proposalTitle, { color: theme.textSecondary }]}>{t('ai.proposal.whySuggested')}</AppText>
            </View>
          ) : null}
          {(proposal.reasons ?? []).slice(0, 3).map((reason) => (
            <AppText key={reason} style={[typeScale.caption, { color: theme.textSecondary }]}>{`· ${reason}`}</AppText>
          ))}
          {proposal.citations.slice(0,3).map(c => <CitationChip key={c.url} citation={c} />)}
          <View style={styles.proposalActions}>
            <Button label={t('ai.proposal.add')} variant="support" small hitSlop={4} onPress={acceptProposal} />
            <Button label={t('ai.proposal.dismiss')} accessibilityLabel={t('ai.dismissProposal')} variant="quiet" small hitSlop={4} onPress={dismissProposal} />
            {/* FR-2.3 — refine this proposal instead of only accepting or
                dropping it. */}
            <Button
              label={t('ai.proposal.variant')}
              variant="outline"
              small
              hitSlop={4}
              onPress={() => setVariantOpen((v) => !v)}
            />
          </View>
          {variantPending ? (
            <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{t('ai.proposal.variantPending')}</AppText>
          ) : null}
          {variantOpen ? (
            <View style={styles.variantRow}>
              <TextInput
                value={variantText}
                onChangeText={setVariantText}
                placeholder={t('ai.proposal.variantPlaceholder')}
                placeholderTextColor={theme.textSecondary}
                accessibilityLabel={t('ai.proposal.variantPlaceholder')}
                style={[styles.field, { borderColor: theme.border, backgroundColor: theme.surfaceMuted, color: theme.text }]}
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
      <View style={[styles.composer, { borderTopColor: theme.border, backgroundColor: theme.surface }]}>
        <TextInput
          aria-label={t('ai.askChoply')}
          value={input}
          onChangeText={setInput}
          placeholder={t('ai.askChoply')}
          placeholderTextColor={theme.textSecondary}
          style={[styles.field, styles.composerField, { borderColor: theme.border, backgroundColor: theme.surfaceMuted, color: theme.text }]}
          onSubmitEditing={send}
        />
        {/* The one filled control on this screen. */}
        <MotionPressable
          onPress={() => { haptics.impact(); send(); }}
          disabled={sendDisabled}
          accessibilityRole="button"
          accessibilityLabel={t('ai.sendMessage')}
          accessibilityHint={t('ai.sendMessageHint')}
          accessibilityState={{ disabled: sendDisabled, busy }}
          style={[styles.sendDisc, { backgroundColor: theme.ink, opacity: sendDisabled ? 0.45 : 1 }]}
        >
          {busy
            ? <ActivityIndicator color={theme.onInverseSurface} />
            : <Icon name="arrow-up" size={20} color={theme.onInverseSurface} />}
        </MotionPressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  list: { paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[4], gap: spacing[3] },
  // One squared (top) corner per side is the tail — the geometry this screen
  // already used — and it tells the eye who is speaking without an avatar.
  bubble: {
    maxWidth: '88%', padding: spacing[4],
    borderRadius: radius.card, borderWidth: 1, gap: spacing[2],
  },
  bubbleUser: { alignSelf: 'flex-end', borderTopRightRadius: 4 },
  bubbleAi: { alignSelf: 'flex-start', borderTopLeftRadius: 4 },
  aiLabel: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  proposal: {
    margin: spacing[3], padding: spacing[4],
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
    padding: spacing[3], borderTopWidth: 1,
  },
  composerField: { minHeight: 48 },
  sendDisc: {
    width: 44, height: 44, borderRadius: radius.pill,
    alignItems: 'center', justifyContent: 'center',
  },
});
