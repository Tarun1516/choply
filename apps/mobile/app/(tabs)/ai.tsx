import React, { useCallback, useState } from 'react';
import { View, ScrollView, StyleSheet, KeyboardAvoidingView, Platform, Pressable, Linking } from 'react-native';
import { router } from 'expo-router';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Tag from '@/components/Tag';
import Input from '@/components/Input';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import { Meta, IconButton } from '@/components/ui';
import { LoadError, LoadingLine } from '@/components/LoadError';
import {
  createChat, sendChatMessage, listChats, listChatMessages, acceptProposal, declineProposal,
  type DiscoveryMessage,
} from '@/lib/endpoints';
import { useEndpoint, errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { haptics } from '@/lib/haptics';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

const SUGGESTIONS = ['20-minute dinner', 'Use my expiring basil', 'Substitute eggs', 'Scale for six'];

interface SourceCard { title: string; site: string; url: string }
interface ProposalCard { id: string; recipe: { title?: string; summary?: string }; citations?: SourceCard[]; aiCreated?: boolean }

/** Read an SSE stream from the chat-send route, collecting assistant tokens,
 *  source cards and the proposal card (docs/06 §2.3 events). */
async function readChatStream(
  res: Response,
  on: { token: (text: string) => void; sources?: (cards: SourceCard[]) => void; proposal?: (p: ProposalCard) => void },
): Promise<string> {
  if (!res.ok) {
    let message = `Chat request failed (${res.status})`;
    try { const body = await res.json(); if (body?.message) message = body.message; } catch { /* non-JSON */ }
    throw new Error(message);
  }
  if (!res.body) throw new Error('No response stream from Choply');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      const line = frame.split('\n').find((l) => l.startsWith('data: '));
      if (!line) continue;
      try {
        const evt = JSON.parse(line.slice(6)) as { type?: string; delta?: string; sourceCards?: SourceCard[]; proposal?: ProposalCard };
        if (evt.type === 'token' && evt.delta) {
          full += evt.delta;
          on.token(full);
        } else if (evt.type === 'sources' && evt.sourceCards?.length) {
          on.sources?.(evt.sourceCards);
        } else if (evt.type === 'proposal' && evt.proposal) {
          on.proposal?.(evt.proposal);
        }
      } catch { /* ignore malformed frame */ }
    }
  }
  return full;
}

