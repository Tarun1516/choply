// Channel feed (FR-12.1/12.3) — moves the existing channels/[id] content to
// /community/channels/[id]. The legacy /channels/[id] route is preserved as
// a re-export shim for any deep links already in the wild.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, FlatList, RefreshControl, Alert, TextInput } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useLocalSearchParams, router } from 'expo-router';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import ReportDialog, { type ReportReason } from '@/components/ReportDialog';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import {
  reportContent,
  blockUser,
  unblockUser,
  type ReportTargetType,
} from '@/lib/endpoints';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';

interface Post {
  id: string;
  author: { id: string; displayName: string; avatarUrl: string | null; cookedCount: number };
  kind: string;
  recipeId: string | null;
  text: string | null;
  mediaUrls: string[];
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  pinned: boolean;
  createdAt: string;
}

interface Comment {
  id: string;
  authorId: string;
  body: string;
  createdAt: string;
}

export default function ChannelFeedScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const [posts, setPosts] = useState<Post[]>([]);
  const [draft, setDraft] = useState('');
  const [openComments, setOpenComments] = useState<string | null>(null);
  // FR-12.4 moderator controls: the API returns the viewer's channel role so a
  // moderator sees pin/remove on each post. The server re-checks every call.
  const [canModerate, setCanModerate] = useState(false);
  const [commentsByPost, setCommentsByPost] = useState<Record<string, Comment[]>>({});
  const [commentDraft, setCommentDraft] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // FR-12.4 safety UI. The moderation API existed and ReportDialog existed,
  // but neither was reachable from a screen — so users could not report abuse
  // or block an author at all.
  const [reportTarget, setReportTarget] = useState<{ targetType: ReportTargetType; targetId: string; label: string } | null>(null);
  const [blockedIds, setBlockedIds] = useState<string[]>([]);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get<{ data: Post[]; canModerate?: boolean }>(`/channels/${id}/posts`);
      setPosts(res.data);
      setCanModerate(Boolean(res.canModerate));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const publish = useCallback(async () => {
    if (!draft.trim() || !id) return;
    try {
      const post = await api.post<{ id: string }>(`/channels/${id}/posts`, { kind: 'text', text: draft.trim() });
      // F12 funnel: a created channel is only interesting if it gets content.
      track(ANALYTICS_EVENTS.channelPostAdded, { channel_id: id, post_id: post.id });
      setDraft('');
      void load();
    } catch (e) {
      Alert.alert(t('community.couldNotPost'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, [draft, id, load]);

  const toggleLike = useCallback(async (post: Post) => {
    try {
      const res = await api.post<{ likeCount: number }>(`/posts/${post.id}/like`, {});
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, likeCount: res.likeCount, likedByMe: !p.likedByMe } : p)));
    } catch {
      /* best-effort */
    }
  }, []);

  const openThread = useCallback(
    async (post: Post) => {
      if (openComments === post.id) {
        setOpenComments(null);
        return;
      }
      try {
        const res = await api.get<{ data: Array<Record<string, unknown>> | Comment[] }>(`/posts/${post.id}/comments`);
        const rows = (res.data ?? []) as Array<Record<string, unknown>>;
        const mapped: Comment[] = rows.map((r) => ({
          id: String(r.id),
          authorId: String(r.authorId ?? r.author_id ?? ''),
          body: String(r.body ?? r.text ?? ''),
          createdAt: String(r.createdAt ?? r.created_at ?? ''),
        }));
        setCommentsByPost((prev) => ({ ...prev, [post.id]: mapped }));
        setOpenComments(post.id);
      } catch {
        Alert.alert(t('community.commentsUnavailableTitle'), t('community.commentsUnavailableBody'));
      }
    },
    [openComments],
  );

  const submitComment = useCallback(
    async (post: Post) => {
      const text = commentDraft.trim();
      if (!text) return;
      try {
        await api.post<{ id: string }>(`/posts/${post.id}/comments`, { text });
        setCommentDraft('');
        setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, commentCount: p.commentCount + 1 } : p)));
        void openThread(post);
      } catch (e) {
        Alert.alert(t('community.couldNotComment'), e instanceof Error ? e.message : t('common.unknown'));
      }
    },
    [commentDraft, openThread],
  );

  // FR-12.4 — pin/unpin (the server toggles) and remove/restore a post.
  const togglePin = useCallback(async (post: Post) => {
    try {
      const r = await api.post<{ pinned: boolean }>(`/posts/${post.id}/pin`, {});
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, pinned: r.pinned } : p)));
    } catch (e) { Alert.alert(t('community.couldNotModerate'), e instanceof Error ? e.message : t('errors.unknown')); }
  }, []);

  const removePost = useCallback((post: Post) => {
    Alert.alert(t('community.removePostTitle'), t('community.removePostBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.remove'),
        style: 'destructive',
        onPress: async () => {
          try {
            await api.request(`/posts/${post.id}/moderate`, { method: 'DELETE', body: JSON.stringify({ action: 'remove' }) });
            setPosts((prev) => prev.filter((p) => p.id !== post.id));
          } catch (e) { Alert.alert(t('community.couldNotModerate'), e instanceof Error ? e.message : t('errors.unknown')); }
        },
      },
    ]);
  }, []);

  const addToLibrary = useCallback((post: Post) => {
    Alert.alert(t('community.addToLibraryTitle'), t('community.addToLibraryBody', { name: post.author.displayName }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('community.add'),
        onPress: async () => {
          try {
            await api.post<{ recipeId: string }>(`/posts/${post.id}/add-to-library`, {});
            Alert.alert(t('community.addedTitle'), t('community.addedBody'));
          } catch (e) {
            Alert.alert(t('community.couldNotAdd'), e instanceof Error ? e.message : t('community.importLimit'));
          }
        },
      },
    ]);
  }, []);

  const addToCart = useCallback((post: Post) => {
    Alert.alert(t('community.addToCartTitle'), t('community.addToCartBody', { name: post.author.displayName }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('community.addToCart'),
        onPress: async () => {
          try {
            const res = await api.post<{ cartId: string; itemCount: number }>(`/posts/${post.id}/add-to-cart`, {});
            // Open the draft cart the community post produced (FR-12 → F4 loop).
            router.push(`/shopping/cart/${res.cartId}`);
          } catch (e) {
            Alert.alert(t('community.couldNotDraftCart'), e instanceof Error ? e.message : t('common.unknown'));
          }
        },
      },
    ]);
  }, []);

  const submitReport = useCallback(async (reason: ReportReason, details: string) => {
    const target = reportTarget;
    setReportTarget(null);
    if (!target) return;
    try {
      await reportContent({ targetType: target.targetType, targetId: target.targetId, reason, ...(details.trim() ? { details: details.trim() } : {}) });
      Alert.alert(t('community.report'), t('community.reportSent'));
    } catch (e) {
      Alert.alert(t('community.report'), `${t('community.reportFailed')} — ${e instanceof Error ? e.message : ''}`);
    }
  }, [reportTarget]);

  const toggleBlock = useCallback(async (authorId: string, displayName: string) => {
    const already = blockedIds.includes(authorId);
    try {
      if (already) {
        await unblockUser(authorId);
        setBlockedIds((prev) => prev.filter((x) => x !== authorId));
        Alert.alert(t('community.unblockUser'), t('community.userUnblocked'));
      } else {
        await blockUser(authorId);
        setBlockedIds((prev) => [...prev, authorId]);
        Alert.alert(t('community.blockUser'), t('community.userBlocked'));
      }
    } catch (e) {
      Alert.alert(t('errors.unknown'), `${displayName} — ${e instanceof Error ? e.message : ''}`);
    }
  }, [blockedIds]);

  return (
    <View style={{ flex: 1 }}>
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, gap: 12 }}
      data={posts}
      keyExtractor={(p) => p.id}
      ListHeaderComponent={
        <View style={{ gap: 12 }}>
          <AppText style={{ ...typeScale.title, color: theme.text }}>{t('community.channel')}</AppText>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput value={draft} onChangeText={setDraft} placeholder={t('community.sharePlaceholder')} placeholderTextColor={theme.textSecondary} style={[composer, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]} />
            <Pressable onPress={publish} style={{ backgroundColor: theme.primary, borderRadius: 12, paddingHorizontal: 16, justifyContent: 'center' }}>
              <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('community.post')}</AppText>
            </Pressable>
          </View>
          {error ? (
            <Pressable onPress={() => void load()}>
              <AppText style={{ color: theme.error }}>{error} — tap to retry</AppText>
            </Pressable>
          ) : null}
        </View>
      }
      ListEmptyComponent={<AppText style={{ color: theme.textSecondary, textAlign: 'center', marginTop: 32 }}>{t('community.noPostsYet')}</AppText>}
      renderItem={({ item }) => (
        <View style={{ padding: 16, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <AppText style={{ fontWeight: '700', color: theme.text }}>{item.author.displayName}</AppText>
            <AppText style={{ color: theme.textSecondary }}>{new Date(item.createdAt).toLocaleDateString()}</AppText>
          </View>
          {item.text ? <AppText style={{ color: theme.text }}>{item.text}</AppText> : null}
          {item.recipeId ? (
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Pressable onPress={() => addToLibrary(item)} style={{ alignSelf: 'flex-start', backgroundColor: theme.primarySoft, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 }}>
                <AppText style={{ color: theme.primaryText, fontWeight: '600' }}>{t('community.addRecipeToLibrary')}</AppText>
              </Pressable>
              <Pressable onPress={() => addToCart(item)} style={{ alignSelf: 'flex-start', backgroundColor: theme.aiSoft, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: theme.ai }}>
                <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('community.addToCart')}</AppText>
              </Pressable>
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 16 }}>
            <Pressable onPress={() => void toggleLike(item)} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="heart" size={16} color={item.likedByMe ? theme.primary : theme.textSecondary} filled={item.likedByMe} />
              <AppText style={{ color: item.likedByMe ? theme.primary : theme.textSecondary, fontWeight: '600' }}>
                {item.likeCount}
              </AppText>
            </Pressable>
            <Pressable onPress={() => void openThread(item)}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Icon name="message-circle" size={16} color={openComments === item.id ? theme.ai : theme.textSecondary} />
                <AppText style={{ color: openComments === item.id ? theme.ai : theme.textSecondary }}>{item.commentCount}</AppText>
              </View>
            </Pressable>
            {/* FR-12.4 — report + block, per author. */}
            <Pressable
              onPress={() => setReportTarget({ targetType: 'post', targetId: item.id, label: item.author.displayName })}
              accessibilityRole="button"
              accessibilityLabel={t('community.report')}
            >
              <AppText style={{ color: theme.textSecondary, ...typeScale.captionStrong,}}>{t('community.report')}</AppText>
            </Pressable>
            <Pressable
              onPress={() => void toggleBlock(item.author.id, item.author.displayName)}
              accessibilityRole="button"
              accessibilityState={{ selected: blockedIds.includes(item.author.id) }}
              accessibilityLabel={blockedIds.includes(item.author.id) ? t('community.unblockUser') : t('community.blockUser')}
            >
              <AppText style={{ color: blockedIds.includes(item.author.id) ? theme.error : theme.textSecondary, ...typeScale.captionStrong,}}>
                {blockedIds.includes(item.author.id) ? t('community.unblockUser') : t('community.blockUser')}
              </AppText>
            </Pressable>
            {/* Moderator-only controls (server re-checks on every call). */}
            {canModerate ? (
              <Pressable onPress={() => void togglePin(item)} accessibilityRole="button" accessibilityLabel={item.pinned ? t('community.unpin') : t('community.pin')}>
                <AppText style={{ color: item.pinned ? theme.primary : theme.textSecondary, ...typeScale.captionStrong }}>{item.pinned ? t('community.unpin') : t('community.pin')}</AppText>
              </Pressable>
            ) : null}
            {canModerate ? (
              <Pressable onPress={() => removePost(item)} accessibilityRole="button" accessibilityLabel={t('community.removePost')}>
                <AppText style={{ color: theme.error, ...typeScale.captionStrong }}>{t('community.removePost')}</AppText>
              </Pressable>
            ) : null}
          </View>

          {openComments === item.id ? (
            <View style={{ gap: 8, paddingTop: 4, borderTopWidth: 1, borderTopColor: theme.border }}>
              {(commentsByPost[item.id] ?? []).map((c) => (
                <View key={c.id} style={{ gap: 4 }}>
                  <AppText style={{ color: theme.text, fontWeight: '600' }}>{c.body}</AppText>
                  <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{new Date(c.createdAt).toLocaleString()}</AppText>
                </View>
              ))}
              {(commentsByPost[item.id] ?? []).length === 0 ? <AppText style={{ color: theme.textSecondary }}>{t('community.noCommentsYet')}</AppText> : null}
              <TextInput
                value={commentDraft}
                onChangeText={setCommentDraft}
                placeholder={t('community.writeCommentPlaceholder')}
                placeholderTextColor={theme.textSecondary}
                onSubmitEditing={() => void submitComment(item)}
                style={[composer, { borderColor: theme.border, backgroundColor: theme.surfaceMuted, color: theme.text }]}
              />
            </View>
          ) : null}
        </View>
      )}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    />
    {/* FR-12.4 — the moderation report sheet. */}
    <ReportDialog
      visible={reportTarget !== null}
      targetLabel={reportTarget?.label}
      onClose={() => setReportTarget(null)}
      onSubmit={(reason, details) => void submitReport(reason, details)}
    />
    </View>
  );
}

const composer = { flex: 1, borderWidth: 1, borderRadius: 12, padding: 12 } as const;
