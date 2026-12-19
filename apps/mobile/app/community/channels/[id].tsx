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
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, StyleSheet, FlatList, RefreshControl, Alert,
  Pressable, ScrollView, Modal, KeyboardAvoidingView, Platform, Image,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { VideoView, useVideoPlayer } from 'expo-video';
import { LinearGradient } from 'expo-linear-gradient';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import { useLocalSearchParams, router } from 'expo-router';

import { api } from '@/lib/client';
import { ApiClientError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { gradientDirections, gradients } from '@/lib/theme/surfaces';
import ReportDialog, { type ReportReason } from '@/components/ReportDialog';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { reportContent, blockUser, unblockUser, listChannelMembers, muteChannel, savePost, unsavePost, votePost, applySanction, searchGifs, type ReportTargetType } from '@/lib/endpoints';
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
import UnreadDivider from '@/lib/motion/UnreadDivider';
import ProfileAvatar from '@/components/ProfileAvatar';
import { haptics } from '@/lib/haptics';
import { decryptFile, decryptReply, encryptEdit, encryptFile, encryptForChannel, encryptReaction, getChannelKey, subscribeToChannel } from '@/lib/e2eSession';
import { decryptMessage, encryptMessage, getCachedConversationKey, threadAad } from '@/lib/e2e';
import { storageDelete, storageGet, storageSet } from '@/lib/storage';
import { indexMessage, removeIndexed, reindexMessage } from '@/lib/messageIndex';
import { extractFirstUrl, previewForText, type LinkPreview } from '@/lib/linkPreview';
import { getCachedMedia, putCachedMedia } from '@/lib/mediaCache';
import { useSession } from '@/lib/session';
import { newIdempotencyKey } from '@/lib/idempotency';

interface PostAttachment {
  id: string;
  mimeCiphertext: string;
  nameCiphertext: string;
  fileKeySealed: string;
  byteSize: number;
}

interface Post {
  id: string;
  author: { id: string; displayName: string; avatarUrl: string | null; cookedCount: number };
  kind: string;
  recipeId: string | null;
  text: string | null;
  /** E2E envelope from the server; decrypted into `plain` for render. */
  ciphertext?: string | null;
  encryptionMeta?: string | null;
  /** Decrypted locally (never sent back). */
  plain?: string | null;
  mediaUrls: string[];
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  pinned: boolean;
  parentId?: string | null;
  /** The sender's own message id, bound into the AAD. */
  clientId?: string | null;
  editedAt?: string | null;
  editCount?: number;
  replyCount?: number;
  /** Net votes (server-maintained). */
  score?: number;
  /** Grouped chips: tag is opaque, ciphertext is the encrypted emoji. */
  reactions?: Array<{ tag: string; count: number; mine: boolean; ciphertext: string; emoji?: string | null }>;
  /** Encrypted attachments (mime/name are ciphertext). A message may carry
   *  several; each is decrypted independently. */
  attachments?: PostAttachment[];
  /** True when reports hid this post pending a moderator decision. */
  underReview?: boolean;
  /** Local only: an optimistic row that has not reached the server yet. */
  pending?: boolean;
  createdAt: string;
}

interface Comment {
  id: string;
  authorId: string;
  body: string;
  createdAt: string;
}

export default function ChannelFeedScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const theme = useTheme();
  const { user } = useSession();
  const viewerId = user?.id ?? '';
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
  // Phase 1: reactions (quick row + picker), edit, delete, thread panel and the
  // per-message action sheet.
  const [menuFor, setMenuFor] = useState<Post | null>(null);
  const [editing, setEditing] = useState<{ post: Post; text: string } | null>(null);
  const [threadFor, setThreadFor] = useState<Post | null>(null);
  const [replies, setReplies] = useState<Post[]>([]);
  const [replyDraft, setReplyDraft] = useState('');
  const [pickerFor, setPickerFor] = useState<Post | null>(null);
  // Sanction sheet: a moderator acts on an author straight from a message.
  const [sanctionFor, setSanctionFor] = useState<Post | null>(null);
  const [sanctionKind, setSanctionKind] = useState<'warn' | 'silence' | 'suspend' | 'ban'>('warn');
  const [sanctionBusy, setSanctionBusy] = useState(false);
  // 'new' (default) or 'top' (by net votes) — Reddit's two useful orders.
  const [sort, setSort] = useState<'new' | 'top'>('new');
  // Phase 2 media: each encrypted attachment, decrypted on this device into
  // an object URL for preview, keyed by attachment id.
  const [attachments, setAttachments] = useState<Record<string, { url: string; mime: string; name: string }>>({});
  const [attaching, setAttaching] = useState(false);
  // The id of the message just sent: the attach button uploads to it (an
  // attachment belongs to one message, so it is chosen after sending).
  const [lastSentId, setLastSentId] = useState<string | null>(null);
  // Where this cook left off last time. Fetched ONCE before the first read
  // mark, so the "new messages" divider stays put for this visit.
  const [seenUntil, setSeenUntil] = useState<string | null>(null);
  const dividerPlaced = useRef(false);
  // Whether this device can read the channel: 'ok', or 'missing' when the
  // channel is encrypted but no key reached this device (a member who joined
  // after the key was made, or a fresh install). `channelMembers` is the
  // roster used to seal the key when sharing it.
  const [keyState, setKeyState] = useState<'unknown' | 'ok' | 'missing'>('unknown');
  const [channelMembers, setChannelMembers] = useState<string[]>([]);
  const [sharingKey, setSharingKey] = useState(false);

  /** True for the single row where the "new messages" divider belongs: the
   *  newest post that is not newer than the previous read mark. */
  const showNewDivider = useCallback((item: Post, index: number): boolean => {
    if (!seenUntil || index === 0) return false;
    if (new Date(item.createdAt).getTime() > new Date(seenUntil).getTime()) return false;
    const newer = posts[index - 1];
    return Boolean(newer && new Date(newer.createdAt).getTime() > new Date(seenUntil).getTime());
  }, [posts, seenUntil]);
  // Polling: the open channel refreshes quietly while it is on screen (no
  // spinner), which is the Workers-friendly update path before SSE.
  const [typers, setTypers] = useState<string[]>([]);
  // Phase 3: my vote per post, saved ids and mention suggestions.
  const [myVotes, setMyVotes] = useState<Record<string, number>>({});
  const [savedIds, setSavedIds] = useState<string[]>([]);
  // GIF picker (Phase 7): the grid and its query, loaded only while open.
  const [gifOpen, setGifOpen] = useState(false);
  const [gifQuery, setGifQuery] = useState('');
  const [gifResults, setGifResults] = useState<Array<{ id: string; url: string; previewUrl: string; title: string }>>([]);
  const [gifAvailable, setGifAvailable] = useState<boolean | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [roster, setRoster] = useState<Array<{ id: string; displayName: string; online?: boolean }>>([]);
  // Phase 5: the feed answered 402 because this channel is paid and this cook
  // has no active subscription. Renders the paywall in place of the feed.
  const [paywalled, setPaywalled] = useState(false);

  const load = useCallback(async (_opts: { quiet?: boolean } = {}) => {
    if (!id) return;
    try {
      const res = await api.get<{ data: Post[]; canModerate?: boolean }>(`/channels/${id}/posts${sort === 'top' ? '?sort=top' : ''}`);
      // Resolve the conversation key ONCE for the whole page. Every decrypt
      // used to look it up on its own, which meant one keychain read per
      // message per refresh; now the key (or its absence) is decided here and
      // every row reuses it. getChannelKey also prefers the channel's EXISTING
      // key over minting a new one, which is what made a member's own sent
      // messages unreadable.
      const memberIds = roster.map((m) => m.id);
      const key = await getChannelKey(id, memberIds).catch(() => null);
      // No key on this device although the channel is locked: it already has a
      // key held by other members. Say so, and offer to ask one of them to
      // share it, instead of a bare "encrypted" that looks like a bug.
      setKeyState(key ? 'ok' : 'missing');
      setChannelMembers(memberIds);
      // Decrypt locally: the server stored an envelope it cannot open. A post
      // this device holds no key for stays locked rather than showing garbage.
      const rows = await Promise.all((res.data ?? []).map(async (p) => ({
        ...p,
        // The AAD binds the SENDER's client id (the row id is unknown at
        // encrypt time), so that is the id used to decrypt.
        plain: p.ciphertext
          ? (key
            ? await decryptMessage(p.ciphertext, key, { channelId: id, senderId: p.author.id, messageId: p.clientId ?? p.id, kind: 'post' }).catch(() => null)
            : null)
          : p.text,
        // Reaction chips are encrypted too; the tag lets us group without
        // knowing the emoji. One member's copy is enough to render the chip.
        reactions: await Promise.all((p.reactions ?? []).map(async (r) => ({
          ...r,
          emoji: key
            ? await decryptMessage(r.ciphertext, key, { channelId: id, senderId: p.author.id, messageId: p.id, kind: 'reaction' }).catch(() => null)
            : null,
        }))),
      })));
      setPosts(rows);
      // Offline search (Phase 7): remember what this device just decrypted in
      // the local encrypted index. Best-effort; a full index never blocks the feed.
      void Promise.all(rows
        .filter((p) => p.plain)
        .map((p) => indexMessage({
          id: p.id, channelId: id, senderId: p.author.id, senderName: p.author.displayName,
          text: p.plain ?? '', createdAt: p.createdAt,
        })))
        .catch(() => undefined);
      setCanModerate(Boolean(res.canModerate));
      setError(null);
      // "New messages" divider: remember where this cook left off BEFORE the
      // read mark below moves it forward. Only the first load of a visit sets it.
      if (!dividerPlaced.current) {
        dividerPlaced.current = true;
        const prev = await api.get<{ lastReadAt: string | null }>(`/channels/${id}/read`).catch(() => null);
        setSeenUntil(prev?.lastReadAt ?? null);
      }
      // Opening a channel reads it: clears its unread badge.
      void api.post(`/channels/${id}/read`, {}).catch(() => undefined);
    } catch (e) {
      // A paid channel answers 402 for non-subscribers. That is not an error
      // state: it is the paywall, with the channel's own name and plan list.
      if (e instanceof ApiClientError && e.isSubscriptionRequired) {
        setPaywalled(true);
        setPosts([]);
        setError(null);
      } else {
        setError(e instanceof Error ? e.message : 'Failed to load');
      }
    } finally {
      setLoaded(true);
    }
  }, [id, sort]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live updates over Server-Sent Events: the server pushes ids as messages
  // land and we refetch (and decrypt) quietly. Replaces 10s polling.
  useEffect(() => {
    if (!id || menuFor || editing || threadFor) return;
    const unsubscribe = subscribeToChannel(id, { onEvent: () => { void load({ quiet: true }); } });
    return unsubscribe;
  }, [id, load, menuFor, editing, threadFor]);

  // Who is typing: poll the ephemeral presence list, and announce while there
  // is unsent text in the composer (debounced by the KV TTL).
  useEffect(() => {
    if (!id) return;
    let alive = true;
    const tick = async () => {
      try {
        const res = await api.get<{ data: string[] }>(`/channels/${id}/typing`);
        if (alive) setTypers(res.data ?? []);
      } catch { /* presence is best-effort */ }
    };
    void tick();
    const timer = setInterval(tick, 5_000);
    return () => { alive = false; clearInterval(timer); };
  }, [id]);
  useEffect(() => {
    if (!id || !draft.trim()) return;
    const timer = setTimeout(() => { void api.post(`/channels/${id}/typing`, {}).catch(() => undefined); }, 300);
    return () => clearTimeout(timer);
  }, [draft, id]);

  // GIF search, debounced, only while the picker is open. `available: false`
  // (no provider key on this deployment) closes it with a plain explanation.
  useEffect(() => {
    if (!gifOpen) return;
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        const res = await searchGifs(gifQuery);
        if (!alive) return;
        setGifAvailable(res.available);
        setGifResults(res.data ?? []);
        if (!res.available) setGifOpen(false);
      } catch { /* offline: keep the last grid */ }
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [gifOpen, gifQuery]);

  /** Send a picked GIF as its URL: it renders inline like any image link. */
  const sendGif = useCallback(async (url: string) => {
    if (!id || !viewerId) return;
    setGifOpen(false);
    const messageId = crypto.randomUUID();
    const envelope = await encryptForChannel(id, viewerId, messageId, url, 'post');
    if (!envelope) { Alert.alert(t('community.noEncryptionKey')); return; }
    try {
      await api.post(`/channels/${id}/posts`, { kind: 'text', clientId: messageId, ...envelope });
      void load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, [id, viewerId, load]);

  // The roster a mention autocomplete searches. Fetched once per channel.
  useEffect(() => {
    if (!id) return;
    void listChannelMembers(id).then((r) => setRoster(r.data)).catch(() => setRoster([]));
  }, [id]);

  /** Track an in-progress @mention from the composer text. */
  const onChangeDraft = useCallback((text: string) => {
    setDraft(text);
    const m = /(?:^|\s)@([\p{L}\p{N}_-]{0,32})$/u.exec(text);
    setMentionQuery(m?.[1] ?? null);
  }, []);

  const mentionMatches = mentionQuery === null
    ? []
    : roster.filter((r) => r.displayName.toLowerCase().includes(mentionQuery.toLowerCase())).slice(0, 6);

  /** Replace the in-progress @mention with the picked cook's name, and record
   *  the id so the POST can send it (the server cannot read the text). */
  const [mentionedIds, setMentionedIds] = useState<string[]>([]);
  const pickMention = useCallback((cook: { id: string; displayName: string }) => {
    setDraft((d) => d.replace(/@[\p{L}\p{N}_-]*$/u, `@${cook.displayName} `));
    setMentionedIds((prev) => (prev.includes(cook.id) ? prev : [...prev, cook.id]));
    setMentionQuery(null);
  }, []);

  // Drafts are per conversation and stay on THIS device: a half-written
  // message is the most private text there is, so it is never sent to the
  // server. Restored when the channel reopens, cleared when it is sent.
  const draftKey = useCallback((channelId: string) => `choply.draft.${viewerId}.${channelId}`, [viewerId]);
  useEffect(() => {
    if (!id || !viewerId) return;
    void storageGet(draftKey(id)).then((saved) => { if (saved) setDraft(saved); });
  }, [draftKey, id, viewerId]);
  useEffect(() => {
    if (!id || !viewerId) return;
    const timer = setTimeout(() => {
      if (draft) void storageSet(draftKey(id), draft);
      else void storageDelete(draftKey(id));
    }, 400);
    return () => clearTimeout(timer);
  }, [draft, draftKey, id, viewerId]);

  const publish = useCallback(async () => {
    if (!draft.trim() || !id || !viewerId) return;
    const text = draft.trim();
    try {
      // The message id is generated here so it can be bound into the AAD
      // before the server assigns one: a ciphertext can then never be
      // replayed under a different post id.
      const messageId = newIdempotencyKey();
      const envelope = await encryptForChannel(id, viewerId, messageId, text, 'post');
      if (!envelope) {
        Alert.alert(t('community.couldNotPost'), t('community.noEncryptionKey'));
        return;
      }
      // Show it at once, the way a chat app does: the row appears under its
      // client id with the plaintext this device just wrote, so the cook never
      // waits for a round-trip (or a decrypt) to see their own message. The
      // refresh below replaces it with the server's row.
      const optimistic: Post = {
        id: messageId,
        clientId: messageId,
        author: { id: viewerId, displayName: user?.displayName ?? '', avatarUrl: user?.avatarUrl ?? null, cookedCount: 0 },
        kind: 'text', recipeId: null, text: null, plain: text,
        mediaUrls: [], likeCount: 0, commentCount: 0, likedByMe: false, pinned: false,
        createdAt: new Date().toISOString(), pending: true,
      };
      setPosts((prev) => [optimistic, ...prev]);
      setDraft('');
      const post = await api.post<{ id: string }>(`/channels/${id}/posts`, {
        kind: 'text',
        text: undefined,
        ciphertext: envelope.ciphertext,
        encryptionMeta: envelope.encryptionMeta,
        clientId: messageId,
        mentionedUserIds: mentionedIds.length ? mentionedIds : undefined,
      });
      // F12 funnel: a created channel is only interesting if it gets content.
      track(ANALYTICS_EVENTS.channelPostAdded, { channel_id: id, post_id: post.id });
      setLastSentId(post.id);
      void load({ quiet: true });
    } catch (e) {
      // The send failed: drop the optimistic row and hand the text back so it
      // is not lost, then say what went wrong.
      setPosts((prev) => prev.filter((p) => !p.pending));
      setDraft((d) => (d ? d : text));
      Alert.alert(t('community.couldNotPost'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, [draft, id, load, mentionedIds, user?.displayName, user?.avatarUrl, viewerId]);

  const toggleLike = useCallback(async (post: Post) => {
    try {
      const res = await api.post<{ likeCount: number }>(`/posts/${post.id}/like`, {});
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, likeCount: res.likeCount, likedByMe: !p.likedByMe } : p)));
    } catch {
      /* best-effort */
    }
  }, []);

  /** React with one emoji, or toggle it off when it is already mine. The emoji
   *  is encrypted client-side; only its keyed tag reaches the server. */
  const react = useCallback(async (post: Post, emoji: string) => {
    if (!id || !viewerId) return;
    const mine = (post.reactions ?? []).find((r) => r.mine && r.emoji === emoji);
    try {
      if (mine) {
        await api.del(`/posts/${post.id}/reactions/${mine.tag}`);
      } else {
        const payload = await encryptReaction(id, viewerId, post.id, emoji);
        if (!payload) { Alert.alert(t('community.couldNotReact'), t('community.noEncryptionKey')); return; }
        await api.post(`/posts/${post.id}/reactions`, payload);
      }
      setMenuFor(null);
      setPickerFor(null);
      void load();
    } catch (e) {
      Alert.alert(t('community.couldNotReact'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, [id, load, viewerId]);

  /** Save an edit. The edit count is bound into the AAD, so the server can
   *  never serve an older ciphertext as the newest version. */
  const saveEdit = useCallback(async () => {
    if (!editing || !id || !viewerId) return;
    const text = editing.text.trim();
    if (!text) return;
    const nextCount = (editing.post.editCount ?? 0) + 1;
    try {
      const envelope = await encryptEdit(id, viewerId, editing.post.id, text, nextCount);
      if (!envelope) { Alert.alert(t('community.couldNotEdit'), t('community.noEncryptionKey')); return; }
      await api.request(`/posts/${editing.post.id}`, {
        method: 'PATCH',
        body: JSON.stringify(envelope),
      });
      // The local search index keeps the newest text (never the old one).
      void reindexMessage({
        id: editing.post.id, channelId: id, senderId: viewerId, senderName: editing.post.author.displayName,
        text, createdAt: editing.post.createdAt,
      }).catch(() => undefined);
      setEditing(null);
      void load();
    } catch (e) {
      Alert.alert(t('community.couldNotEdit'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, [editing, id, load, viewerId]);

  const deleteMessage = useCallback((post: Post) => {
    Alert.alert(t('community.removePostTitle'), t('community.removePostBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await api.del(`/posts/${post.id}`);
            // A deleted message must not survive in search.
            void removeIndexed(post.id, id ?? '').catch(() => undefined);
            setMenuFor(null);
            void load();
          } catch (e) {
            Alert.alert(t('community.couldNotDelete'), e instanceof Error ? e.message : t('common.unknown'));
          }
        },
      },
    ]);
  }, [load]);

  /** Open the thread panel for one message (replies are posts with parentId).
   *
   *  The parent's aad is its ROW id: that is what the server stores as
   *  parent_id, so it is what a reply's AAD was bound to and what a reader can
   *  rebuild from the stored row. It used to be `clientId ?? id` here and
   *  `clientId ?? id` at send time, but the row id always exists for a fetched
   *  parent, so the two could disagree and every reply became unreadable. */
  const openReplies = useCallback(async (post: Post) => {
    try {
      const res = await api.get<{ data: Post[] }>(`/posts/${post.id}/replies`);
      const rows = await Promise.all((res.data ?? []).map(async (p) => ({
        ...p,
        plain: p.ciphertext ? await decryptReply(id!, post.id, { id: p.clientId ?? p.id, senderId: p.author.id, ciphertext: p.ciphertext }) : p.text,
      })));
      setReplies(rows);
      setThreadFor(post);
    } catch (e) {
      Alert.alert(t('community.thread'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, [id]);

  const sendReply = useCallback(async () => {
    if (!threadFor || !replyDraft.trim() || !id || !viewerId) return;
    const messageId = newIdempotencyKey();
    try {
      const envelope = await encryptForChannel(
        id, viewerId, messageId, replyDraft.trim(), 'post', [], threadAad(threadFor.id),
      );
      if (!envelope) { Alert.alert(t('community.couldNotPost'), t('community.noEncryptionKey')); return; }
      await api.post(`/channels/${id}/posts`, {
        kind: 'text', parentId: threadFor.id, clientId: messageId,
        ciphertext: envelope.ciphertext, encryptionMeta: envelope.encryptionMeta,
      });
      setReplyDraft('');
      void openReplies(threadFor);
      void load();
    } catch (e) {
      Alert.alert(t('community.couldNotPost'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, [id, load, openReplies, replyDraft, threadFor, viewerId]);

  /** Share this channel's key with every member device that lacks it. Only a
   *  device that already holds the key can do this; the API re-checks that the
   *  caller is a member before accepting a grant. */
  const shareChannelKey = useCallback(async () => {
    if (!id || sharingKey) return;
    setSharingKey(true);
    try {
      const { grantKeyToNewMembers } = await import('@/lib/e2eSession');
      const granted = await grantKeyToNewMembers(id, channelMembers);
      Alert.alert(
        t('community.keySharedTitle'),
        granted > 0 ? t('community.keySharedBody', { count: granted }) : t('community.keyNothingToShare'),
      );
      void load();
    } catch (e) {
      Alert.alert(t('community.keyShareFailedTitle'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setSharingKey(false);
    }
  }, [channelMembers, id, load, sharingKey]);

  const quote = useCallback((post: Post) => {
    const quoted = (post.plain ?? post.text ?? '').split('\n').map((l) => `> ${l}`).join('\n');
    setDraft((d) => `${quoted}\n${d}`);
    setMenuFor(null);
  }, []);

  /** Up/down vote; voting the same value again toggles it off. */
  const vote = useCallback(async (post: Post, value: 1 | -1) => {
    try {
      const res = await votePost(post.id, (myVotes[post.id] ?? 0) === value ? 0 : value);
      setMyVotes((prev) => ({ ...prev, [post.id]: res.myVote }));
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, score: res.score } : p)));
    } catch (e) {
      Alert.alert(t('community.couldNotVote'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, [myVotes]);

  const toggleSave = useCallback(async (post: Post) => {
    const saved = savedIds.includes(post.id);
    try {
      if (saved) { await unsavePost(post.id); setSavedIds((prev) => prev.filter((x) => x !== post.id)); }
      else { await savePost(post.id); setSavedIds((prev) => [...prev, post.id]); }
      setMenuFor(null);
    } catch (e) {
      Alert.alert(t('community.couldNotSave'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, [savedIds]);

  const mute = useCallback(async () => {    if (!id) return;
    try {
      await muteChannel(id, new Date(Date.now() + 8 * 3_600_000).toISOString());
      Alert.alert(t('community.muteChannel'), t('community.channelMuted'));
    } catch (e) {
      Alert.alert(t('community.couldNotMute'), e instanceof Error ? e.message : t('common.unknown'));
    }
    setMenuFor(null);
  }, [id]);

  /** Apply a sanction to a message's author. A temporary silence/suspend by
   *  default: a permanent ban is a deliberate choice in the sheet. */
  const applyAuthorSanction = useCallback(async () => {
    if (!sanctionFor || !id || sanctionBusy) return;
    setSanctionBusy(true);
    try {
      await applySanction({
        userId: sanctionFor.author.id,
        channelId: id,
        kind: sanctionKind,
        expiresAt: sanctionKind === 'ban' ? undefined : new Date(Date.now() + 24 * 3_600_000).toISOString(),
      });
      Alert.alert(t('moderation.sanctionApplied'), t(`moderation.kind_${sanctionKind}` as never));
      setSanctionFor(null);
      void load({ quiet: true });
    } catch (e) {
      Alert.alert(t('moderation.actionFailed'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setSanctionBusy(false);
    }
  }, [id, load, sanctionBusy, sanctionFor, sanctionKind]);

  /** Decrypt attachments for inline preview: fetch ciphertext, open the
   *  sealed file key, decrypt the bytes, hand them to the renderer as blob
   *  URLs. Runs at most once per attachment (cached in `attachments`). */
  const openAttachment = useCallback(async (post: Post, attachment: PostAttachment) => {
    if (!id || attachments[attachment.id]) return;
    try {
      const key = await getCachedConversationKey(id);
      if (!key) return;
      const aad = { channelId: id, senderId: post.author.id, messageId: post.id, kind: 'post' as const };
      // Metadata first: mime and name are encrypted too.
      const [mime, name] = await Promise.all([
        decryptMessage(attachment.mimeCiphertext, key, { ...aad, extra: 'mime' }),
        decryptMessage(attachment.nameCiphertext, key, { ...aad, extra: 'name' }),
      ]);
      // Thumbnail cache: decrypted bytes were already produced on this device
      // once, so skip the download + decrypt entirely on a hit.
      const cached = await getCachedMedia(attachment.id, mime);
      if (cached) {
        setAttachments((prev) => ({ ...prev, [attachment.id]: { url: cached, mime, name } }));
        return;
      }
      const res = await api.requestRaw(`/attachments/${attachment.id}`);
      if (!res.ok || !res.body) throw new Error(String(res.status));
      // Stream the ciphertext into the decryptor: memory stays bounded by one
      // frame instead of the whole file.
      const plain = await decryptFile(streamToAsyncIterable(res.body), attachment.fileKeySealed, key, {
        channelId: id, senderId: post.author.id, postId: post.id,
      });
      // Persist for the next visit; fall back to an in-memory URL if there is
      // no cache (web without the Cache API, or a read-only FS).
      const url = (await putCachedMedia(attachment.id, mime, plain)) ?? await bytesToUri(plain, mime);
      setAttachments((prev) => ({ ...prev, [attachment.id]: { url, mime, name } }));
    } catch {
      /* preview is best-effort; the message text still renders */
    }
  }, [attachments, id]);

  /** Pick images or videos, encrypt each, upload them to the message just sent. */
  const attachMedia = useCallback(async (postId: string) => {
    if (!id || !viewerId || attaching) return;
    setAttaching(true);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return;
      // Several at once: a message can carry more than one file.
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], quality: 0.9, allowsMultipleSelection: true, selectionLimit: 5 });
      if (picked.canceled || !picked.assets?.length) return;
      const key = await getCachedConversationKey(id);
      if (!key) { Alert.alert(t('community.couldNotAttach'), t('community.noEncryptionKey')); return; }
      for (const asset of picked.assets) {
        const bytes = new Uint8Array(await (await fetch(asset.uri)).arrayBuffer());
        const encrypted = await encryptFile(bytes, key, { channelId: id, senderId: viewerId, postId });
        const meta = await encryptMessage(asset.mimeType ?? 'application/octet-stream', key, { channelId: id, senderId: viewerId, messageId: postId, kind: 'post', extra: 'mime' });
        const name = await encryptMessage(asset.fileName ?? 'attachment', key, { channelId: id, senderId: viewerId, messageId: postId, kind: 'post', extra: 'name' });
        const form = new FormData();
        form.append('media', new Blob([toBlobPart(encrypted.ciphertext)], { type: 'application/octet-stream' }), 'blob.bin');
        form.append('mimeCiphertext', meta.ciphertext);
        form.append('nameCiphertext', name.ciphertext);
        form.append('fileKeySealed', encrypted.sealedFileKey);
        const res = await api.requestRaw(`/posts/${postId}/attachments`, { method: 'POST', body: form });
        if (!res.ok) throw new Error(String(res.status));
      }
      void load({ quiet: true });
    } catch (e) {
      Alert.alert(t('community.couldNotAttach'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setAttaching(false);
    }
  }, [attaching, id, load, viewerId]);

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
      {/* The wash sits behind everything, the bar above it: an absolute fill
          rendered after the top bar used to paint over the chrome, which is
          why the navbar disappeared inside a channel. */}
      <LinearGradient
        colors={gradients(theme, theme.mode).page}
        {...gradientDirections.toBottom}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <ChoplyTopBar channelId={id} />
      <FlatList
        style={styles.root}
        contentContainerStyle={[styles.content, { paddingTop: spacing[3] }]}
        data={posts}
        keyExtractor={(p) => p.id}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <View style={styles.header}>
            {/* Channel head, Discord's way: # and the name on one line, the
                topic/meta under it, and the channel tools (search, sort) as
                plain glyphs on the right. No hero, no display face. */}
            <Reveal>
              <View style={styles.titleRow}>
                <Icon name="hash" size={24} color={theme.textSecondary} />
                <View style={styles.titleCopy}>
                  <AppText variant="title" numberOfLines={1}>{name ?? t('community.channel')}</AppText>
                </View>
                <Pressable
                  onPress={() => router.push({ pathname: '/community/search', params: { id: id ?? '', name: name ?? '' } } as never)}
                  accessibilityRole="button"
                  accessibilityLabel={t('community.searchMessages')}
                  hitSlop={8}
                  style={styles.titleAction}
                >
                  <Icon name="search" size={20} color={theme.text} />
                </Pressable>
                <Pressable
                  onPress={() => { haptics.selection(); setSort(sort === 'new' ? 'top' : 'new'); }}
                  accessibilityRole="button"
                  accessibilityLabel={sort === 'new' ? t('community.sortNew') : t('community.sortTop')}
                  hitSlop={6}
                  style={styles.titleAction}
                >
                  <Icon name="arrow-up-down" size={20} color={theme.text} />
                </Pressable>
              </View>
              <View style={styles.channelMeta}>
                <Icon name="lock" size={14} color={theme.textSecondary} />
                <Meta numberOfLines={1}>
                  {t('community.encryptedMeta')}
                  {roster.length ? ` · ${t('community.onlineCount', { online: roster.filter((m) => m.online).length, total: roster.length })}` : ''}
                  {posts.length === 0
                    ? ` · ${t('community.noPostsYet')}`
                    : ` · ${posts.length} ${posts.length === 1 ? 'post' : 'posts'}`}
                  {` · ${sort === 'new' ? t('community.sortNew') : t('community.sortTop')}`}
                </Meta>
              </View>
            </Reveal>

            {/* The composer, Discord's way: one rounded bar. A "+" opens the
                attach actions on the left, the field fills the middle, and the
                send arrow sits at the right edge, tinted only when there is
                something to send. */}
            <View style={[styles.composerBox, { borderColor: theme.border, backgroundColor: theme.surface }]}>
              <Pressable
                onPress={() => { haptics.selection(); void attachMedia(lastSentId ?? ''); }}
                disabled={!lastSentId || attaching}
                accessibilityRole="button"
                accessibilityLabel={t('community.attachMedia')}
                hitSlop={6}
                style={[styles.composerAction, { opacity: lastSentId ? 1 : 0.4 }]}
              >
                <Icon name="plus" size={20} color={theme.text} />
              </Pressable>
              <Input
                value={draft}
                onChangeText={onChangeDraft}
                placeholder={t('community.sharePlaceholder')}
                accessibilityLabel={t('community.sharePlaceholder')}
                multiline
                style={styles.composerInput}
              />
              <Pressable
                onPress={() => { haptics.selection(); setGifOpen(true); }}
                accessibilityRole="button"
                accessibilityLabel={t('community.gif')}
                hitSlop={6}
                style={styles.composerAction}
              >
                <Icon name="image" size={20} color={theme.text} />
              </Pressable>
              <Pressable
                onPress={() => void publish()}
                disabled={!draft.trim()}
                accessibilityRole="button"
                accessibilityLabel={t('community.post')}
                style={styles.composerAction}
              >
                <Icon name="arrow-up" size={20} color={draft.trim() ? theme.primary : theme.textSecondary} />
              </Pressable>
            </View>
            {/* Mention autocomplete: the client resolves @name against the
                roster because the server cannot read the message text. */}
            {mentionMatches.length > 0 ? (
              <View style={[styles.mentionList, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                {mentionMatches.map((m) => (
                  <Pressable
                    key={m.id}
                    onPress={() => pickMention(m)}
                    accessibilityRole="button"
                    accessibilityLabel={`@${m.displayName}`}
                    style={styles.mentionRow}
                  >
                    <AppText variant="captionStrong">@{m.displayName}</AppText>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {typers.length > 0 ? (
              <View style={styles.typingRow}>
                <View style={styles.typingDots}>
                  {[0, 1, 2].map((i) => <View key={i} style={[styles.typingDot, { backgroundColor: theme.textSecondary }]} />)}
                </View>
                <Meta>{t('community.typing', { count: typers.length })}</Meta>
              </View>
            ) : null}

            {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
            {!loaded ? <SkeletonList rows={3} /> : null}
            {/* The channel is encrypted but this device holds no key: say what
                that means and give the one action that fixes it. */}
            {keyState === 'missing' ? (
              <View style={[styles.keyBanner, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
                <Icon name="lock" size={18} color={theme.textSecondary} />
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText variant="captionStrong">{t('community.noKeyTitle')}</AppText>
                  <Meta>{t('community.noKeyBody')}</Meta>
                </View>
                <Button
                  label={t('community.shareKey')}
                  small
                  inline
                  variant="outline"
                  loading={sharingKey}
                  onPress={() => void shareChannelKey()}
                />
              </View>
            ) : null}
            {/* Paid channel, no active subscription: the paywall is the
                content. The composer stays hidden with the feed. */}
            {paywalled ? (
              <View style={[styles.paywall, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                <Icon name="lock" size={24} color={theme.text} />
                <AppText variant="titleMedium">{t('community.paidChannel')}</AppText>
                <Meta>{t('community.paidChannelBody')}</Meta>
                <Button
                  label={t('community.subscribe')}
                  variant="action"
                  onPress={() => router.push({ pathname: '/community/channels/subscribe', params: { id: id ?? '', name: name ?? '' } } as never)}
                  style={{ alignSelf: 'stretch' }}
                />
                {/* The channel's own staff are not subscribers: they get in
                    without paying (the API checks the role, not this button). */}
                <Button
                  label={t('community.openChannel')}
                  variant="outline"
                  onPress={() => { setPaywalled(false); void load(); }}
                  style={{ alignSelf: 'stretch' }}
                />
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          error || !loaded || paywalled ? null : <EmptyState icon="message-circle" title={t('community.noPostsYet')} />
        }
        renderItem={({ item, index }) => (
          <Reveal index={index} distance={8}>
            {/* "New messages" divider: the list is newest-first, so it sits
                above the first post at or below the previous read mark. */}
            {showNewDivider(item, index) ? <UnreadDivider label={t('community.newMessages')} /> : null}
            {/* Date separator, Discord's way: a full date in small tracked
                caps on a rule, once per day. The list is newest-first, so the
                separator belongs above the FIRST post of each day, which is
                where the day changes when read top-down. */}
            {new Date(item.createdAt).toDateString() !== new Date(posts[index - 1]?.createdAt ?? item.createdAt).toDateString() ? (
              <View style={styles.dateRow}>
                <View style={[styles.dateRule, { backgroundColor: theme.border }]} />
                <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>
                  {new Date(item.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                </AppText>
                <View style={[styles.dateRule, { backgroundColor: theme.border }]} />
              </View>
            ) : null}
            <View style={[styles.post, { borderBottomColor: theme.border }]}>
              {/* Discord's message anatomy: the avatar in the gutter, a
                  header line (name · time) with the body under it. The whole
                  header is the message's menu target. */}
              <View style={styles.postRow}>
                <ProfileAvatar uri={item.author.avatarUrl} name={item.author.displayName} size={36} />
                <View style={styles.postMain}>
                  <Pressable
                    onPress={() => { haptics.selection(); setMenuFor(item); }}
                    onLongPress={() => { haptics.selection(); setMenuFor(item); }}
                    accessibilityRole="button"
                    accessibilityLabel={t('community.messageActions')}
                    style={styles.postHead}
                  >
                    <AppText variant="captionStrong" numberOfLines={1} style={styles.postName}>{item.author.displayName}</AppText>
                    <AppText tabular style={[typeScale.caption, { color: theme.textSecondary }]}>
                      {new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </AppText>
                    {item.pinned ? <Icon name="pin" size={14} color={theme.textSecondary} /> : null}
                    {item.editedAt ? (
                      <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{`(${t('community.edited')})`}</AppText>
                    ) : null}
                    {/* Sending state: a small dimmed mark beside the time,
                        never colour alone. */}
                    {item.pending ? (
                      <Icon name="hourglass" size={14} color={theme.textSecondary} />
                    ) : null}
                  </Pressable>

              {editing?.post.id === item.id ? (
                <View style={styles.editBox}>
                  <Input
                    value={editing.text}
                    onChangeText={(text) => setEditing({ post: item, text })}
                    multiline
                    autoFocus
                    accessibilityLabel={t('community.editMessage')}
                  />
                  <View style={styles.editActions}>
                    <Button label={t('common.cancel')} variant="quiet" small onPress={() => setEditing(null)} />
                    <Button label={t('common.save')} variant="action" small onPress={() => void saveEdit()} />
                  </View>
                </View>
              ) : (
                <>
                  {item.plain ? <AppText variant="bodyLarge">{item.plain}</AppText> : null}
                  {item.plain ? <LinkPreviewCard text={item.plain} active={index < 8} /> : null}
                  {item.underReview ? (
                    <View style={styles.lockedRow}>
                      <Icon name="shield-check" size={14} color={theme.textSecondary} />
                      <Meta>{t('moderation.underReview')}</Meta>
                    </View>
                  ) : null}
                  {item.ciphertext && !item.plain ? (
                    <View style={styles.lockedRow}>
                      <Icon name="lock" size={14} color={theme.textSecondary} />
                      <Meta>{t('community.encryptedNoKey')}</Meta>
                    </View>
                  ) : null}
                </>
              )}

              {/* Encrypted attachments: each decrypted on demand into a blob
                  URL. Images preview inline; video and files show a chip. */}
              {(item.attachments ?? []).map((att) => (
                <AttachmentPreview
                  key={att.id}
                  attachment={att}
                  resolved={attachments[att.id]}
                  onOpen={() => void openAttachment(item, att)}
                />
              ))}

              {/* Grouped reaction chips. The emoji was decrypted on this device;
                  the tag is what the server grouped by. */}
              {(item.reactions ?? []).length > 0 ? (
                <View style={styles.chipRow}>
                  {(item.reactions ?? []).map((r) => (
                    <MotionPressable
                      key={r.tag}
                      onPress={() => { haptics.selection(); void react(item, r.emoji ?? ''); }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: r.mine }}
                      accessibilityLabel={`${r.emoji ?? '?'} ${r.count}`}
                      style={[
                        styles.chip,
                        { borderColor: r.mine ? theme.primary : theme.border, backgroundColor: r.mine ? theme.primarySoft : theme.surface },
                      ]}
                    >
                      <AppText>{r.emoji ?? '🔒'}</AppText>
                      <AppText tabular style={[typeScale.captionStrong, { color: theme.text }]}>{r.count}</AppText>
                    </MotionPressable>
                  ))}
                </View>
              ) : null}

              {/* Thread affordance: how many replies exist under this message. */}
              {(item.replyCount ?? 0) > 0 ? (
                <MotionPressable
                  onPress={() => { haptics.selection(); void openReplies(item); }}
                  accessibilityRole="button"
                  accessibilityLabel={t('community.thread')}
                  style={styles.replyLine}
                >
                  <Icon name="corner-down-right" size={14} color={theme.primaryText} />
                  <AppText style={[typeScale.captionStrong, { color: theme.primaryText }]}>
                    {t(item.replyCount === 1 ? 'community.repliesOne' : 'community.repliesCount', { count: item.replyCount ?? 0 })}
                  </AppText>
                </MotionPressable>
              ) : null}

              {item.recipeId ? (
                <View style={styles.handOff}>
                  <Button label={t('community.addRecipeToLibrary')} variant="outline" small onPress={() => addToLibrary(item)} />
                  <Button label={t('community.addToCart')} variant="quiet" small onPress={() => addToCart(item)} />
                </View>
              ) : null}

              <View style={styles.actionRow}>
                {/* Reddit-style vote: up, score, down. */}
                <View style={styles.voteGroup}>
                  <MotionPressable
                    onPress={() => { haptics.selection(); void vote(item, 1); }}
                    accessibilityRole="button"
                    accessibilityLabel={t('community.upvote')}
                    accessibilityState={{ selected: myVotes[item.id] === 1 }}
                    style={styles.action}
                  >
                    <Icon name="arrow-up" size={18} color={myVotes[item.id] === 1 ? theme.primaryText : theme.textSecondary} />
                  </MotionPressable>
                  <AppText tabular style={[typeScale.captionStrong, { color: theme.text }]}>{item.score ?? 0}</AppText>
                  <MotionPressable
                    onPress={() => { haptics.selection(); void vote(item, -1); }}
                    accessibilityRole="button"
                    accessibilityLabel={t('community.downvote')}
                    accessibilityState={{ selected: myVotes[item.id] === -1 }}
                    style={styles.action}
                  >
                    <Icon name="arrow-up" size={18} color={myVotes[item.id] === -1 ? theme.primaryText : theme.textSecondary} />
                  </MotionPressable>
                </View>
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
                {/* The menu itself stays reachable after the header moved:
                    one quiet overflow control at the end of the action row. */}
                <MotionPressable
                  onPress={() => { haptics.selection(); setMenuFor(item); }}
                  accessibilityRole="button"
                  accessibilityLabel={t('community.messageActions')}
                  hitSlop={8}
                  style={styles.action}
                >
                  <Icon name="dots-three" size={18} color={theme.textSecondary} />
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
              </View>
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

      {/* Per-message actions: the Slack hover menu, as a bottom sheet. */}
      <BottomSheet visible={menuFor !== null} onClose={() => setMenuFor(null)} title={t('community.messageActions')}>
        {menuFor ? (
          <>
            {/* Quick reactions: one tap adds/removes. */}
            <View style={styles.quickRow}>
              {QUICK_EMOJI.map((e) => (
                <Pressable
                  key={e}
                  onPress={() => void react(menuFor, e)}
                  accessibilityRole="button"
                  accessibilityLabel={e}
                  style={[styles.quickEmoji, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}
                >
                  <AppText style={styles.quickEmojiText}>{e}</AppText>
                </Pressable>
              ))}
              <Pressable
                onPress={() => { setPickerFor(menuFor); setMenuFor(null); }}
                accessibilityRole="button"
                accessibilityLabel={t('community.pickEmoji')}
                style={[styles.quickEmoji, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}
              >
                <Icon name="plus" size={18} color={theme.textSecondary} />
              </Pressable>
            </View>
            <MenuAction icon="message-circle" label={t('community.replyInThread')} onPress={() => { setMenuFor(null); void openReplies(menuFor); }} />
            <MenuAction icon="star" label={savedIds.includes(menuFor.id) ? t('community.unsave') : t('community.save')} onPress={() => void toggleSave(menuFor)} />
            <MenuAction icon="bell" label={t('community.muteChannel')} onPress={() => void mute()} />
            {/* Phase 6: the channel's learning layer (courses, events, ranks). */}
            <MenuAction
              icon="book-open"
              label={t('community.classroom')}
              onPress={() => { setMenuFor(null); router.push({ pathname: '/community/channels/classroom', params: { id: id ?? '', name: name ?? '' } } as never); }}
            />
            {/* Phase 7: search runs on this device over what it decrypted. */}
            <MenuAction
              icon="search"
              label={t('community.searchMessages')}
              onPress={() => { setMenuFor(null); router.push({ pathname: '/community/search', params: { id: id ?? '', name: name ?? '' } } as never); }}
            />
            {/* Paid channel: the owner manages plans, a member sees their
                subscription. Both screens re-check the role on the server. */}
            <MenuAction
              icon="credit-card"
              label={t('community.managePlans')}
              onPress={() => { setMenuFor(null); router.push({ pathname: '/community/channels/plans', params: { id: id ?? '', name: name ?? '' } } as never); }}
            />
            <MenuAction
              icon="receipt-text"
              label={t('community.mySubscription')}
              onPress={() => { setMenuFor(null); router.push({ pathname: '/community/channels/subscribe', params: { id: id ?? '', name: name ?? '' } } as never); }}
            />
            {canModerate ? (
              <MenuAction
                icon="shield-check"
                label={t('moderation.openQueue')}
                onPress={() => { setMenuFor(null); router.push({ pathname: '/moderation', params: { channelId: id } } as never); }}
              />
            ) : null}
            {canModerate && menuFor.author.id !== viewerId ? (
              <MenuAction
                icon="alert-triangle"
                label={t('moderation.sanctionAuthor')}
                destructive
                onPress={() => { setSanctionFor(menuFor); setMenuFor(null); }}
              />
            ) : null}
            {menuFor.author.id === viewerId ? (
              <MenuAction icon="sliders-horizontal" label={t('community.editMessage')} onPress={() => { setEditing({ post: menuFor, text: menuFor.plain ?? '' }); setMenuFor(null); }} />
            ) : null}
            <MenuAction icon="corner-down-right" label={t('community.quote')} onPress={() => quote(menuFor)} />
            {menuFor.author.id === viewerId || canModerate ? (
              <MenuAction icon="circle-minus" label={t('community.deleteMessage')} destructive onPress={() => deleteMessage(menuFor)} />
            ) : null}
          </>
        ) : null}
      </BottomSheet>

      {/* Full emoji picker. */}
      <BottomSheet visible={pickerFor !== null} onClose={() => setPickerFor(null)} title={t('community.pickEmoji')}>
        {pickerFor ? (
          EMOJI_SECTIONS.map((section) => (
            <View key={section.title} style={{ gap: spacing[2] }}>
              <Meta>{section.title}</Meta>
              <View style={styles.emojiGrid}>
                {section.emoji.map((e) => (
                  <Pressable
                    key={e}
                    onPress={() => void react(pickerFor, e)}
                    accessibilityRole="button"
                    accessibilityLabel={e}
                    style={styles.emojiCell}
                  >
                    <AppText style={styles.emojiCellText}>{e}</AppText>
                  </Pressable>
                ))}
              </View>
            </View>
          ))
        ) : null}
      </BottomSheet>

      {/* GIF picker. */}
      <BottomSheet visible={gifOpen} onClose={() => setGifOpen(false)} title={t('community.gif')}>
        <View style={{ gap: spacing[3] }}>
          <Input value={gifQuery} onChangeText={setGifQuery} placeholder={t('community.gifSearch')} accessibilityLabel={t('community.gifSearch')} />
          {gifAvailable === false ? <Meta>{t('community.gifUnavailable')}</Meta> : null}
          <ScrollView contentContainerStyle={styles.gifGrid} keyboardShouldPersistTaps="handled">
            {gifResults.map((g) => (
              <Pressable key={g.id} onPress={() => void sendGif(g.url)} accessibilityRole="button" accessibilityLabel={g.title || t('community.gif')} style={styles.gifCell}>
                <Image source={{ uri: g.previewUrl }} style={styles.gifImage} accessibilityIgnoresInvertColors />
              </Pressable>
            ))}
          </ScrollView>
          {gifResults.length === 0 && gifAvailable ? <Meta>{t('community.gifNoResults')}</Meta> : null}
        </View>
      </BottomSheet>

      {/* Sanction a message's author (moderators only). */}
      <BottomSheet visible={sanctionFor !== null} onClose={() => setSanctionFor(null)} title={t('moderation.sanctionAuthor')}>
        {sanctionFor ? (
          <View style={{ gap: spacing[3] }}>
            <Meta>{sanctionFor.author.displayName}</Meta>
            <View style={styles.sanctionKinds}>
              {(['warn', 'silence', 'suspend', 'ban'] as const).map((kind) => {
                const on = sanctionKind === kind;
                return (
                  <Pressable
                    key={kind}
                    onPress={() => setSanctionKind(kind)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    style={[
                      styles.sanctionKind,
                      on
                        ? { backgroundColor: theme.ink, borderColor: theme.ink }
                        : { backgroundColor: theme.surfaceMuted, borderColor: theme.border },
                    ]}
                  >
                    <AppText style={[typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.text }]}>
                      {t(`moderation.kind_${kind}` as never)}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
            <Meta>
              {sanctionKind === 'ban' ? t('moderation.permanentBanHint') : t('moderation.temporaryHint')}
            </Meta>
            <Button label={t('moderation.applySanction')} variant="action" loading={sanctionBusy} onPress={() => void applyAuthorSanction()} />
          </View>
        ) : null}
      </BottomSheet>

      {/* Thread panel: parent excerpt, replies, its own composer. */}
      <BottomSheet visible={threadFor !== null} onClose={() => { setThreadFor(null); setReplies([]); }} title={t('community.thread')}>
        {threadFor ? (
          <View style={{ gap: spacing[3] }}>
            <View style={[styles.threadParent, { borderColor: theme.border }]}>
              <AppText variant="captionStrong">{threadFor.author.displayName}</AppText>
              <AppText numberOfLines={3} style={{ color: theme.textSecondary }}>{threadFor.plain ?? ''}</AppText>
            </View>
            <ScrollView style={styles.threadScroll} keyboardShouldPersistTaps="handled">
              {replies.length === 0 ? <Meta>{t('community.noRepliesYet')}</Meta> : null}
              {replies.map((r) => (
                <View key={r.id} style={[styles.threadReply, { borderColor: theme.border }]}>
                  <AppText variant="captionStrong">{r.author.displayName}</AppText>
                  <AppText>{r.plain ?? t('community.encryptedNoKey')}</AppText>
                </View>
              ))}
            </ScrollView>
            <View style={[styles.composerBox, { borderColor: theme.border, backgroundColor: theme.surface }]}>
              <Input
                value={replyDraft}
                onChangeText={setReplyDraft}
                placeholder={t('community.threadReplyPlaceholder')}
                accessibilityLabel={t('community.threadReplyPlaceholder')}
                style={styles.composerInput}
              />
              <Pressable
                onPress={() => void sendReply()}
                disabled={!replyDraft.trim()}
                accessibilityRole="button"
                accessibilityLabel={t('community.post')}
                style={styles.composerAction}
              >
                <Icon name="arrow-up" size={20} color={replyDraft.trim() ? theme.primary : theme.textSecondary} />
              </Pressable>
            </View>
          </View>
        ) : null}
      </BottomSheet>
    </View>
  );
}

/** The one-tap reactions offered on the message menu. */
const QUICK_EMOJI = ['👍', '❤️', '😂', '🔥', '😮'];
/** The full picker. Unicode text, so it costs no icon assets and renders the
 *  same on every platform; grouped the way a cooking community uses them. */
const EMOJI_SECTIONS: Array<{ title: string; emoji: string[] }> = [
  { title: 'Faces', emoji: ['😀', '😂', '😊', '😍', '😮', '😢', '😡', '🙃', '😎', '🤔', '🤤', '🥹', '😴', '🤯'] },
  { title: 'Food', emoji: ['🍳', '🥘', '🍛', '🍜', '🥗', '🍲', '🧑‍🍳', '🌶️', '🧄', '🍚', '🫕', '🥄', '🍰', '☕'] },
  { title: 'Gestures', emoji: ['👍', '👏', '🙌', '🙏', '💪', '✌️', '🤝', '👀'] },
  { title: 'Symbols', emoji: ['❤️', '🔥', '⭐', '✅', '❓', '💯', '🎉', '✨'] },
];

/** A link's public preview under a message (Phase 7). Renders nothing until a
 *  URL is present and metadata comes back, so a plain message costs no
 *  request and an unreachable link shows just the text.
 *
 *  Performance (Phase 8): a fetch per rendered item on mount would hit the API
 *  once per message with a link as soon as a long channel loads. So it waits
 *  until the item has been on screen for a moment (`active`) and only then
 *  asks; previewForText also caches per URL, so duplicates cost nothing. */
function LinkPreviewCard({ text, active }: { text: string; active: boolean }) {
  const theme = useTheme();
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  useEffect(() => {
    let alive = true;
    setPreview(null);
    if (!active || !extractFirstUrl(text)) return;
    void previewForText(text).then((p) => { if (alive) setPreview(p); });
    return () => { alive = false; };
  }, [text, active]);
  if (!preview) return null;
  return (
    <View style={[styles.previewCard, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      {preview.imageUrl ? (
        <Image source={{ uri: preview.imageUrl }} style={styles.previewImage} accessibilityIgnoresInvertColors />
      ) : null}
      <View style={styles.previewCopy}>
        {preview.siteName ? <Meta numberOfLines={1}>{preview.siteName}</Meta> : null}
        {preview.title ? <AppText variant="captionStrong" numberOfLines={2}>{preview.title}</AppText> : null}
        {preview.description ? <Meta numberOfLines={2}>{preview.description}</Meta> : null}
      </View>
    </View>
  );
}

/** Minimal bottom sheet shared by the menu, picker and thread panel. */
function BottomSheet({ visible, onClose, title, children }: {
  visible: boolean; onClose: () => void; title: string; children: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={[styles.sheetBackdrop, { backgroundColor: theme.overlay }]} onPress={onClose} accessibilityLabel={t('common.close')}>
          <Pressable
            style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}
            onPress={(e) => e.stopPropagation()}
            accessibilityViewIsModal
          >
            <View style={[styles.sheetHandle, { backgroundColor: theme.border }]} />
            <View style={styles.sheetHead}>
              <AppText variant="titleMedium" style={{ flex: 1 }}>{title}</AppText>
              <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t('common.close')} hitSlop={8}>
                <Icon name="x" size={20} color={theme.text} />
              </Pressable>
            </View>
            {children}
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function MenuAction({ icon, label, onPress, destructive }: {
  icon: React.ComponentProps<typeof Icon>['name']; label: string; onPress: () => void; destructive?: boolean;
}) {
  const theme = useTheme();
  return (
    <MotionPressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.menuAction}
    >
      <Icon name={icon} size={18} color={destructive ? theme.error : theme.text} />
      <AppText style={[typeScale.body, { color: destructive ? theme.error : theme.text }]}>{label}</AppText>
    </MotionPressable>
  );
}

/** Inline preview of an encrypted attachment. Nothing is decrypted until the
 *  cook asks for it, so a long feed does not download every file. Images render
 *  inline once decrypted; video opens in an inline player; anything else is a
 *  chip that opens the decrypted file in the platform viewer. */
function AttachmentPreview({ attachment, resolved, onOpen }: {
  attachment: { id: string; byteSize: number };
  resolved?: { url: string; mime: string; name: string };
  onOpen: () => void;
}) {
  const theme = useTheme();
  const isVideo = Boolean(resolved?.mime.startsWith('video/'));
  // expo-video needs a player even for an empty source; it is created once the
  // decrypted URL exists, so a locked attachment costs nothing.
  const player = useVideoPlayer(resolved && isVideo ? resolved.url : null, (p) => { p.loop = false; });
  if (resolved?.mime.startsWith('image/')) {
    return <Image source={{ uri: resolved.url }} style={styles.attachmentImage} resizeMode="cover" accessibilityLabel={resolved.name} />;
  }
  if (resolved && isVideo) {
    return (
      <View style={styles.attachmentVideo}>
        <VideoView player={player} nativeControls contentFit="contain" style={styles.attachmentVideoView} />
      </View>
    );
  }
  return (
    <MotionPressable
      onPress={() => { haptics.selection(); onOpen(); }}
      accessibilityRole="button"
      accessibilityLabel={resolved?.name ?? t('community.attachment')}
      style={[styles.attachmentChip, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}
    >
      <Icon name="download" size={18} color={theme.text} />
      <View style={{ flex: 1 }}>
        <AppText variant="captionStrong" numberOfLines={1}>{resolved?.name ?? t('community.attachment')}</AppText>
        <Meta tabular>{`${Math.max(1, Math.round(attachment.byteSize / 1024))} KB`}</Meta>
      </View>
      <AppText style={[typeScale.captionStrong, { color: theme.primaryText }]}>{resolved ? t('community.open') : t('community.decrypt')}</AppText>
    </MotionPressable>
  );
}

/** Turn decrypted bytes into a URI the renderer/player can use.
 *
 *  Web: a Blob URL. Native: URL.createObjectURL does not exist (and
 *  expo-video cannot play a blob URL), so the bytes are written to a cache
 *  file and the player gets its file:// URI. That is why video waits for the
 *  whole file before playing: a partial file is not a playable source. */
async function bytesToUri(bytes: Uint8Array, mime: string): Promise<string> {
  const blobUrl = (() => {
    try { return URL.createObjectURL(new Blob([toBlobPart(bytes)], { type: mime })); } catch { return null; }
  })();
  if (blobUrl) return blobUrl;
  const { File, Paths } = await import('expo-file-system');
  const ext = mime.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'bin';
  const file = new File(Paths.cache, `attachment-${Date.now()}.${ext}`);
  file.create({ overwrite: true });
  file.write(bytes);
  return file.uri;
}

/** Adapter: a web ReadableStream as an async iterable of chunks. */
async function* streamToAsyncIterable(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value) yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

/** Narrow a Uint8Array to a BlobPart: TS types Uint8Array over a possibly
 *  shared buffer, which Blob rejects. */
function toBlobPart(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.length);
  new Uint8Array(copy).set(bytes);
  return copy;
}

const styles = StyleSheet.create({
  root: { flex: 1 },  content: { paddingHorizontal: spacing[4], paddingBottom: spacing[16] },
  header: { gap: spacing[4], paddingBottom: spacing[4] },
  // Channel head: # + name, tools right, meta line under.
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  titleCopy: { flex: 1, gap: 0 },
  titleAction: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  channelMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingLeft: spacing[1] },
  // The composer: one rounded bar, actions inside it, like Discord's.
  composerBox: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    borderWidth: 1, borderRadius: radius.control, paddingHorizontal: spacing[1],
  },
  composerInput: { flex: 1, borderWidth: 0, backgroundColor: 'transparent' },
  composerAction: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  // Discord's date separator: a small date between two rules.
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingTop: spacing[3] },
  dateRule: { flex: 1, height: StyleSheet.hairlineWidth },
  flex: { flex: 1 },
  typingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  typingDots: { flexDirection: 'row', gap: 3 },
  typingDot: { width: 4, height: 4, borderRadius: radius.pill },
  // A message: avatar gutter + main column; the hairline is the only rule.
  post: { paddingVertical: spacing[3], borderBottomWidth: StyleSheet.hairlineWidth, gap: spacing[2] },
  postRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  postMain: { flex: 1, gap: spacing[1] },
  postHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 24 },
  postName: { maxWidth: '60%' },
  handOff: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[3] },
  voteGroup: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  mentionList: { borderWidth: 1, borderRadius: radius.control, overflow: 'hidden' },
  mentionRow: { paddingHorizontal: spacing[3], paddingVertical: spacing[2], minHeight: 40, justifyContent: 'center' },
  action: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 44, minWidth: 44 },
  actionText: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 44 },
  thread: { gap: spacing[3], paddingTop: spacing[3], borderTopWidth: 1 },
  lockedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  gifGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  gifCell: { width: '31%', aspectRatio: 1 },
  gifImage: { width: '100%', height: '100%', resizeMode: 'cover' },
  paywall: { borderWidth: 1, borderRadius: radius.card, padding: spacing[4], gap: spacing[3], alignItems: 'flex-start' },
  keyBanner: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    borderWidth: 1, borderRadius: radius.control, padding: spacing[3],
  },
  previewCard: { borderWidth: 1, borderRadius: radius.control, overflow: 'hidden', maxWidth: 420 },
  previewImage: { width: '100%', height: 140, resizeMode: 'cover' },
  previewCopy: { padding: spacing[3], gap: spacing[1] },
  newDivider: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingVertical: spacing[2] },
  newRule: { flex: 1, height: StyleSheet.hairlineWidth },
  sanctionKinds: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  sanctionKind: {
    paddingHorizontal: spacing[3], minHeight: 40, borderRadius: radius.control, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  comment: { gap: 2 },
  menuButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  attachButton: {
    width: 44, height: 44, borderRadius: radius.control, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  attachmentImage: { width: '100%', height: 180, borderRadius: radius.control },
  attachmentVideo: { borderRadius: radius.control, overflow: 'hidden' },
  attachmentVideoView: { width: '100%', height: 200, backgroundColor: '#000000' },
  attachmentChip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[2], borderRadius: radius.control, borderWidth: 1,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    paddingHorizontal: spacing[2], paddingVertical: spacing[1],
    borderRadius: radius.pill, borderWidth: 1, minHeight: 32,
  },
  replyLine: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 32 },
  editBox: { gap: spacing[2] },
  editActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing[2] },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  quickEmoji: {
    width: 44, height: 44, borderRadius: radius.control, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  quickEmojiText: { fontSize: 20 },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  emojiCell: { width: '12.5%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
  emojiCellText: { fontSize: 24 },
  menuAction: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 48 },
  sheetBackdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    borderWidth: 1, padding: spacing[4], paddingBottom: spacing[6], gap: spacing[3], maxHeight: '85%',
  },
  sheetHandle: { alignSelf: 'center', width: 36, height: 4, borderRadius: radius.pill },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  threadParent: { gap: spacing[1], padding: spacing[3], borderWidth: 1, borderRadius: radius.control },
  threadScroll: { maxHeight: 320 },
  threadReply: { gap: spacing[1], paddingVertical: spacing[2], borderBottomWidth: StyleSheet.hairlineWidth },
});
