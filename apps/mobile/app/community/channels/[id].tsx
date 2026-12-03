// Channel feed (FR-12.1/12.3) — the community feed for one channel, with the
// composer, per-post actions (like / comments), the recipe hand-offs (add to
// library, draft a cart), FR-12.4 moderation (pin / remove) and safety (report /
// block) surfaced per post.
//
// Presentation — "Paper & Ink". A feed, not a stack of cards: one ruled column,
// hairline between posts, so reading down the channel feels like one document.
// The composer's Post plate is the single filled control; everything per-post is
// icon + word at caption weight, which is how severity and intent travel when
// there is no hue to lean on.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, FlatList, RefreshControl, Alert } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import { useLocalSearchParams, router } from 'expo-router';

import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { gradientDirections, gradients } from '@/lib/theme/surfaces';
import ReportDialog, { type ReportReason } from '@/components/ReportDialog';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { reportContent, blockUser, unblockUser, type ReportTargetType } from '@/lib/endpoints';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import Input from '@/components/Input';
import EmptyState from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';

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
  // The feed used to paint its empty state before the first response landed,
  // which read as "this channel is empty" for anyone on a slow connection.
  const [loaded, setLoaded] = useState(false);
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
    } finally {
      setLoaded(true);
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
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <ChoplyTopBar />
      <LinearGradient
        colors={gradients(theme, theme.mode).page}
        {...gradientDirections.toBottom}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <FlatList
        style={styles.root}
        contentContainerStyle={[styles.content, { paddingTop: spacing[3] }]}
        data={posts}
        keyExtractor={(p) => p.id}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <View style={styles.header}>
            <Reveal>
              <View style={styles.titleRow}>
                <View style={styles.titleCopy}>
                  <AppText variant="display">{t('community.channel')}</AppText>
                  <Meta tabular>
                    {posts.length === 0
                      ? t('community.noPostsYet')
                      : `${posts.length} ${posts.length === 1 ? 'post' : 'posts'}`}
                  </Meta>
                </View>
              </View>
            </Reveal>

            <View style={styles.composer}>
              <View style={styles.flex}>
                <Input
                  value={draft}
                  onChangeText={setDraft}
                  placeholder={t('community.sharePlaceholder')}
                  accessibilityLabel={t('community.sharePlaceholder')}
                />
              </View>
              <Button label={t('community.post')} variant="action" small onPress={publish} />
            </View>

            {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
            {!loaded ? <SkeletonList rows={3} /> : null}
          </View>
        }
        ListEmptyComponent={
          error || !loaded ? null : <EmptyState icon="message-circle" title={t('community.noPostsYet')} />
        }
        renderItem={({ item, index }) => (
          <Reveal index={index} distance={8}>
            <View style={[styles.post, { borderBottomColor: theme.border }]}>
              <View style={styles.postHead}>
                <View style={[styles.avatar, { backgroundColor: theme.ink }]}>
                  <AppText style={[typeScale.captionStrong, { color: theme.onInverseSurface }]}>
                    {item.author.displayName.slice(0, 1).toUpperCase()}
                  </AppText>
                </View>
                <View style={styles.postMeta}>
                  <AppText variant="titleMedium" numberOfLines={1}>{item.author.displayName}</AppText>
                  <Meta tabular>{new Date(item.createdAt).toLocaleDateString()}</Meta>
                </View>
                {item.pinned ? <Icon name="pin" size={14} color={theme.textSecondary} /> : null}
              </View>

              {item.text ? <AppText variant="bodyLarge">{item.text}</AppText> : null}

              {item.recipeId ? (
                <View style={styles.handOff}>
                  <Button label={t('community.addRecipeToLibrary')} variant="outline" small onPress={() => addToLibrary(item)} />
                  <Button label={t('community.addToCart')} variant="quiet" small onPress={() => addToCart(item)} />
                </View>
              ) : null}

              <View style={styles.actionRow}>
                <MotionPressable
                  onPress={() => { haptics.selection(); void toggleLike(item); }}
                  accessibilityRole="button"
                  accessibilityLabel={t('community.like')}
                  accessibilityState={{ selected: item.likedByMe }}
                  style={styles.action}
                >
                  <Icon name="heart" size={18} filled={item.likedByMe} color={item.likedByMe ? theme.ink : theme.textSecondary} />
                  <AppText tabular style={[typeScale.captionStrong, { color: item.likedByMe ? theme.text : theme.textSecondary }]}>
                    {item.likeCount}
                  </AppText>
                </MotionPressable>
                <MotionPressable
                  onPress={() => { haptics.selection(); void openThread(item); }}
                  accessibilityRole="button"
                  accessibilityLabel={t('community.comment')}
                  accessibilityState={{ expanded: openComments === item.id }}
                  style={styles.action}
                >
                  <Icon name="message-circle" size={18} color={openComments === item.id ? theme.ink : theme.textSecondary} />
                  <AppText tabular style={[typeScale.captionStrong, { color: openComments === item.id ? theme.text : theme.textSecondary }]}>
                    {item.commentCount}
                  </AppText>
                </MotionPressable>

                {/* FR-12.4 — report + block, per author. */}
                <MotionPressable
                  onPress={() => { haptics.selection(); setReportTarget({ targetType: 'post', targetId: item.id, label: item.author.displayName }); }}
                  accessibilityRole="button"
                  accessibilityLabel={t('community.report')}
                  style={styles.actionText}
                >
                  <Icon name="info" size={14} color={theme.textSecondary} />
                  <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('community.report')}</AppText>
                </MotionPressable>
                <MotionPressable
                  onPress={() => { haptics.selection(); void toggleBlock(item.author.id, item.author.displayName); }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: blockedIds.includes(item.author.id) }}
                  accessibilityLabel={blockedIds.includes(item.author.id) ? t('community.unblockUser') : t('community.blockUser')}
                  style={styles.actionText}
                >
                  <Icon name="lock" size={14} color={theme.textSecondary} />
                  <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>
                    {blockedIds.includes(item.author.id) ? t('community.unblockUser') : t('community.blockUser')}
                  </AppText>
                </MotionPressable>
                {/* Moderator-only controls (server re-checks on every call). */}
                {canModerate ? (
                  <MotionPressable
                    onPress={() => { haptics.selection(); void togglePin(item); }}
                    accessibilityRole="button"
                    accessibilityLabel={item.pinned ? t('community.unpin') : t('community.pin')}
                    accessibilityState={{ selected: item.pinned }}
                    style={styles.actionText}
                  >
                    <Icon name="pin" size={14} color={theme.textSecondary} />
                    <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{item.pinned ? t('community.unpin') : t('community.pin')}</AppText>
                  </MotionPressable>
                ) : null}
                {canModerate ? (
                  <MotionPressable
                    onPress={() => removePost(item)}
                    accessibilityRole="button"
                    accessibilityLabel={t('community.removePost')}
                    style={styles.actionText}
                  >
                    <Icon name="circle-minus" size={14} color={theme.error} />
                    <AppText style={[typeScale.captionStrong, { color: theme.error }]}>{t('community.removePost')}</AppText>
                  </MotionPressable>
                ) : null}
              </View>

              {openComments === item.id ? (
                <View style={[styles.thread, { borderTopColor: theme.border }]}>
                  {(commentsByPost[item.id] ?? []).map((c) => (
                    <View key={c.id} style={styles.comment}>
                      <AppText style={{ color: theme.text }}>{c.body}</AppText>
                      <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{new Date(c.createdAt).toLocaleString()}</AppText>
                    </View>
                  ))}
                  {(commentsByPost[item.id] ?? []).length === 0 ? (
                    <AppText style={{ color: theme.textSecondary }}>{t('community.noCommentsYet')}</AppText>
                  ) : null}
                  <Input
                    value={commentDraft}
                    onChangeText={setCommentDraft}
                    placeholder={t('community.writeCommentPlaceholder')}
                    accessibilityLabel={t('community.writeCommentPlaceholder')}
                    onSubmitEditing={() => void submitComment(item)}
                  />
                </View>
              ) : null}
            </View>
          </Reveal>
        )}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }}
            tintColor={theme.primary}
          />
        }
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

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: spacing[4], paddingBottom: spacing[16] },
  header: { gap: spacing[4], paddingBottom: spacing[4] },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing[3] },
  titleCopy: { flex: 1, gap: spacing[1] },
  composer: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  flex: { flex: 1 },
  post: { paddingVertical: spacing[4], borderBottomWidth: 1, gap: spacing[3] },
  postHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  avatar: { width: 36, height: 36, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  postMeta: { flex: 1, gap: 2 },
  handOff: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[3] },
  action: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 44, minWidth: 44 },
  actionText: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 44 },
  thread: { gap: spacing[3], paddingTop: spacing[3], borderTopWidth: 1 },
  comment: { gap: 2 },
});
