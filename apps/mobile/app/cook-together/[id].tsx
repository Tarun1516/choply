// B6.1 — Cook-together chat (FR-6.2 v1).
//
// This is the lightweight in-session chat that participants use while the
// host runs a Cooking Partner session. The host runs the live AI; everyone
// in the room sees the task list / timers / step position via the 5s REST
// poll below and can send chat messages here. Full multi-user live
// co-presence is v1.5.
//
// Auth: server checks that the caller is a participant of the cook-together
// session (host or joined participant). Link-guests are accepted but not yet
// surfaced in the mobile UI (the join flow itself is out of scope here — this
// screen is reachable from a partner session's task list via a "Chat" button).
//
// We do NOT depend on the partner-session screen so we can ship this UI
// without touching the 838-LOC flagship file. The host's session screen can
// later link into here via router.push(`/cook-together/${cookSessionId}`).
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, FlatList, Pressable, TextInput, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import Icon from '@/components/Icon';
import { useLocalSearchParams, router } from 'expo-router';
import { useSession } from '@/lib/session';
import { listCookTogetherMessages, postCookTogetherMessage, getCookTogetherState, type CookTogetherMessage, type CookTogetherState } from '@/lib/endpoints';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import AppText from '@/components/AppText';

export default function CookTogetherChatScreen() {
  const theme = useTheme();
  const { user } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const sessionId = String(id ?? '');
  const [messages, setMessages] = useState<CookTogetherMessage[]>([]);
  const [draft_, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // FR-6.2 shared live state (host task list / timers / step position) —
  // polled on the same 5s cadence as chat (v1 transport).
  const [live, setLive] = useState<CookTogetherState | null>(null);
  // We poll by re-fetching the latest 200 messages and de-duping by id, so no
// incremental-cursor state is needed. (An earlier draft used ?since=; the
// server cook-together route settled on ?limit=&before= for B6.1.)
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    try {
      const res = await listCookTogetherMessages(sessionId);
      setMessages(res.data ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  // v1.5 co-presence: live shared-state SSE (falls back to the 5s poll
  // when the stream drops or the platform blocks streaming fetch).
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    (async () => {
      try {
        const token = (api as unknown as { opts: { getToken: () => Promise<string | null>; baseUrl: string } }).opts;
        const bearer = token ? await token.getToken() : null;
        const res = await fetch(`${token?.baseUrl ?? ''}/cook-together/${sessionId}/events`, {
          headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
        });
        const ctype = res.headers.get('content-type') ?? '';
        if (!ctype.includes('text/event-stream')) return;
        reader = res.body?.getReader() ?? null;
        const dec = new TextDecoder();
        let buf = '';
        while (!cancelled && reader) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split('\n\n');
          buf = parts.pop() ?? '';
          for (const part of parts) {
            const line = part.trim().replace(/^data:\s*/, '');
            if (!line) continue;
            try {
              const evt = JSON.parse(line) as { type?: string } & CookTogetherState;
              if (evt.type === 'state') setLive(evt);
              if (evt.type === 'ended') setLive(null);
            } catch { /* ignore parse */ }
          }
        }
      } catch { /* SSE unavailable — REST poll keeps the state fresh */ }
    })();
    return () => {
      cancelled = true;
      void reader?.cancel().catch(() => undefined);
    };
  }, [sessionId]);

  // Light polling with the server `?since=` cursor — only new messages
  // travel the wire. 5s is enough for a kitchen-scoped chat. The shared
  // task/timer/step snapshot rides the same tick (FR-6.2 v1 transport).
  useEffect(() => {
    if (!sessionId) return;
    const tick = () => {
      void listCookTogetherMessages(sessionId, { limit: 200 })
        .then((res) => {
          const fresh = res.data ?? [];
          // De-dupe by id (the 5s poll may overlap with our own post).
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            return [...prev, ...fresh.filter((m) => !seen.has(m.id))];
          });
        })
        .catch(() => undefined);
      void getCookTogetherState(sessionId)
        .then((st) => setLive(st))
        .catch(() => undefined);
    };
    void getCookTogetherState(sessionId).then((st) => setLive(st)).catch(() => undefined);
    pollRef.current = setInterval(tick, 5000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [sessionId]);

  const send = useCallback(async () => {
    const text = draft_.trim();
    if (!text || !sessionId || sending) return;
    setSending(true);
    try {
      const created = await postCookTogetherMessage(sessionId, text);
      setMessages((prev) => (prev.some((m) => m.id === created.id) ? prev : [...prev, created]));
      setDraft('');
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.error'));
    } finally {
      setSending(false);
    }
  }, [draft_, sessionId, sending]);

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: theme.border, backgroundColor: theme.surface, gap: 12 }}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel={t('common.back')} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name="chevron-left" size={16} color={theme.ai} />
          <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('common.back')}</AppText>
        </Pressable>
        <View style={{ flex: 1 }}>
          <AppText style={{ fontWeight: '700', color: theme.text }}>{t('sharing.cookTogether')}</AppText>
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{sessionId.slice(0, 8)}</AppText>
        </View>
        {loading ? <ActivityIndicator color={theme.ai} /> : null}
      </View>

      <FlatList
        data={messages}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: 16, gap: 8 }}
        ListHeaderComponent={
          live && live.tasks.length > 0 ? (
            <View style={{ marginBottom: 8, padding: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
              <AppText style={{ fontWeight: '700', color: theme.text }}>
                {t('sharing.liveProgress')} · {t('partner.stepSubtitle', { n: live.currentPosition, label: '' })}
              </AppText>
              {live.tasks.slice(0, 8).map((task) => (
                <View key={task.id} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <Icon
                    name={task.status === 'completed' ? 'check' : task.status === 'active' ? 'play' : 'circle'}
                    size={16}
                    color={task.status === 'completed' ? theme.success : task.status === 'active' ? theme.ai : theme.textSecondary}
                  />
                  <AppText style={{ flex: 1, color: theme.text }} numberOfLines={2}>{task.label}</AppText>
                </View>
              ))}
              {live.timers.filter((x) => x.status === 'running').map((tm) => (
                <View key={tm.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Icon name="clock" size={16} color={theme.warningText} />
                  <AppText style={{ color: theme.warningText }}>{tm.label}</AppText>
                </View>
              ))}
            </View>
          ) : null
        }
        ListEmptyComponent={
          error ? (
            <AppText style={{ color: theme.error, padding: 16 }}>{error}</AppText>
          ) : (
            <EmptyState image={Illustrations.cookTogether} title={t('community.noCommentsYet')} />
          )
        }
        renderItem={({ item }) => {
          const mine = user && item.senderId === user.id;
          return (
            <View
              style={{
                alignSelf: mine ? 'flex-end' : 'flex-start',
                maxWidth: '80%',
                padding: 12,
                borderRadius: 12,
                backgroundColor: mine ? theme.ai : theme.surface,
                borderWidth: mine ? 0 : 1,
                borderColor: theme.border,
              }}
            >
              <AppText style={{ color: mine ? theme.onAi : theme.textSecondary, ...typeScale.caption,marginBottom: 4 }}>
                {item.senderName} · {new Date(item.createdAt).toLocaleTimeString()}
              </AppText>
              <AppText style={{ color: mine ? theme.onAi : theme.text }}>{item.body}</AppText>
            </View>
          );
        }}
      />

      <View style={{ flexDirection: 'row', gap: 8, padding: 12, borderTopWidth: 1, borderTopColor: theme.border, backgroundColor: theme.surface, alignItems: 'flex-end' }}>
        <TextInput
          value={draft_}
          onChangeText={setDraft}
          onSubmitEditing={() => void send()}
          placeholder={t('community.writeCommentPlaceholder')}
          placeholderTextColor={theme.textSecondary}
          multiline
          accessibilityLabel={t('community.writeCommentPlaceholder')}
          style={{
            flex: 1,
            minHeight: 40,
            maxHeight: 120,
            borderWidth: 1,
            borderColor: theme.border,
            borderRadius: 12,
            padding: 12,
            backgroundColor: theme.bg,
            color: theme.text,
          }}
        />
        <Pressable
          onPress={() => void send()}
          disabled={sending || draft_.trim().length === 0}
          accessibilityRole="button"
          accessibilityLabel={t('common.send')}
          style={{
            paddingHorizontal: 16,
            paddingVertical: 12,
            borderRadius: 12,
            backgroundColor: draft_.trim().length === 0 ? theme.border : theme.primary,
            opacity: sending ? 0.6 : 1,
          }}
        >
          {sending ? <ActivityIndicator color={theme.onPrimary} /> : <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('common.send')}</AppText>}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}