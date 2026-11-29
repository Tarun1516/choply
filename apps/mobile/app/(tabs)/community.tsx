import React, { useCallback, useState } from 'react';
import { View, ScrollView, Pressable, StyleSheet, Modal } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { router } from 'expo-router';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import { Screen, SectionHeader, Meta } from '@/components/ui';
import { LoadError, LoadingLine } from '@/components/LoadError';
import {
  listChannels, joinChannel, listChannelPosts, createChannelPost,
  likePost, unlikePost, listPostComments, addComment,
  type ChannelBrief, type CommunityPost, type PostComment,
} from '@/lib/endpoints';
import { useEndpoint, errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';

const CHANNEL_ICONS = ['clock', 'croissant', 'salad'] as const;

export default function CommunityScreen() {
  const theme = useTheme();
  const [open, setOpen] = useState<ChannelBrief | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const load = useCallback(() => listChannels(), []);
  const { data, loading, error, retry } = useEndpoint(load);
  const channels = (data?.data ?? []) as ChannelBrief[];

  return (
    <Screen>
      <ChoplyTopBar />
      <View style={styles.heading}>
        <View style={{ flex: 1, gap: 8 }}>
          <AppText variant="display">Community</AppText>
          <Meta>Cook together, share adaptations, learn from other kitchens</Meta>
        </View>
        <Pressable onPress={() => router.push('/community')} accessibilityRole="button" accessibilityLabel="Open full community" style={{ minHeight: 44, justifyContent: 'center' }}>
          <Icon name="chevron-right" size={20} color={theme.textSecondary} />
        </Pressable>
      </View>

      {error ? <LoadError message={error} onRetry={retry} /> : null}
      {loading ? <LoadingLine label="Loading channels…" /> : null}
      {actionError ? <LoadError message={actionError} onRetry={() => setActionError(null)} /> : null}

      <View>
        <SectionHeader title="Channels" />
        <View style={styles.channels}>
          {!loading && !error && channels.length === 0 ? (
            <Card>
              <AppText variant="titleMedium">No channels yet</AppText>
              <Meta>Channels created by the community will show up here.</Meta>
            </Card>
          ) : channels.map((c, i) => (
            <Card key={c.id}>
              <View style={styles.channelHead}>
                <View style={[styles.channelIcon, { backgroundColor: theme.inkSoft }]}>
                  <Icon name={CHANNEL_ICONS[i % CHANNEL_ICONS.length] ?? 'clock'} size={18} color={theme.primary} />
                </View>
                <View style={styles.channelCopy}>
                  <AppText variant="titleMedium">{c.name}</AppText>
                  <Meta tabular>{c.memberCount} cooks · {c.visibility}</Meta>
                </View>
                <Icon name="chevron-right" size={18} color={theme.textSecondary} />
              </View>
              {c.description ? <AppText variant="caption" tone="secondary" style={styles.description}>{c.description}</AppText> : null}
              <View style={styles.channelFoot}>
                <Pressable onPress={() => setOpen(c)} accessibilityRole="button" accessibilityLabel={`Open ${c.name}`}>
                  <AppText style={{ color: theme.primary, fontWeight: '600' }}>View posts</AppText>
                </Pressable>
                <Button
                  label={c.isMember ? 'Joined' : 'Join'}
                  variant={c.isMember ? 'quiet' : 'ink'}
                  small
                  disabled={c.isMember}
                  onPress={async () => {
                    try { await joinChannel(c.id); retry(); }
                    catch (e) { setActionError(errorMessage(e)); }
                  }}
                />
              </View>
            </Card>
          ))}
        </View>
      </View>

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
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Pressable onPress={() => { void toggleLike(); }} accessibilityRole="button" accessibilityLabel={liked ? 'Unlike' : 'Like'} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name="heart" size={16} filled={liked} color={liked ? theme.error : theme.textSecondary} />
          <Meta tabular>{likeCount}</Meta>
        </Pressable>
        <Pressable onPress={() => { void openComments(); }} accessibilityRole="button" accessibilityLabel="Comments" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name="message-circle" size={16} color={theme.textSecondary} />
          <Meta tabular>{post.commentCount}</Meta>
        </Pressable>
      </View>
      {commentsOpen ? (
        <View style={{ gap: 8 }}>
          {(comments ?? []).map((c) => (
            <View key={c.id} style={{ gap: 2 }}>
              <AppText variant="caption" tone="secondary">{c.authorName ?? c.authorId.slice(0, 8)}</AppText>
              <AppText variant="body">{c.body}</AppText>
            </View>
          ))}
          {comments !== null && comments.length === 0 ? <Meta>No comments yet.</Meta> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Input placeholder="Write a comment" value={commentText} onChangeText={setCommentText} accessibilityLabel="Comment text" style={{ flex: 1, height: 40 }} />
            <Button label={commentBusy ? '…' : 'Send'} variant="ai" small loading={commentBusy} onPress={() => { void submitComment(); }} />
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
  const load = useCallback(() => listChannelPosts(channelId), [channelId]);
  const { data, loading, error, retry } = useEndpoint(load, [Boolean(channel)]);
  const posts = (data?.data ?? []) as CommunityPost[];
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  const publish = async () => {
    if (!text.trim() || sending) return;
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
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close channel">
        <Pressable style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]} onPress={(e) => e.stopPropagation()}>
          <View style={[styles.handle, { backgroundColor: theme.border }]} />
          <AppText variant="title">{channel?.name}</AppText>
          {error ? <LoadError message={error} onRetry={retry} /> : null}
          {loading ? <LoadingLine label="Loading posts…" /> : null}
          <ScrollView style={styles.posts}>
            {posts.map((p) => (
              <Card key={p.id} style={styles.post}>
                <View style={styles.postHead}>
                  <View style={[styles.avatar, { backgroundColor: theme.ink }]}>
                    <AppText style={{ color: theme.onInverseSurface, fontSize: 12, fontWeight: '600' }}>
                      {p.author.displayName.slice(0, 1).toUpperCase()}
                    </AppText>
                  </View>
                  <View style={styles.channelCopy}>
                    <AppText variant="titleMedium">{p.author.displayName}</AppText>
                    <Meta>{new Date(p.createdAt).toLocaleDateString()}</Meta>
                  </View>
                </View>
                {p.text ? <AppText variant="body" style={styles.postText}>{p.text}</AppText> : null}
                <PostActions post={p} onChanged={retry} />
              </Card>
            ))}
            {!loading && !error && posts.length === 0 ? (
              <Meta>No posts in this channel yet.</Meta>
            ) : null}
          </ScrollView>
          <View style={styles.composer}>
            <Input placeholder="Write a post" value={text} onChangeText={setText} accessibilityLabel="Post text" />
            <Button label={sending ? '…' : 'Post'} variant="action" small loading={sending} onPress={publish} />
          </View>
          <Button label="Close" variant="quiet" onPress={onClose} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  heading: { gap: 8 },
  channels: { gap: 8 },
  channelHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  channelIcon: { width: 40, height: 40, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  channelCopy: { flex: 1, gap: 4 },
  description: { marginTop: 12 },
  channelFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(20,15,10,0.48)' },
  sheet: { borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, borderWidth: 1, borderBottomWidth: 0, padding: spacing[4], gap: spacing[3], height: '80%' },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2 },
  posts: { flex: 1 },
  post: { marginBottom: 8 },
  postHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  postText: { marginVertical: 8 },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