export default function AiScreen() {
  const theme = useTheme();
  const [chatId, setChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<DiscoveryMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [streaming, setStreaming] = useState('');
  const [error, setError] = useState<string | null>(null);
  // FR-2.2 citation cards + FR-2.3 proposal card for the current turn.
  const [sources, setSources] = useState<SourceCard[]>([]);
  const [proposal, setProposal] = useState<ProposalCard | null>(null);
  const [proposalBusy, setProposalBusy] = useState(false);

  const loadHistory = useCallback(async () => {
    const chats = await listChats();
    const first = chats.data?.[0];
    if (!first) return { id: null as string | null, messages: [] as DiscoveryMessage[] };
    const history = await listChatMessages(first.id);
    return { id: first.id, messages: (history.data ?? []) as DiscoveryMessage[] };
  }, []);
  const history = useEndpoint(loadHistory);

  React.useEffect(() => {
    if (!history.loading && history.data && !chatId) {
      setChatId(history.data.id);
      setMessages(history.data.messages);
    }
  }, [history.loading, history.data, chatId]);

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || sending) return;
    setError(null);
    setInput('');
    setSources([]);
    setProposal(null);
    const userMessage: DiscoveryMessage = {
      id: `local-${Date.now()}`, role: 'user', content, createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMessage]);
    setSending(true);
    setStreaming('');
    try {
      let activeChat = chatId;
      if (!activeChat) {
        activeChat = (await createChat()).id;
        setChatId(activeChat);
      }
      track(ANALYTICS_EVENTS.discoveryMessage);
      const res = await sendChatMessage(activeChat, content);
      const reply = await readChatStream(res, {
        token: setStreaming,
        sources: (cards) => setSources(cards),
        proposal: (p) => setProposal(p),
      });
      setMessages((prev) => [...prev, {
        id: `local-ai-${Date.now()}`, role: 'assistant', content: reply || 'No reply from Choply.',
        createdAt: new Date().toISOString(),
      }]);
      setStreaming('');
    } catch (e) {
      setError(errorMessage(e));
      setStreaming('');
    } finally {
      setSending(false);
    }
  };

  const resolveProposal = async (accept: boolean) => {
    if (!proposal || proposalBusy) return;
    setProposalBusy(true);
    try {
      if (accept) {
        track(ANALYTICS_EVENTS.proposalAdded);
        const res = await acceptProposal(proposal.id);
        setProposal(null);
        if (res?.recipeId) router.push(`/recipe/${res.recipeId}`);
      } else {
        track(ANALYTICS_EVENTS.proposalShown, { outcome: 'declined' });
        await declineProposal(proposal.id);
        setProposal(null);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProposalBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ChoplyTopBar showBack={false} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Reveal>
          <View style={styles.heading}>
            <View style={{ flex: 1, gap: spacing[2] }}>
              <View style={styles.titleRow}>
                <AppText variant="display">Ask Choply</AppText>
                <View style={[styles.aiBadge, { backgroundColor: theme.aiSoft }]}>
                  <Icon name="sparkles" size={14} color={theme.ai} />
                </View>
              </View>
              <Meta>Recipe discovery, substitutions and cooking memory</Meta>
            </View>
            <IconButton name="book-open" label="Chat history" onPress={() => router.push('/ai/history')} />
          </View>
        </Reveal>

        {history.error ? <LoadError message={history.error} onRetry={history.retry} /> : null}
        {history.loading ? <LoadingLine label="Loading conversations…" /> : null}
        {error ? <LoadError message={error} onRetry={() => setError(null)} /> : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestions}>
          {SUGGESTIONS.map((s) => <Tag key={s} label={s} onPress={() => { haptics.selection(); void send(s); }} />)}
        </ScrollView>

        <View style={styles.chat}>
          {messages.length === 0 && !history.loading ? (
            <Reveal index={1}>
              <View style={styles.welcome}>
                <View style={styles.markWrap}>
                  <View pointerEvents="none" style={[styles.halo, { backgroundColor: theme.aiSoft }]} />
                  <View style={[styles.aiMark, { backgroundColor: theme.ink }]}>
                    <Icon name="sparkles" size={24} color={theme.onInverseSurface} />
                  </View>
                </View>
                <AppText style={[typeScale.subtitle, { color: theme.text, textAlign: 'center' }]}>
                  Ask about ingredients, recipes or technique
                </AppText>
                <AppText style={[typeScale.caption, { color: theme.textSecondary, textAlign: 'center', maxWidth: 280 }]}>
                  Choply searches recipe sources and cites where a suggestion came from.
                </AppText>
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
                      borderColor: mine ? 'transparent' : theme.border,
                    },
                    !mine && elevation(1, theme, theme.mode),
                  ]}
                >
                  {!mine ? (
                    <View style={styles.aiLabel}>
                      <Icon name="sparkles" size={14} color={theme.ai} />
                      <AppText style={[typeScale.caption, styles.aiLabelText, { color: theme.ai }]}>Choply</AppText>
                    </View>
                  ) : null}
                  <AppText style={[styles.message, { color: mine ? theme.onInverseSurface : theme.text }]}>
                    {m.content}
                  </AppText>
                </View>
              </Reveal>
            );
          })}

          {/* While the model is thinking there is no text yet — three dots say
              "working" far better than an empty bubble. */}
          {sending && !streaming ? <TypingDots color={theme.ai} background={theme.surface} border={theme.border} /> : null}
          {streaming ? (
            <View style={[styles.bubble, styles.bubbleAi, { backgroundColor: theme.surface, borderColor: theme.ai }]}>
              <View style={styles.aiLabel}>
                <Icon name="sparkles" size={14} color={theme.ai} />
                <AppText style={[typeScale.caption, styles.aiLabelText, { color: theme.ai }]}>Choply</AppText>
              </View>
              <AppText style={[styles.message, { color: theme.text }]}>{streaming}</AppText>
            </View>
          ) : null}

          {/* FR-2.2: citation / source cards (title · site, tap opens the source) */}
          {sources.length > 0 ? (
            <View style={styles.sources}>
              <AppText style={[typeScale.overline, styles.sourcesLabel, { color: theme.textSecondary }]}>Sources</AppText>
              {sources.slice(0, 4).map((s) => (
                <Pressable
                  key={`${s.url}-${s.title}`}
                  onPress={() => void Linking.openURL(s.url).catch(() => undefined)}
                  accessibilityRole="link"
                  accessibilityLabel={`Source: ${s.title}`}
                >
                  <View style={[styles.sourceCard, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                    <View style={[styles.sourceGlyph, { backgroundColor: theme.aiSoft }]}>
                      <Icon name="link" size={14} color={theme.ai} />
                    </View>
                    <View style={{ flex: 1, gap: 1 }}>
                      <AppText style={[typeScale.captionStrong, { color: theme.text }]} numberOfLines={1}>{s.title}</AppText>
                      <Meta>{s.site}</Meta>
                    </View>
                    <Icon name="arrow-up-right" size={14} color={theme.textSecondary} />
                  </View>
                </Pressable>
              ))}
            </View>
          ) : null}

          {/* FR-2.3: proposal card — Add to your recipe list? / No thanks */}
          {proposal ? (
            <View style={[styles.proposal, { borderColor: theme.ai, backgroundColor: theme.surface }, elevation(2, theme, theme.mode)]}>
              <View style={styles.proposalHead}>
                <View style={[styles.sourceGlyph, { backgroundColor: theme.aiSoft }]}>
                  <Icon name="sparkles" size={16} color={theme.ai} />
                </View>
                <AppText style={[typeScale.titleMedium, { flex: 1, color: theme.text }]} numberOfLines={2}>
                  {proposal.recipe?.title ?? 'Recipe proposal'}
                </AppText>
              </View>
              {proposal.recipe?.summary ? (
                <AppText style={[typeScale.body, { color: theme.textSecondary }]} numberOfLines={3}>
                  {proposal.recipe.summary}
                </AppText>
              ) : null}
              {proposal.aiCreated ? <Meta>AI-created — no web source found</Meta> : null}
              <View style={styles.proposalActions}>
                <Button
                  label="Add to recipes"
                  variant="ai"
                  small
                  loading={proposalBusy}
                  onPress={() => { void resolveProposal(true); }}
                />
                <Button
                  label="No thanks"
                  variant="quiet"
                  small
                  disabled={proposalBusy}
                  onPress={() => { void resolveProposal(false); }}
                />
              </View>
            </View>
          ) : null}
        </View>

        {/* The composer: a shell with the input inside and a round send disc,
            so the primary action reads as one object rather than a row of two. */}
        <View style={[styles.composer, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(1, theme, theme.mode)]}>
          <View style={{ flex: 1 }}>
            <Input
              placeholder="Ask about recipes or ingredients"
              value={input}
              onChangeText={setInput}
              onSubmitEditing={() => void send(input)}
              returnKeyType="send"
              accessibilityLabel="Message Choply"
              icon={<Icon name="brain" size={18} color={theme.ai} />}
            />
          </View>
          <MotionPressable
            onPress={() => { haptics.impact(); void send(input); }}
            disabled={sending || !input.trim()}
            accessibilityRole="button"
            accessibilityLabel={sending ? 'Sending' : 'Send'}
            accessibilityState={{ disabled: sending || !input.trim() }}
            style={[
              styles.sendDisc,
              { backgroundColor: theme.ink, opacity: sending || !input.trim() ? 0.45 : 1 },
            ]}
          >
            <Icon name="arrow-up" size={20} color={theme.onInverseSurface} />
          </MotionPressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Three dots that pulse while the assistant is thinking. */
function TypingDots({ color, background, border }: { color: string; background: string; border: string }) {
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(0);

  React.useEffect(() => {
    if (reduceMotion) return;
    progress.set(
      withRepeat(
        withSequence(withTiming(1, { duration: 600 }), withTiming(0, { duration: 600 })),
        -1,
        false,
      ),
    );
  }, [progress, reduceMotion]);

  return (
    <View
      style={[styles.bubble, styles.bubbleAi, styles.dotsBubble, { backgroundColor: background, borderColor: border }]}
      accessibilityRole="progressbar"
      accessibilityLabel="Choply is thinking"
    >
      {[0, 1, 2].map((i) => (
        <Dot key={i} index={i} progress={progress} color={color} />
      ))}
    </View>
  );
}

function Dot({
  index,
  progress,
  color,
}: {
  index: number;
  progress: ReturnType<typeof useSharedValue<number>>;
  color: string;
}) {
  const style = useAnimatedStyle(() => {
    // The three dots light up in sequence, each offset by a third of the cycle.
    const phase = (progress.get() + index / 3) % 1;
    return { opacity: phase > 0.5 ? 1 : 0.35, transform: [{ translateY: phase > 0.5 ? -1 : 0 }] };
  });
  return <Animated.View style={[styles.dot, { backgroundColor: color }, style]} />;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: 130, gap: spacing[5] },
  heading: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  aiBadge: { width: 28, height: 28, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  suggestions: { gap: spacing[2], paddingRight: spacing[1] },
  chat: { gap: spacing[3] },
  welcome: { gap: spacing[3], paddingVertical: spacing[6], alignItems: 'center' },
  markWrap: { alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: 136, height: 136, borderRadius: radius.pill },
  aiMark: { width: 60, height: 60, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  bubble: { maxWidth: '88%', padding: spacing[4], borderRadius: radius.card, borderWidth: 1, gap: spacing[2] },
  // One squared corner on each side is what tells the eye who is speaking
  // without needing an avatar column.
  bubbleUser: { alignSelf: 'flex-end', borderBottomRightRadius: 6 },
  bubbleAi: { alignSelf: 'flex-start', borderBottomLeftRadius: 6 },
  aiLabel: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  aiLabelText: { fontWeight: '600' },
  message: { fontSize: 15, lineHeight: 22 },
  dotsBubble: { flexDirection: 'row', gap: 5, paddingVertical: spacing[3], paddingHorizontal: spacing[4] },
  dot: { width: 7, height: 7, borderRadius: 4 },
  sources: { gap: spacing[2], alignSelf: 'flex-start', maxWidth: '88%', width: '88%' },
  sourcesLabel: { textTransform: 'uppercase', letterSpacing: 0.8, fontWeight: '600' },
  sourceCard: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], padding: spacing[3], borderRadius: radius.control, borderWidth: 1, minHeight: 48 },
  sourceGlyph: { width: 30, height: 30, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  proposal: { padding: spacing[4], borderRadius: radius.card, borderWidth: 1, gap: spacing[3], alignSelf: 'stretch' },
  proposalHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  proposalActions: { flexDirection: 'row', gap: spacing[2], marginTop: spacing[1] },
  composer: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingLeft: spacing[1], paddingRight: spacing[1], paddingVertical: spacing[1],
    borderRadius: radius.card, borderWidth: 1,
  },
  sendDisc: { width: 44, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
});
