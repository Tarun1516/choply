// Community tab (FR-12.1) — the channel directory, with a joined/join affordance
// per channel and a sheet for reading and posting inside a channel.
//
// Presentation — "Paper & Ink". Channels are level-1 plates with a lead glyph,
// the channel name, and one quiet metric line; the only loud element is the
// membership action, and even that stays a rule (support) rather than a fill so
// a list of twenty channels never turns into twenty blocks of ink. Inside the
// sheet the feed is ruled rather than carded — hairline separators, no nested
// plates — and "Post" is the single filled control.
import React, { useCallback, useState } from 'react';
import { View, ScrollView, Pressable, StyleSheet, Modal } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { router } from 'expo-router';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import EmptyState from '@/components/EmptyState';
import { Screen, SectionHeader, Meta, IconButton } from '@/components/ui';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import {
  listChannels, joinChannel, listChannelPosts, createChannelPost,
  likePost, unlikePost, listPostComments, addComment,
  type ChannelBrief, type CommunityPost, type PostComment,
} from '@/lib/endpoints';
import { useEndpoint, errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';

const CHANNEL_ICONS = ['clock', 'croissant', 'salad'] as const;

export default function CommunityScreen() {
  const theme = useTheme();
  const [open, setOpen] = useState<ChannelBrief | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const load = useCallback(() => listChannels(), []);
  const { data, loading, error, retry } = useEndpoint(load);
  const channels = (data?.data ?? []) as ChannelBrief[];
  const joined = channels.filter((c) => c.isMember).length;

  /** One quiet line under the heading: how many rooms, how many you're in. */
  const summary = channels.length === 0
    ? 'Cook together, share adaptations, learn from other kitchens'
    : `${channels.length} ${channels.length === 1 ? 'channel' : 'channels'}  ·  ${joined} joined`;

  return (
    <Screen topInset={false}>
      <ChoplyTopBar showBack={false} />

      {error ? <LoadError message={error} onRetry={retry} /> : null}
      {actionError ? <LoadError message={actionError} onRetry={() => setActionError(null)} /> : null}

      <Reveal>
        <View style={styles.titleRow}>
          <View style={styles.titleCopy}>
            <AppText variant="display">Community</AppText>
            <Meta tabular>{summary}</Meta>
          </View>
          <IconButton
            name="arrow-up-right"
            label="Open full community"
            onPress={() => router.push('/community')}
          />
        </View>
      </Reveal>

      {loading ? <SkeletonList rows={3} /> : null}

      <Reveal index={1}>
        <SectionHeader title="Channels" />
      </Reveal>

      {!loading && !error && channels.length === 0 ? (
        <EmptyState
          icon="users"
          title="No channels yet"
          body="Channels created by the community will show up here."
        />
      ) : (
        <View style={styles.channels}>
          {channels.map((c, i) => (
            <Reveal key={c.id} index={i} distance={8}>
              <Card level={1}>
                <View style={styles.channelHead}>
                  <View style={[styles.channelIcon, { backgroundColor: theme.inkSoft }]}>
                    <Icon name={CHANNEL_ICONS[i % CHANNEL_ICONS.length] ?? 'clock'} size={18} color={theme.ink} />
                  </View>
                  <View style={styles.channelCopy}>
                    <AppText variant="titleMedium" numberOfLines={1}>{c.name}</AppText>
                    <Meta tabular>{c.memberCount} cooks  ·  {c.visibility}</Meta>
                  </View>
                </View>
                {c.description ? <AppText variant="caption" tone="secondary" style={styles.description}>{c.description}</AppText> : null}
                <View style={styles.channelFoot}>
                  <MotionPressable
                    onPress={() => { haptics.selection(); setOpen(c); }}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${c.name}`}
                    style={styles.viewPosts}
                  >
                    <AppText style={[typeScale.captionStrong, { color: theme.text }]}>View posts</AppText>
                    <Icon name="chevron-right" size={14} color={theme.textSecondary} />
                  </MotionPressable>
                  <Button
                    label={c.isMember ? 'Joined' : 'Join'}
                    variant={c.isMember ? 'quiet' : 'support'}
                    small
                    disabled={c.isMember}
                    onPress={async () => {
                      try { await joinChannel(c.id); retry(); }
                      catch (e) { setActionError(errorMessage(e)); }
                    }}
                  />
                </View>
              </Card>
            </Reveal>
          ))}
        </View>
      )}

      <ChannelSheet
        channel={open}
        onClose={() => setOpen(null)}
        onError={(m) => { setOpen(null); setActionError(m); }}
      />
    </Screen>
  );
}

/** FR-12.1 post actions: like (idempotent) + expandable comment thread. */
function PostActions({ post, onChanged }: { post: CommunityPost; onChanged: () => void }) {
  const theme = useTheme();
  const [liked, setLiked] = useState(post.likedByMe);
  const [likeCount, setLikeCount] = useState(post.likeCount);
  const [busy, setBusy] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<PostComment[] | null>(null);
  const [commentText, setCommentText] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);

  const toggleLike = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = liked ? await unlikePost(post.id) : await likePost(post.id);
      setLiked(!liked);
      const c = (res as { likeCount?: number }).likeCount;
      if (typeof c === 'number') setLikeCount(c);
      onChanged();
    } catch { /* optimistic state keeps the tap responsive */ }
    finally { setBusy(false); }
  };

  const openComments = async () => {
    const next = !commentsOpen;
    setCommentsOpen(next);
    if (next && comments === null) {
      try { const r = await listPostComments(post.id); setComments(r.data ?? []); }
      catch { setComments([]); }
    }
  };

  const submitComment = async () => {
    const text = commentText.trim();
    if (!text || commentBusy) return;
    setCommentBusy(true);
    try {
      await addComment(post.id, text);
      setCommentText('');
      const r = await listPostComments(post.id);
      setComments(r.data ?? []);
      onChanged();
    } catch { /* composer keeps the text on failure */ }
    finally { setCommentBusy(false); }
  };

  return (
    <View style={styles.actions}>
      <View style={styles.actionRow}>
        <Pressable
          onPress={() => { void toggleLike(); }}
          accessibilityRole="button"
          accessibilityLabel={liked ? 'Unlike' : 'Like'}
          style={styles.actionButton}
        >
          <Icon name="heart" size={18} filled={liked} color={liked ? theme.ink : theme.textSecondary} />
          <AppText tabular style={[typeScale.captionStrong, { color: liked ? theme.text : theme.textSecondary }]}>{likeCount}</AppText>
        </Pressable>
        <Pressable
          onPress={() => { void openComments(); }}
          accessibilityRole="button"
          accessibilityLabel="Comments"
          style={styles.actionButton}
        >
          <Icon name="message-circle" size={18} color={theme.textSecondary} />
          <AppText tabular style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{post.commentCount}</AppText>
        </Pressable>
      </View>
      {commentsOpen ? (
        <View style={[styles.commentThread, { borderTopColor: theme.border }]}>
          {(comments ?? []).map((c) => (
            <View key={c.id} style={styles.comment}>
              <AppText variant="caption" tone="secondary">{c.authorName ?? c.authorId.slice(0, 8)}</AppText>
              <AppText variant="body">{c.body}</AppText>
            </View>
          ))}
          {comments !== null && comments.length === 0 ? <Meta>No comments yet.</Meta> : null}
          <View style={styles.commentComposer}>
            <View style={{ flex: 1 }}>
              <Input placeholder="Write a comment" value={commentText} onChangeText={setCommentText} accessibilityLabel="Comment text" />
            </View>
            <Button label={commentBusy ? '…' : 'Send'} variant="quiet" small loading={commentBusy} onPress={() => { void submitComment(); }} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

function ChannelSheet({ channel, onClose, onError }: {
  channel: ChannelBrief | null; onClose: () => void; onError: (m: string) => void;
}) {
  const theme = useTheme();
  const channelId = channel?.id ?? '';
  // useEndpoint's second argument is a dependency list, not a guard: the loader
  // always runs once on mount, so an empty id produced a real request to
  // `/channels//posts` and a 404 in the console on every visit to the tab.
  const load = useCallback(
    () => (channelId ? listChannelPosts(channelId) : Promise.resolve(null)),
    [channelId],
  );
  const { data, loading, error, retry } = useEndpoint(load, [channelId]);
  const posts = (data?.data ?? []) as CommunityPost[];
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  const publish = async () => {
    if (!channelId || !text.trim() || sending) return;
    setSending(true);
    try {
      await createChannelPost(channelId, text.trim());
      setText('');
      retry();
    } catch (e) { onError(errorMessage(e)); }
    finally { setSending(false); }
  };

  return (
    <Modal visible={channel !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[styles.backdrop, { backgroundColor: theme.overlay }]} onPress={onClose} accessibilityLabel="Close channel">
        <Pressable
          style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(3, theme, theme.mode)]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={[styles.handle, { backgroundColor: theme.border }]} />
          <View style={styles.sheetHead}>
            <AppText variant="title">{channel?.name}</AppText>
            {channel ? <Meta tabular>{channel.memberCount} cooks  ·  {channel.visibility}</Meta> : null}
          </View>

          {error ? <LoadError message={error} onRetry={retry} /> : null}
          {loading ? <SkeletonList rows={3} /> : null}

          <ScrollView style={styles.posts} showsVerticalScrollIndicator={false}>
            {posts.map((p) => (
              <View key={p.id} style={[styles.post, { borderBottomColor: theme.border }]}>
                <View style={styles.postHead}>
                  <View style={[styles.avatar, { backgroundColor: theme.ink }]}>
                    <AppText style={[typeScale.captionStrong, { color: theme.onInverseSurface }]}>
                      {p.author.displayName.slice(0, 1).toUpperCase()}
                    </AppText>
                  </View>
                  <View style={styles.channelCopy}>
                    <AppText variant="titleMedium" numberOfLines={1}>{p.author.displayName}</AppText>
                    <Meta tabular>{new Date(p.createdAt).toLocaleDateString()}</Meta>
                  </View>
                </View>
                {p.text ? <AppText variant="bodyLarge" style={styles.postText}>{p.text}</AppText> : null}
                <PostActions post={p} onChanged={retry} />
              </View>
            ))}
            {!loading && !error && posts.length === 0 ? (
              <EmptyState icon="message-circle" title="No posts in this channel yet." />
            ) : null}
          </ScrollView>

          <View style={styles.composer}>
            <View style={{ flex: 1 }}>
              <Input placeholder="Write a post" value={text} onChangeText={setText} accessibilityLabel="Post text" />
            </View>
            <Button label={sending ? '…' : 'Post'} variant="action" small loading={sending} onPress={publish} />
          </View>
          <Button label="Close" variant="quiet" onPress={onClose} style={styles.sheetAction} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing[3] },
  titleCopy: { flex: 1, gap: spacing[1] },
  channels: { gap: spacing[3] },
  channelHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  channelIcon: { width: 40, height: 40, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  channelCopy: { flex: 1, gap: spacing[1] },
  description: { marginTop: spacing[3] },
  channelFoot: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: spacing[3], marginTop: spacing[3],
  },
  viewPosts: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    minHeight: 44, paddingRight: spacing[2],
  },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    borderWidth: 1, borderBottomWidth: 0,
    padding: spacing[4], paddingBottom: spacing[6], gap: spacing[3], height: '82%',
  },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: radius.pill },
  sheetHead: { gap: spacing[1] },
  sheetAction: { alignSelf: 'stretch' },
  posts: { flex: 1 },
  post: { paddingVertical: spacing[4], borderBottomWidth: 1, gap: spacing[3] },
  postHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  avatar: { width: 36, height: 36, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  postText: { marginTop: spacing[1] },
  actions: { gap: spacing[2] },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[4] },
  actionButton: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    minHeight: 44, minWidth: 44,
  },
  commentThread: { gap: spacing[3], paddingTop: spacing[3], borderTopWidth: 1 },
  comment: { gap: 2 },
  commentComposer: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  composer: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
