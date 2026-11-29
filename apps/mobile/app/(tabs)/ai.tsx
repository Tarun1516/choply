import React, { useCallback, useState } from 'react';
import { View, ScrollView, StyleSheet, KeyboardAvoidingView, Platform, Pressable, Linking } from 'react-native';
import { router } from 'expo-router';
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
import { radius } from '@/lib/theme/tokens';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';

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
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ChoplyTopBar />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.heading}>
          <View style={{ flex: 1, gap: 8 }}>
            <AppText variant="display">Ask Choply</AppText>
            <Meta>Recipe discovery, substitutions and cooking memory</Meta>
          </View>
          <IconButton name="book-open" label="Chat history" onPress={() => router.push('/ai/history')} />
        </View>

        {history.error ? <LoadError message={history.error} onRetry={history.retry} /> : null}
        {history.loading ? <LoadingLine label="Loading conversations…" /> : null}
        {error ? <LoadError message={error} onRetry={() => setError(null)} /> : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestions}>
          {SUGGESTIONS.map((s) => <Tag key={s} label={s} onPress={() => send(s)} />)}
        </ScrollView>

        <View style={styles.chat}>
          {messages.length === 0 && !history.loading ? (
            <View style={styles.welcome}>
              <View style={[styles.aiMark, { backgroundColor: theme.aiSoft }]}>
                <Icon name="brain" size={20} color={theme.ai} />
              </View>
              <AppText variant="titleMedium">Ask about ingredients, recipes or technique</AppText>
              <Meta>Choply searches recipe sources and cites where a suggestion came from.</Meta>
            </View>
          ) : null}
          {messages.map((m) => (
            <View key={m.id} style={[styles.bubble, m.role === 'user' ? styles.user : styles.ai, {
              backgroundColor: m.role === 'user' ? theme.ink : theme.aiSoft,
              borderColor: theme.border,
            }]}>
              {m.role === 'assistant' ? <Icon name="brain" size={14} color={theme.ai} /> : null}
              <AppText style={[styles.message, { color: m.role === 'user' ? theme.onInverseSurface : theme.text }]}>{m.content}</AppText>
            </View>
          ))}
          {streaming ? (
            <View style={[styles.bubble, styles.ai, { backgroundColor: theme.aiSoft, borderColor: theme.border }]}>
              <AppText style={styles.message}>{streaming}</AppText>
            </View>
          ) : null}

          {/* FR-2.2: citation / source cards (title · site, tap opens the source) */}
          {sources.length > 0 ? (
            <View style={styles.sources}>
              <Meta>Sources</Meta>
              {sources.slice(0, 4).map((s) => (
                <Pressable key={`${s.url}-${s.title}`} onPress={() => void Linking.openURL(s.url).catch(() => undefined)} accessibilityRole="link" accessibilityLabel={`Source: ${s.title}`}>
                  <View style={[styles.sourceCard, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                    <Icon name="link" size={14} color={theme.ai} />
                    <View style={{ flex: 1 }}>
                      <AppText variant="caption" numberOfLines={1} style={{ color: theme.text }}>{s.title}</AppText>
                      <Meta>{s.site}</Meta>
                    </View>
                  </View>
                </Pressable>
              ))}
            </View>
          ) : null}

          {/* FR-2.3: proposal card — Add to your recipe list? / No thanks */}
          {proposal ? (
            <View style={[styles.proposal, { borderColor: theme.border, backgroundColor: theme.surface }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="sparkles" size={16} color={theme.ai} />
                <AppText variant="titleMedium" style={{ flex: 1 }} numberOfLines={2}>
                  {proposal.recipe?.title ?? 'Recipe proposal'}
                </AppText>
              </View>
              {proposal.recipe?.summary ? <AppText variant="body" tone="secondary" numberOfLines={3}>{proposal.recipe.summary}</AppText> : null}
              {proposal.aiCreated ? <Meta>AI-created — no web source found</Meta> : null}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                <Button label="Add to recipes" variant="ai" small loading={proposalBusy} onPress={() => { void resolveProposal(true); }} />
                <Button label="No thanks" variant="quiet" small disabled={proposalBusy} onPress={() => { void resolveProposal(false); }} />
              </View>
            </View>
          ) : null}
        </View>

        <View style={styles.composer}>
          <Input
            placeholder="Ask about recipes or ingredients"
            value={input}
            onChangeText={setInput}
            onSubmitEditing={() => send(input)}
            returnKeyType="send"
            accessibilityLabel="Message Choply"
            icon={<Icon name="brain" size={18} color={theme.ai} />}
          />
          <Button label={sending ? 'Sending' : 'Send'} variant="ai" small loading={sending} onPress={() => send(input)} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 110, gap: 20 },
  heading: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  suggestions: { gap: 8, paddingRight: 4 },
  chat: { gap: 12 },
  welcome: { gap: 8, paddingVertical: 24, alignItems: 'flex-start' },
  aiMark: { width: 40, height: 40, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  bubble: { maxWidth: '86%', padding: 14, borderRadius: radius.card, borderWidth: 1, gap: 8 },
  user: { alignSelf: 'flex-end', borderWidth: 0 },
  ai: { alignSelf: 'flex-start' },
  message: { fontSize: 15, lineHeight: 22 },
  sources: { gap: 8, alignSelf: 'flex-start', maxWidth: '86%' },
  sourceCard: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: radius.md, borderWidth: 1 },
  proposal: { padding: 14, borderRadius: radius.card, borderWidth: 1, gap: 8, alignSelf: 'stretch' },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
