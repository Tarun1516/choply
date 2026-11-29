// Discovery chat (FR-2.1..2.6): SSE streaming, SourceCards, ProposalCards.
// Contract: POST /ai/chats/:id/messages → text/event-stream {token,sources,proposal,done}
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, TextInput, Pressable, FlatList, ActivityIndicator, Alert } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import Icon from '@/components/Icon';
import { useLocalSearchParams } from 'expo-router';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import CitationChip from './CitationChip';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

interface Msg { id: string; role: 'user' | 'assistant'; content: string; sourceCards?: { title: string; site: string; url: string }[]; proposalId?: string }
interface Proposal { id: string; recipe: { title: string; summary?: string }; citations: { title: string; site: string; url: string }[]; aiCreated?: boolean; personalized?: boolean }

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

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <FlatList
        ref={listRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        data={msgs}
        keyExtractor={m => m.id}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        renderItem={({ item }) => (
          <View style={{ alignSelf: item.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '86%', padding: 12, borderRadius: 16, backgroundColor: item.role==='user' ? theme.primary : theme.aiSoft, borderTopRightRadius: item.role==='user'?4:16, borderTopLeftRadius: item.role==='assistant'?4:16 }}>
            <AppText style={{ color: item.role==='user'?theme.onPrimary:theme.text }}>{item.content || (item.sourceCards ? t('ai.proposal.sources') : '')}</AppText>
            {item.sourceCards ? item.sourceCards.map((s: { title: string; site: string; url: string }) => (
              <CitationChip key={s.url} citation={s} />
            )) : null}
          </View>
        )}
        ListEmptyComponent={<EmptyState image={Illustrations.stories} title={t('ai.emptyChatHint')} />}
      />
      {proposal ? (
        <View style={{ margin: 12, padding: 12, borderRadius: 16, backgroundColor: theme.surface, borderWidth:1, borderColor:theme.border, gap: 8 }}>
          <AppText style={{ ...typeScale.bodyLarge, fontWeight: '700' }}>{proposal.recipe.title}</AppText>
          {proposal.aiCreated ? <AppText style={{ color:theme.warningText, ...typeScale.caption }}>{t('ai.proposal.aiCreated')}</AppText> : null}
          {proposal.personalized ? <AppText style={{ color:theme.ai, ...typeScale.caption }}>{t('ai.proposal.whySuggested')}</AppText> : null}
          {proposal.citations.slice(0,3).map(c => <CitationChip key={c.url} citation={c} />)}
          <View style={{ flexDirection:'row', gap:8 }}>
            <Pressable onPress={acceptProposal} accessibilityRole="button" accessibilityLabel={t('ai.proposal.add')} style={{ flex:1, padding:12, borderRadius:999, alignItems:'center', backgroundColor:theme.ai }}>
              <AppText style={{ color: theme.onAi, fontWeight:'600' }}>{t('ai.proposal.add')}</AppText>
            </Pressable>
            <Pressable onPress={dismissProposal} accessibilityRole="button" accessibilityLabel={t('ai.dismissProposal')} style={{ padding:12, borderRadius:999, paddingHorizontal:16, backgroundColor:theme.surfaceMuted }}>
              <AppText style={{ color:theme.textSecondary, fontWeight:'600' }}>{t('ai.proposal.dismiss')}</AppText>
            </Pressable>
            {/* FR-2.3 — refine this proposal instead of only accepting or
                dropping it. */}
            <Pressable
              onPress={() => setVariantOpen((v) => !v)}
              accessibilityRole="button"
              accessibilityLabel={t('ai.proposal.variant')}
              style={{ padding:12, borderRadius:999, paddingHorizontal:16, backgroundColor:theme.aiSoft }}
            >
              <AppText style={{ color:theme.ai, fontWeight:'600' }}>{t('ai.proposal.variant')}</AppText>
            </Pressable>
          </View>
          {variantPending ? (
            <AppText style={{ color:theme.textSecondary, ...typeScale.caption }}>{t('ai.proposal.variantPending')}</AppText>
          ) : null}
          {variantOpen ? (
            <View style={{ flexDirection:'row', gap:8 }}>
              <TextInput
                value={variantText}
                onChangeText={setVariantText}
                placeholder={t('ai.proposal.variantPlaceholder')}
                accessibilityLabel={t('ai.proposal.variantPlaceholder')}
                style={{ flex:1, borderWidth:1, borderColor:theme.border, borderRadius:999, paddingHorizontal:16, paddingVertical:8, backgroundColor:theme.surfaceMuted }}
                onSubmitEditing={() => void requestVariant()}
              />
              <Pressable
                onPress={() => void requestVariant()}
                disabled={variantBusy || !variantText.trim()}
                accessibilityRole="button"
                accessibilityLabel={t('ai.proposal.variantSubmit')}
                style={{ padding:12, borderRadius:999, paddingHorizontal:16, backgroundColor:theme.ai, opacity: variantBusy || !variantText.trim() ? 0.5 : 1 }}
              >
                <AppText style={{ color: theme.onAi, fontWeight: '600' }}>{t('ai.proposal.variantSubmit')}</AppText>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={{ flexDirection:'row', gap:8, padding:12, borderTopWidth:1, borderTopColor:theme.border, backgroundColor: theme.surface }}>
        <TextInput aria-label={t('ai.askChoply')} value={input} onChangeText={setInput} placeholder={t('ai.askChoply')} style={{ flex:1, borderWidth:1, borderColor:theme.border, borderRadius:999, paddingHorizontal:16, paddingVertical:12, backgroundColor:theme.surfaceMuted }} onSubmitEditing={send} />
        <Pressable
          onPress={send}
          disabled={busy || !input.trim()}
          accessibilityRole="button"
          accessibilityLabel={t('ai.sendMessage')}
          accessibilityHint={t('ai.sendMessageHint')}
          style={{ width:44, height:44, borderRadius:999, alignItems:'center', justifyContent:'center', backgroundColor:theme.ai, opacity: busy||!input.trim()?0.5:1 }}
        >
          {busy ? <ActivityIndicator color={theme.onAi} /> : <Icon name="arrow-up" size={20} color={theme.onAi} />}
        </Pressable>
      </View>
    </View>
  );
}
