// Channel feed (FR-12.1/12.3) — the chat screen for a channel, group or DM.
//
// Layout follows the messengers cooks already use: a fixed head (tap the name
// for the channel's own page), the conversation with the oldest message at the
// top and the newest at the bottom, and the composer pinned underneath.
// Scrolling up loads older messages; there are no pages.
//
// The composer's send arrow is the single filled intent; everything per-message
// is icon + word at caption weight.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, View, StyleSheet, FlatList, Alert,
  Pressable, ScrollView, KeyboardAvoidingView, Platform, Image, type GestureResponderEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import { useLocalSearchParams, router } from 'expo-router';

import { api } from '@/lib/client';
import { ApiClientError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation, gradientDirections, gradients } from '@/lib/theme/surfaces';
import ReportDialog, { type ReportReason } from '@/components/ReportDialog';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { reportContent, blockUser, unblockUser, listChannelMembers, hideMessage, votePost, applySanction, searchGifs, getChannelDetail, getPost, joinChannel, type ReportTargetType, type ChannelDetail } from '@/lib/endpoints';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import Input from '@/components/Input';
import EmptyState from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { dockClearance, Meta } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import UnreadDivider from '@/lib/motion/UnreadDivider';
import ProfileAvatar from '@/components/ProfileAvatar';
import { haptics } from '@/lib/haptics';
import { decryptReply, encryptForChannel, encryptReaction, getChannelKey, subscribeToChannel } from '@/lib/e2eSession';
import { decryptMessage, getCachedConversationKey, threadAad } from '@/lib/e2e';
import { storageDelete, storageGet, storageSet } from '@/lib/storage';
import { indexMessage, removeIndexed } from '@/lib/messageIndex';
import * as Clipboard from 'expo-clipboard';
import MessageMenu, { type MessageAction } from '@/components/community/MessageMenu';
import ForwardSheet, { type ForwardTarget } from '@/components/community/ForwardSheet';
import { forwardMessage } from '@/lib/forward';
import { useKeyboardOpen } from '@/lib/useKeyboardOpen';
import { extractFirstUrl, previewForText, type LinkPreview } from '@/lib/linkPreview';
import {
  openAttachment as decryptAttachment, pickDocuments, pickPhotosAndVideos, uploadAttachment,
  type OpenedAttachment, type PickedFile, type SealedAttachment,
} from '@/lib/attachments';
import { appendOlder, mergeLatest, startsDay, startsUnread, type FeedState } from '@/lib/chatFeed';
import { useInvertedWheel } from '@/lib/useInvertedWheel';
import { useLayout } from '@/lib/theme/layout';
import BottomSheet from '@/components/community/BottomSheet';
import AttachmentPreview from '@/components/community/AttachmentPreview';
import { useSession } from '@/lib/session';
import { newIdempotencyKey } from '@/lib/idempotency';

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
  /** This viewer's own vote: 1, -1 or 0. */
  myVote?: number;
  /** Grouped chips: tag is opaque, ciphertext is the encrypted emoji. */
  reactions?: Array<{ tag: string; count: number; mine: boolean; ciphertext: string; emoji?: string | null }>;
  /** Encrypted attachments (mime/name are ciphertext). A message may carry
   *  several; each is decrypted independently. */
  attachments?: SealedAttachment[];
  /** True when reports hid this post pending a moderator decision. */
  underReview?: boolean;
  /** Local only: an optimistic row that has not reached the server yet. */
  pending?: boolean;
  createdAt: string;
}

interface PostPage {
  data: Post[];
  page?: { nextCursor: string | null };
  canModerate?: boolean;
}

/** Decrypt one top-level message on this device. The server stored an envelope
 *  it cannot open; a message this device holds no key for stays locked rather
 *  than showing garbage. The AAD binds the SENDER's client id (the row id is
 *  unknown at encrypt time). */
async function decodePost(p: Post, channelId: string, key: string | null): Promise<Post> {
  return {
    ...p,
    plain: p.ciphertext
      ? (key
        ? await decryptMessage(p.ciphertext, key, { channelId, senderId: p.author.id, messageId: p.clientId ?? p.id, kind: 'post' }).catch(() => null)
        : null)
      : p.text,
    // Reaction chips are encrypted too; the tag lets us group without knowing
    // the emoji. One member's copy is enough to render the chip.
    reactions: await Promise.all((p.reactions ?? []).map(async (r) => ({
      ...r,
      emoji: key
        ? await decryptMessage(r.ciphertext, key, { channelId, senderId: p.author.id, messageId: p.id, kind: 'reaction' }).catch(() => null)
        : null,
    }))),
  };
}

/** Offline search (Phase 7): remember what this device just decrypted in the
 *  local encrypted index. Best-effort; a full index never blocks the feed. */
function indexRows(rows: Post[], channelId: string): void {
  void Promise.all(rows
    .filter((p) => p.plain)
    .map((p) => indexMessage({
      id: p.id, channelId, senderId: p.author.id, senderName: p.author.displayName,
      text: p.plain ?? '', createdAt: p.createdAt,
    })))
    .catch(() => undefined);
}

interface Comment {
  id: string;
  authorId: string;
  body: string;
  createdAt: string;
  /** Public identity of the comment's author, from GET /posts/:id/comments. */
  authorName?: string | null;
  authorAvatarUrl?: string | null;
}

// The message field: one line at rest, growing to about five before it scrolls.
const COMPOSER_PADDING = 9;
const COMPOSER_MIN = 22 + COMPOSER_PADDING * 2;
const COMPOSER_MAX = 22 * 5 + COMPOSER_PADDING * 2;

export default function ChannelFeedScreen() {
  const { id, name, thread: threadParam, focus } = useLocalSearchParams<{ id: string; name?: string; thread?: string; focus?: string }>();
  const theme = useTheme();
  const layout = useLayout();
  const insets = useSafeAreaInsets();
  const { user } = useSession();
  const viewerId = user?.id ?? '';
  // Newest first; drawn in an inverted list so the newest sits at the bottom.
  const [feed, setFeed] = useState<FeedState<Post>>({ items: [], cursor: null });
  const posts = feed.items;
  const setPosts = useCallback((update: (items: Post[]) => Post[]) => {
    setFeed((f) => ({ ...f, items: update(f.items) }));
  }, []);
  const [draft, setDraft] = useState('');
  const [openComments, setOpenComments] = useState<string | null>(null);
  // FR-12.4 moderator controls: the API returns the viewer's channel role so a
  // moderator sees pin/remove on each post. The server re-checks every call.
  const [canModerate, setCanModerate] = useState(false);
  const [commentsByPost, setCommentsByPost] = useState<Record<string, Comment[]>>({});
  const [commentDraft, setCommentDraft] = useState('');
  const [olderBusy, setOlderBusy] = useState(false);
  const [olderError, setOlderError] = useState(false);
  const loadingOlder = useRef(false);
  const listRef = useRef<FlatList<Post>>(null);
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
  // The long-pressed message: where the press landed, and whether it was
  // inside the thread panel (which needs its own copy of the menu).
  const [menu, setMenu] = useState<{ post: Post; at: { x: number; y: number }; inThread: boolean } | null>(null);
  const [forwarding, setForwarding] = useState<Post | null>(null);
  const [forwardBusy, setForwardBusy] = useState<string | null>(null);
  const [composerHeight, setComposerHeight] = useState(COMPOSER_MIN);
  const keyboardOpen = useKeyboardOpen();
  const [threadFor, setThreadFor] = useState<Post | null>(null);
  const [replies, setReplies] = useState<Post[]>([]);
  const [repliesCursor, setRepliesCursor] = useState<string | null>(null);
  const repliesRef = useRef<FlatList<Post>>(null);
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
  const [attachments, setAttachments] = useState<Record<string, OpenedAttachment>>({});
  // Files chosen with "+", sent together with the next message.
  const [pendingFiles, setPendingFiles] = useState<PickedFile[]>([]);
  const [attachOpen, setAttachOpen] = useState(false);
  const [sending, setSending] = useState(false);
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
  // This channel's role settings and the viewer's own capabilities (owner /
  // admin / member, read-only, may add or remove). Null until the first load.
  const [channelDetail, setChannelDetail] = useState<ChannelDetail | null>(null);

  // Polling: the open channel refreshes quietly while it is on screen (no
  // spinner), which is the Workers-friendly update path before SSE.
  const [typers, setTypers] = useState<string[]>([]);
  // Phase 3: saved ids and mention suggestions.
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

  // Which conversation + order is on screen: a slow response for the previous
  // one must not land in this one.
  const viewRef = useRef('');
  viewRef.current = `${id}:${sort}`;

  const load = useCallback(async (_opts: { quiet?: boolean } = {}) => {
    if (!id) return;
    const view = `${id}:${sort}`;
    try {
      const res = await api.get<PostPage>(`/channels/${id}/posts${sort === 'top' ? '?sort=top' : ''}`);
      // The channel's own settings decide whether members may write (the
      // read-only toggle) and whether this viewer can manage (owner/admin).
      // One request covers both, so the composer and the settings glyph do
      // not need a second round-trip before first paint.
      const detail = await api.get<ChannelDetail>(`/channels/${id}`).catch(() => null);
      setChannelDetail(detail);
      // Resolve the conversation key ONCE for the whole page. Every decrypt
      // used to look it up on its own, which meant one keychain read per
      // message per refresh; now the key (or its absence) is decided here and
      // every row reuses it. getChannelKey also prefers the channel's EXISTING
      // key over minting a new one, which is what made a member's own sent
      // messages unreadable.
      //
      // Read the member list here instead of trusting the `roster` effect:
      // that effect ran AFTER this load on first paint, so memberIds was
      // always [] and a creator's key was sealed to nobody (or a joiner could
      // never receive it). One request, and the ids are current.
      const membersNow = await listChannelMembers(id)
        .then((r) => r.data.map((m) => m.id))
        .catch(() => roster.map((m) => m.id));
      const detailNow = detail ?? await getChannelDetail(id).catch(() => null);
      const key = await getChannelKey(id, membersNow, detailNow?.keyCoverage).catch(() => null);
      // No key on this device although the channel is locked: it already has a
      // key held by other members. Say so, and offer to ask one of them to
      // share it, instead of a bare "encrypted" that looks like a bug.
      setKeyState(key ? 'ok' : 'missing');
      setChannelMembers(membersNow);
      // Auto-share: when this device DOES hold the key and the server's
      // coverage shows fewer sealed devices than member devices, share it
      // right away. The manual "Share key" button then disappears exactly
      // when it has done its job (the banner only shows when we have no key).
      if (key && detailNow?.keyCoverage && detailNow.keyCoverage.sealedDevices < detailNow.keyCoverage.memberDevices) {
        const { grantKeyToNewMembers } = await import('@/lib/e2eSession');
        void grantKeyToNewMembers(id, membersNow).catch(() => undefined);
      }
      const rows = await Promise.all((res.data ?? []).map((p) => decodePost(p, id, key)));
      if (viewRef.current !== view) return;
      const nextCursor = res.page?.nextCursor ?? null;
      setFeed((prev) => (sort === 'top' ? { items: rows, cursor: null } : mergeLatest(prev, rows, nextCursor)));
      indexRows(rows, id);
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
        setFeed({ items: [], cursor: null });
        setError(null);
      } else {
        setError(e instanceof Error ? e.message : 'Failed to load');
      }
    } finally {
      setLoaded(true);
    }
  }, [id, sort]);

  // Another conversation or another order starts from an empty feed.
  useEffect(() => {
    setFeed({ items: [], cursor: null });
    setLoaded(false);
    setOlderError(false);
  }, [id, sort]);

  useEffect(() => {
    void load();
  }, [load]);

  /** The page above the oldest message on screen. */
  const loadOlder = useCallback(async () => {
    const before = feed.cursor;
    if (!id || !before || sort !== 'new' || loadingOlder.current) return;
    loadingOlder.current = true;
    setOlderBusy(true);
    setOlderError(false);
    const view = `${id}:${sort}`;
    try {
      const res = await api.get<PostPage>(`/channels/${id}/posts?before=${before}`);
      const key = await getCachedConversationKey(id);
      const rows = await Promise.all((res.data ?? []).map((p) => decodePost(p, id, key)));
      if (viewRef.current !== view) return;
      setFeed((prev) => appendOlder(prev, rows, res.page?.nextCursor ?? null));
      indexRows(rows, id);
    } catch {
      setOlderError(true);
    } finally {
      loadingOlder.current = false;
      setOlderBusy(false);
    }
  }, [feed.cursor, id, sort]);

  /** Re-read one message. A reaction or edit on an old message is outside the
   *  newest page, so reloading the feed would never show it. */
  const refreshPost = useCallback(async (postId: string) => {
    if (!id) return;
    const fresh = await getPost<Post>(postId).catch(() => null);
    if (!fresh) return;
    const row = await decodePost(fresh, id, await getCachedConversationKey(id));
    setPosts((prev) => prev.map((p) => (p.id === postId ? row : p)));
  }, [id, setPosts]);

  // A message that is only files arrives just before its files do (they upload
  // onto it), so look again shortly instead of showing an empty row.
  useEffect(() => {
    const waiting = posts.some((p) => !p.pending && p.plain === '' && !(p.attachments?.length)
      && Date.now() - new Date(p.createdAt).getTime() < 60_000);
    if (!waiting) return;
    const timer = setTimeout(() => { void load({ quiet: true }); }, 4_000);
    return () => clearTimeout(timer);
  }, [load, posts]);

  useInvertedWheel(listRef, sort === 'new', posts.length > 0);
  useInvertedWheel(repliesRef, threadFor !== null, replies.length > 0);

  // Live updates over Server-Sent Events: the server pushes ids as messages
  // land and we refetch (and decrypt) quietly. Replaces 10s polling.
  useEffect(() => {
    if (!id || menu || threadFor) return;
    const unsubscribe = subscribeToChannel(id, { onEvent: () => { void load({ quiet: true }); } });
    return unsubscribe;
  }, [id, load, menu, threadFor]);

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
    const membersForKey = channelMembers.length ? channelMembers : roster.map((r) => r.id);
    const envelope = await encryptForChannel(id, viewerId, messageId, url, 'post', membersForKey);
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
    if ((!draft.trim() && pendingFiles.length === 0) || !id || !viewerId || sending) return;
    const text = draft.trim();
    const files = pendingFiles;
    setSending(true);
    try {
      // The message id is generated here so it can be bound into the AAD
      // before the server assigns one: a ciphertext can then never be
      // replayed under a different post id.
      const messageId = newIdempotencyKey();
      const membersForKey = channelMembers.length ? channelMembers : roster.map((r) => r.id);
      const envelope = await encryptForChannel(id, viewerId, messageId, text, 'post', membersForKey);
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
        author: { id: viewerId, displayName: user?.displayName || user?.username || '', avatarUrl: user?.avatarUrl ?? null, cookedCount: 0 },
        kind: 'text', recipeId: null, text: null, plain: text,
        mediaUrls: [], likeCount: 0, commentCount: 0, likedByMe: false, pinned: false,
        createdAt: new Date().toISOString(), pending: true,
      };
      setPosts((prev) => [optimistic, ...prev]);
      setDraft('');
      setPendingFiles([]);
      listRef.current?.scrollToOffset({ offset: 0, animated: true });
      let post: { id: string };
      try {
        post = await api.post<{ id: string }>(`/channels/${id}/posts`, {
          kind: 'text',
          text: undefined,
          ciphertext: envelope.ciphertext,
          encryptionMeta: envelope.encryptionMeta,
          clientId: messageId,
          mentionedUserIds: mentionedIds.length ? mentionedIds : undefined,
        });
      } catch (e) {
        // The send failed: drop the optimistic row and hand the text and files
        // back so nothing is lost, then say what went wrong.
        setPosts((prev) => prev.filter((p) => p.id !== messageId));
        setDraft((d) => (d ? d : text));
        setPendingFiles(files);
        throw e;
      }
      // F12 funnel: a created channel is only interesting if it gets content.
      track(ANALYTICS_EVENTS.channelPostAdded, { channel_id: id, post_id: post.id });

      if (files.length) {
        let uploaded = 0;
        try {
          const key = await getCachedConversationKey(id);
          if (!key) throw new Error(t('community.noEncryptionKey'));
          for (const file of files) {
            await uploadAttachment(file, key, { channelId: id, senderId: viewerId, postId: post.id });
            uploaded += 1;
          }
        } catch (e) {
          // A message that was only files, with none delivered, is nothing.
          if (!text && uploaded === 0) {
            await api.del(`/posts/${post.id}`).catch(() => undefined);
            setPosts((prev) => prev.filter((p) => p.id !== messageId));
          }
          setPendingFiles(files.slice(uploaded));
          Alert.alert(t('community.couldNotAttach'), e instanceof Error ? e.message : t('common.unknown'));
        }
      }
      void load({ quiet: true });
    } catch (e) {
      Alert.alert(t('community.couldNotPost'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setSending(false);
    }
  }, [channelMembers, draft, id, load, mentionedIds, pendingFiles, roster, sending, setPosts, user?.displayName, user?.avatarUrl, user?.username, viewerId]);

  /** Choose photos, videos or documents for the next message. */
  const choose = useCallback(async (pick: () => Promise<PickedFile[]>) => {
    setAttachOpen(false);
    try {
      const files = await pick();
      if (files.length) setPendingFiles((prev) => [...prev, ...files].slice(0, 5));
    } catch (e) {
      Alert.alert(t('community.couldNotAttach'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, []);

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
      setMenu(null);
      setPickerFor(null);
      void refreshPost(post.id);
    } catch (e) {
      Alert.alert(t('community.couldNotReact'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, [id, refreshPost, viewerId]);

  const closeThread = useCallback(() => { setThreadFor(null); setReplies([]); setRepliesCursor(null); }, []);

  /** Take a message off this screen (and out of local search). */
  const dropMessage = useCallback((postId: string) => {
    void removeIndexed(postId, id ?? '').catch(() => undefined);
    setPosts((prev) => prev.filter((p) => p.id !== postId));
    setReplies((prev) => prev.filter((p) => p.id !== postId));
    setThreadFor((open) => (open?.id === postId ? null : open));
  }, [id, setPosts]);

  /** "Delete for me" hides it here only; "for everyone" removes the message. */
  const deleteMessage = useCallback((post: Post, everyone: boolean) => {
    setMenu(null);
    Alert.alert(
      t(everyone ? 'community.deleteForEveryone' : 'community.deleteForMe'),
      t(everyone ? 'community.deleteForEveryoneBody' : 'community.deleteForMeBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: async () => {
            try {
              if (everyone) await api.del(`/posts/${post.id}`);
              else await hideMessage(post.id);
              dropMessage(post.id);
              void load({ quiet: true });
            } catch (e) {
              Alert.alert(t('community.couldNotDelete'), e instanceof Error ? e.message : t('common.unknown'));
            }
          },
        },
      ],
    );
  }, [dropMessage, load]);

  /** Open the thread panel for one message (replies are posts with parentId).
   *
   *  The parent's aad is its ROW id: that is what the server stores as
   *  parent_id, so it is what a reply's AAD was bound to and what a reader can
   *  rebuild from the stored row. It used to be `clientId ?? id` here and
   *  `clientId ?? id` at send time, but the row id always exists for a fetched
   *  parent, so the two could disagree and every reply became unreadable. */
  const fetchReplies = useCallback(async (parentId: string, before?: string) => {
    const res = await api.get<PostPage>(`/posts/${parentId}/replies${before ? `?before=${before}` : ''}`);
    const rows = await Promise.all((res.data ?? []).map(async (p) => ({
      ...p,
      plain: p.ciphertext ? await decryptReply(id!, parentId, { id: p.clientId ?? p.id, senderId: p.author.id, ciphertext: p.ciphertext }) : p.text,
    })));
    return { rows, cursor: res.page?.nextCursor ?? null };
  }, [id]);

  const openReplies = useCallback(async (post: Post) => {
    try {
      const { rows, cursor } = await fetchReplies(post.id);
      setReplies(rows);
      setRepliesCursor(cursor);
      setThreadFor(post);
    } catch (e) {
      Alert.alert(t('community.thread'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, [fetchReplies]);

  /** Scrolled to the top of a long thread: bring in the replies above. */
  const loadOlderReplies = useCallback(async () => {
    if (!threadFor || !repliesCursor || loadingOlder.current) return;
    loadingOlder.current = true;
    try {
      const { rows, cursor } = await fetchReplies(threadFor.id, repliesCursor);
      setReplies((prev) => [...rows.filter((r) => !prev.some((p) => p.id === r.id)), ...prev]);
      setRepliesCursor(cursor);
    } catch {
      /* scrolling up again retries */
    } finally {
      loadingOlder.current = false;
    }
  }, [fetchReplies, repliesCursor, threadFor]);

  // Arriving from the media pages: open the thread that holds the file, even
  // when that message is far older than the first page.
  const openedThread = useRef<string | null>(null);
  useEffect(() => {
    if (!id || !threadParam || !loaded || openedThread.current === threadParam) return;
    openedThread.current = threadParam;
    void (async () => {
      try {
        const parent = await getPost<Post>(threadParam);
        await openReplies(await decodePost(parent, id, await getCachedConversationKey(id)));
      } catch (e) {
        Alert.alert(t('community.thread'), e instanceof Error ? e.message : t('common.unknown'));
      }
    })();
  }, [id, loaded, openReplies, threadParam]);

  const sendReply = useCallback(async () => {
    if (!threadFor || !replyDraft.trim() || !id || !viewerId) return;
    const messageId = newIdempotencyKey();
    try {
      const membersForKey = channelMembers.length ? channelMembers : roster.map((r) => r.id);
      const envelope = await encryptForChannel(
        id, viewerId, messageId, replyDraft.trim(), 'post', membersForKey, threadAad(threadFor.id),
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
  }, [channelMembers, id, load, openReplies, replyDraft, roster, threadFor, viewerId]);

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

  /** Up/down vote; voting the same value again toggles it off. */
  const vote = useCallback(async (post: Post, value: 1 | -1) => {
    try {
      const res = await votePost(post.id, (post.myVote ?? 0) === value ? 0 : value);
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, score: res.score, myVote: res.myVote } : p)));
    } catch (e) {
      Alert.alert(t('community.couldNotVote'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, [setPosts]);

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

  /** Decrypt one attachment for inline preview. Runs at most once per
   *  attachment (cached in `attachments`). */
  const openAttachment = useCallback(async (post: Post, attachment: SealedAttachment) => {
    if (!id || attachments[attachment.id]) return;
    try {
      const key = await getCachedConversationKey(id);
      if (!key) return;
      const opened = await decryptAttachment(attachment, key, { channelId: id, senderId: post.author.id, postId: post.id });
      setAttachments((prev) => ({ ...prev, [attachment.id]: opened }));
    } catch {
      /* preview is best-effort; the message text still renders */
    }
  }, [attachments, id]);

  /** Fetch the comment list and its author names + avatars. Kept separate from
   *  the open/close toggle so posting a comment refreshes the open thread
   *  instead of closing it. */
  const loadComments = useCallback(async (post: Post): Promise<Comment[]> => {
    const res = await api.get<{ data: Array<Record<string, unknown>> | Comment[] }>(`/posts/${post.id}/comments`);
    const rows = (res.data ?? []) as Array<Record<string, unknown>>;
    const mapped: Comment[] = rows.map((r) => ({
      id: String(r.id),
      authorId: String(r.authorId ?? r.author_id ?? ''),
      body: String(r.body ?? r.text ?? ''),
      createdAt: String(r.createdAt ?? r.created_at ?? ''),
      // The API enriches comments with the author's public identity
      // (name + avatar) through public_cook; older rows/DB doubles may
      // not carry it, so both shapes are accepted.
      authorName: (r.authorName as string | null | undefined)
        ?? ((r.author as { displayName?: string } | null | undefined)?.displayName ?? null),
      authorAvatarUrl: (r.authorAvatarUrl as string | null | undefined)
        ?? ((r.author as { avatarUrl?: string | null } | null | undefined)?.avatarUrl ?? null),
    }));
    setCommentsByPost((prev) => ({ ...prev, [post.id]: mapped }));
    return mapped;
  }, []);

  const openThread = useCallback(
    async (post: Post) => {
      if (openComments === post.id) {
        setOpenComments(null);
        return;
      }
      try {
        await loadComments(post);
        setOpenComments(post.id);
      } catch {
        Alert.alert(t('community.commentsUnavailableTitle'), t('community.commentsUnavailableBody'));
      }
    },
    [openComments, loadComments],
  );

  const submitComment = useCallback(
    async (post: Post) => {
      const text = commentDraft.trim();
      if (!text || !viewerId) return;
      const tempId = `pending-${Date.now()}`;
      // Show the comment at once with the signed-in cook's own name + avatar;
      // the server refresh below replaces it with the stored public identity.
      const optimistic: Comment = {
        id: tempId,
        authorId: viewerId,
        body: text,
        createdAt: new Date().toISOString(),
        authorName: user?.displayName || user?.username || null,
        authorAvatarUrl: user?.avatarUrl ?? null,
      };
      setCommentsByPost((prev) => ({ ...prev, [post.id]: [...(prev[post.id] ?? []), optimistic] }));
      setCommentDraft('');
      try {
        await api.post<{ id: string }>(`/posts/${post.id}/comments`, { text });
        setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, commentCount: p.commentCount + 1 } : p)));
        await loadComments(post);
      } catch (e) {
        setCommentsByPost((prev) => ({ ...prev, [post.id]: (prev[post.id] ?? []).filter((c) => c.id !== tempId) }));
        setCommentDraft((d) => (d ? d : text));
        Alert.alert(t('community.couldNotComment'), e instanceof Error ? e.message : t('common.unknown'));
      }
    },
    [commentDraft, loadComments, user?.avatarUrl, user?.displayName, user?.username, viewerId],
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

  const openMenu = (post: Post, e: GestureResponderEvent, inThread = false) => {
    if (post.pending) return;
    haptics.selection();
    setMenu({ post, at: { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }, inThread });
  };

  /** Run an action that opens its own sheet, leaving the thread panel first so
   *  two sheets are never stacked. */
  const afterThread = (inThread: boolean, next: () => void) => {
    setMenu(null);
    if (!inThread) { next(); return; }
    closeThread();
    setTimeout(next, 350);
  };

  const messageActions = (): MessageAction[] => {
    if (!menu) return [];
    const { post, inThread } = menu;
    const mine = post.author.id === viewerId;
    const text = post.plain ?? post.text ?? '';
    const actions: Array<MessageAction | false> = [
      Boolean(text) && {
        key: 'copy', icon: 'copy', label: t('community.copy'),
        onPress: () => { setMenu(null); void Clipboard.setStringAsync(text); },
      },
      {
        key: 'reply', icon: 'reply', label: t('community.reply'),
        onPress: () => {
          setMenu(null);
          if (inThread) setReplyDraft((d) => `@${post.author.displayName} ${d}`);
          else void openReplies(post);
        },
      },
      Boolean(text || post.attachments?.length) && {
        key: 'forward', icon: 'forward', label: t('community.forward'),
        onPress: () => afterThread(inThread, () => setForwarding(post)),
      },
      { key: 'hide', icon: 'trash', label: t('community.deleteForMe'), onPress: () => deleteMessage(post, false) },
      mine && {
        key: 'delete', icon: 'trash', label: t('community.deleteForEveryone'), destructive: true,
        onPress: () => deleteMessage(post, true),
      },
      !mine && {
        key: 'report', icon: 'flag', label: t('community.report'), destructive: true,
        onPress: () => afterThread(inThread, () => setReportTarget({ targetType: 'post', targetId: post.id, label: post.author.displayName })),
      },
      !mine && canModerate && {
        key: 'sanction', icon: 'shield-check', label: t('moderation.sanctionAuthor'),
        onPress: () => afterThread(inThread, () => setSanctionFor(post)),
      },
    ];
    return actions.filter((a): a is MessageAction => Boolean(a));
  };

  const forward = async (target: ForwardTarget) => {
    const post = forwarding;
    if (!post || !id || !viewerId) return;
    setForwardBusy(target.id);
    try {
      await forwardMessage({
        channelId: id, postId: post.id, senderId: post.author.id,
        text: post.plain ?? post.text ?? '', attachments: post.attachments,
      }, target.id, viewerId);
      setForwarding(null);
      Alert.alert(t('community.forwarded'), target.name);
      if (target.id === id) void load({ quiet: true });
    } catch (e) {
      Alert.alert(t('community.couldNotForward'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setForwardBusy(null);
    }
  };

  // Tapping the head opens the channel's own page: about, people, rules, media.
  const kind = channelDetail?.kind ?? 'channel';
  const title = name || (kind === 'dm' ? t('community.directMessage') : channelDetail?.name) || t('community.channel');
  const openInfo = () => {
    haptics.selection();
    router.push({ pathname: '/community/channels/info/[id]', params: { id: id ?? '', name: title } } as never);
  };
  const canSend = (Boolean(draft.trim()) || pendingFiles.length > 0) && !sending;
  const canCompose = !paywalled && !(channelDetail && !channelDetail.canPost);
  const column = { width: '100%' as const, maxWidth: layout.contentMax, alignSelf: 'center' as const, paddingHorizontal: spacing[4] };
  const inverted = sort === 'new';
  const textHeight = draft ? composerHeight : COMPOSER_MIN;
  // The dock floats over the bottom of the screen, and steps aside while typing.
  const composerGap = keyboardOpen ? spacing[2] : dockClearance(insets.bottom, spacing[2]);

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
      <ChoplyTopBar channelId={id} communityId={channelDetail?.communityId ?? undefined} />

      {/* Channel head, Discord's way: # and the name on one line, the meta
          under it, and the channel tools as plain glyphs on the right. */}
      <View style={[column, styles.header, { borderBottomColor: theme.border }]}>
        <View style={styles.titleRow}>
          <Pressable
            onPress={openInfo}
            accessibilityRole="button"
            accessibilityLabel={title}
            accessibilityHint={t('community.openInfoHint')}
            style={styles.titleButton}
          >
            <Icon name={kind === 'dm' ? 'message-circle' : kind === 'group' ? 'users' : 'hash'} size={24} color={theme.textSecondary} />
            <AppText variant="title" numberOfLines={1} style={styles.titleCopy}>{title}</AppText>
            <Icon name="chevron-right" size={14} color={theme.textSecondary} />
          </Pressable>
          <Pressable
            onPress={() => router.push({ pathname: '/community/search', params: { id: id ?? '', name: title } } as never)}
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
            accessibilityState={{ selected: sort === 'top' }}
            hitSlop={6}
            style={styles.titleAction}
          >
            <Icon name="arrow-up-down" size={20} color={sort === 'top' ? theme.primaryText : theme.text} />
          </Pressable>
          <Pressable
            onPress={openInfo}
            accessibilityRole="button"
            accessibilityLabel={t('community.settingsTitle')}
            hitSlop={6}
            style={styles.titleAction}
          >
            <Icon name="gear" size={20} color={theme.text} />
          </Pressable>
        </View>
        <View style={styles.channelMeta}>
          <Icon name="lock" size={14} color={theme.textSecondary} />
          <Meta numberOfLines={1}>
            {t('community.encryptedMeta')}
            {roster.length ? `, ${t('community.onlineCount', { online: roster.filter((m) => m.online).length, total: roster.length })}` : ''}
            {`, ${sort === 'new' ? t('community.sortNew') : t('community.sortTop')}`}
          </Meta>
        </View>
      </View>

      <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={[column, styles.notices]}>
          {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
          {/* The channel is encrypted but this device holds no key: say what
              that means and give the one action that fixes it. */}
          {keyState === 'missing' && !paywalled ? (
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
        </View>

        {/* Paid channel, no active subscription: the paywall is the content.
            The composer stays hidden with the feed. */}
        {paywalled ? (
          <ScrollView style={styles.root} contentContainerStyle={column}>
            <View style={[styles.paywall, { borderColor: theme.border, backgroundColor: theme.surface }]}>
              <Icon name="lock" size={24} color={theme.text} />
              <AppText variant="titleMedium">{t('community.paidChannel')}</AppText>
              <Meta>{t('community.paidChannelBody')}</Meta>
              <Button
                label={t('community.subscribe')}
                variant="action"
                onPress={() => router.push({ pathname: '/community/channels/subscribe', params: { id: id ?? '', name: title } } as never)}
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
          </ScrollView>
        ) : !loaded ? (
          <View style={[column, styles.root]}><SkeletonList rows={4} /></View>
        ) : posts.length === 0 ? (
          <View style={[column, styles.root]}>
            {error ? null : <EmptyState icon="message-circle" title={t('community.noPostsYet')} />}
          </View>
        ) : (
        <FlatList
          // Remount on a change of order: flipping `inverted` in place leaves
          // the scroll position of the other layout behind.
          key={sort}
          ref={listRef}
          style={styles.root}
          contentContainerStyle={[column, styles.content]}
          data={posts}
          inverted={inverted}
          keyExtractor={(p) => p.id}
          keyboardShouldPersistTaps="handled"
          maintainVisibleContentPosition={inverted ? { minIndexForVisible: 0 } : undefined}
          onEndReached={() => void loadOlder()}
          onEndReachedThreshold={0.5}
          // The "footer" of an inverted list is its visual TOP: older messages.
          ListFooterComponent={
            olderBusy ? (
              <ActivityIndicator color={theme.textSecondary} accessibilityLabel={t('common.loading')} style={styles.olderRow} />
            ) : olderError ? (
              <Button label={t('community.loadEarlier')} variant="quiet" small onPress={() => void loadOlder()} />
            ) : null
          }
          renderItem={({ item, index }) => (
          <View>
            {/* Date separator, Discord's way: a full date on a rule, once per
                day, above that day's first message. */}
            {inverted && startsDay(posts, index, feed.cursor !== null) ? (
              <View style={styles.dateRow}>
                <View style={[styles.dateRule, { backgroundColor: theme.border }]} />
                <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>
                  {new Date(item.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                </AppText>
                <View style={[styles.dateRule, { backgroundColor: theme.border }]} />
              </View>
            ) : null}
            {inverted && startsUnread(posts, index, seenUntil) ? <UnreadDivider label={t('community.newMessages')} /> : null}
            <Pressable
              onLongPress={(e) => openMenu(item, e)}
              delayLongPress={350}
              accessible={false}
              style={[styles.post, { borderBottomColor: theme.border }]}
            >
              {/* Discord's message anatomy: the avatar in the gutter, a
                  header line (name, time) with the body under it. The whole
                  header is the message's menu target. */}
              <View style={styles.postRow}>
                <ProfileAvatar uri={item.author.avatarUrl} name={item.author.displayName} size={36} />
                <View style={styles.postMain}>
                  <Pressable
                    onPress={(e) => openMenu(item, e)}
                    onLongPress={(e) => openMenu(item, e)}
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

              {item.plain ? <AppText variant="bodyLarge">{item.plain}</AppText> : null}
              {item.plain ? <LinkPreviewCard text={item.plain} active={index < 8} /> : null}
              {item.underReview ? (
                <View style={styles.lockedRow}>
                  <Icon name="shield-check" size={14} color={theme.textSecondary} />
                  <Meta>{t('moderation.underReview')}</Meta>
                </View>
              ) : null}
              {item.ciphertext && item.plain == null ? (
                <View style={styles.lockedRow}>
                  <Icon name="lock" size={14} color={theme.textSecondary} />
                  <Meta>{t('community.encryptedNoKey')}</Meta>
                </View>
              ) : null}

              {/* Encrypted attachments: each decrypted on demand into a blob
                  URL. Images preview inline; video and files show a chip. */}
              {(item.attachments ?? []).map((att) => (
                <AttachmentPreview
                  key={att.id}
                  attachment={att}
                  resolved={attachments[att.id]}
                  onOpen={() => void openAttachment(item, att)}
                  onLongPress={(e) => openMenu(item, e)}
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
                    accessibilityState={{ selected: item.myVote === 1 }}
                    style={[styles.action, styles.voteButton, item.myVote === 1 ? { backgroundColor: theme.voteUpSoft } : null]}
                  >
                    <Icon name="arrow-up" size={18} color={item.myVote === 1 ? theme.voteUp : theme.textSecondary} stroke={item.myVote === 1 ? 2.4 : undefined} />
                  </MotionPressable>
                  <AppText tabular style={[typeScale.captionStrong, { color: item.myVote === 1 ? theme.voteUp : item.myVote === -1 ? theme.error : theme.text }]}>{item.score ?? 0}</AppText>
                  <MotionPressable
                    onPress={() => { haptics.selection(); void vote(item, -1); }}
                    accessibilityRole="button"
                    accessibilityLabel={t('community.downvote')}
                    accessibilityState={{ selected: item.myVote === -1 }}
                    style={[styles.action, styles.voteButton, item.myVote === -1 ? { backgroundColor: theme.errorSoft } : null]}
                  >
                    <Icon name="arrow-down" size={18} color={item.myVote === -1 ? theme.error : theme.textSecondary} stroke={item.myVote === -1 ? 2.4 : undefined} />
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
                  onPress={(e) => openMenu(item, e)}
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
                      <View style={styles.commentHead}>
                        <ProfileAvatar uri={c.authorAvatarUrl ?? null} name={c.authorName ?? user?.displayName ?? undefined} size={24} />
                        <AppText style={[typeScale.captionStrong, { color: theme.text }]} numberOfLines={1}>
                          {c.authorName
                            || (c.authorId === viewerId ? (user?.displayName || user?.username) : null)
                            || t('community.cook')}
                        </AppText>
                        <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{new Date(c.createdAt).toLocaleString()}</AppText>
                      </View>
                      <AppText style={{ color: theme.text }}>{c.body}</AppText>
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
            </Pressable>
          </View>
        )}
        />
        )}

        {/* Composer, pinned under the conversation. */}
        {canCompose ? (
          <View style={[column, styles.composerArea, { paddingBottom: composerGap }]}>
            {typers.length > 0 ? (
              <View style={styles.typingRow}>
                <View style={styles.typingDots}>
                  {[0, 1, 2].map((i) => <View key={i} style={[styles.typingDot, { backgroundColor: theme.textSecondary }]} />)}
                </View>
                <Meta>{t('community.typing', { count: typers.length })}</Meta>
              </View>
            ) : null}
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
            {pendingFiles.length > 0 ? (
              <View style={styles.chipRow}>
                {pendingFiles.map((f, i) => (
                  <Pressable
                    key={`${f.uri}-${i}`}
                    onPress={() => setPendingFiles((prev) => prev.filter((_, at) => at !== i))}
                    accessibilityRole="button"
                    accessibilityLabel={`${t('common.remove')} ${f.name}`}
                    style={[styles.chip, { borderColor: theme.border, backgroundColor: theme.surface }]}
                  >
                    <Icon name={f.mime.startsWith('image/') ? 'image' : f.mime.startsWith('video/') ? 'video' : 'file-text'} size={14} color={theme.text} />
                    <AppText variant="captionStrong" numberOfLines={1} style={styles.pendingName}>{f.name}</AppText>
                    <Icon name="x" size={14} color={theme.textSecondary} />
                  </Pressable>
                ))}
              </View>
            ) : null}
            {/* The composer, Discord's way: one rounded bar. "+" holds every
                attach action, the field fills the middle, and the send arrow
                is tinted only when there is something to send. */}
            <View style={[styles.composerBox, styles.composerPill, { width: layout.dockWidth, borderColor: theme.border, backgroundColor: theme.surface }, elevation(2, theme, theme.mode)]}>
              <Pressable
                onPress={() => { haptics.selection(); setAttachOpen(true); }}
                accessibilityRole="button"
                accessibilityLabel={t('community.attachMedia')}
                hitSlop={6}
                style={styles.composerAction}
              >
                <Icon name="plus" size={20} color={theme.text} />
              </Pressable>
              <Input
                value={draft}
                onChangeText={onChangeDraft}
                // One short word: a long prompt wrapped onto a second line and
                // left the field with its own scrollbar.
                placeholder={t('community.messagePlaceholder')}
                accessibilityLabel={t('community.sharePlaceholder')}
                multiline
                // The browser gives a textarea two rows unless told otherwise.
                {...({ rows: 1 } as object)}
                onContentSizeChange={(e) => {
                  // The browser's figure includes the padding; a phone's does not.
                  const measured = Math.ceil(e.nativeEvent.contentSize.height) + (Platform.OS === 'web' ? 0 : COMPOSER_PADDING * 2);
                  setComposerHeight(Math.min(COMPOSER_MAX, Math.max(COMPOSER_MIN, measured)));
                }}
                style={[styles.composerInput, { height: textHeight, minHeight: textHeight, paddingTop: 0 }]}
                inputStyle={[styles.composerText, { height: textHeight }, Platform.OS === 'web' && textHeight < COMPOSER_MAX ? ({ overflow: 'hidden' } as object) : null]}
              />
              <Pressable
                onPress={() => void publish()}
                disabled={!canSend}
                accessibilityRole="button"
                accessibilityLabel={t('community.post')}
                style={styles.composerAction}
              >
                <Icon name="arrow-up" size={20} color={canSend ? theme.primary : theme.textSecondary} />
              </Pressable>
            </View>
          </View>
        ) : channelDetail?.joinRequired && !paywalled ? (
          // This public channel lets people in one by one.
          <View style={[column, styles.composerArea, { paddingBottom: composerGap }]}>
            <View style={[styles.keyBanner, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
              <Icon name={channelDetail.joinPending ? 'clock' : 'users'} size={18} color={theme.textSecondary} />
              <View style={{ flex: 1, gap: spacing[2] }}>
                <Meta>{channelDetail.joinPending ? t('community.joinRequestSent') : t('community.joinApprovalBanner')}</Meta>
                {channelDetail.joinPending ? null : (
                  <Button
                    label={t('community.requestToJoin')}
                    small
                    inline
                    onPress={() => {
                      void joinChannel(id!)
                        .then(() => getChannelDetail(id!))
                        .then(setChannelDetail)
                        .catch((e) => setError(e instanceof Error ? e.message : t('errors.unknown')));
                    }}
                  />
                )}
              </View>
            </View>
          </View>
        ) : channelDetail && !channelDetail.canPost && !paywalled ? (
          // Read-only members (channel setting): the owner and admins may
          // still write, everyone else sees why there is no composer.
          <View style={[column, styles.composerArea, { paddingBottom: composerGap }]}>
            <View style={[styles.keyBanner, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
              <Icon name="lock" size={18} color={theme.textSecondary} />
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="captionStrong">{t('community.settingsReadOnly')}</AppText>
                <Meta>{t('community.readOnlyBanner')}</Meta>
              </View>
            </View>
          </View>
        ) : null}
      </KeyboardAvoidingView>

      {/* What "+" offers. */}
      <BottomSheet visible={attachOpen} onClose={() => setAttachOpen(false)} title={t('community.attachMedia')}>
        <MenuAction icon="image" label={t('community.attachPhotos')} onPress={() => void choose(pickPhotosAndVideos)} />
        <MenuAction icon="file-text" label={t('community.attachDocument')} onPress={() => void choose(pickDocuments)} />
        <MenuAction icon="sparkles" label={t('community.gif')} onPress={() => { setAttachOpen(false); setGifOpen(true); }} />
      </BottomSheet>

      {/* FR-12.4 — the moderation report sheet. */}
      <ReportDialog
        visible={reportTarget !== null}
        targetLabel={reportTarget?.label}
        onClose={() => setReportTarget(null)}
        onSubmit={(reason, details) => void submitReport(reason, details)}
      />

      {/* Long-press menu, beside the message. */}
      <MessageMenu
        anchor={menu && !menu.inThread ? menu.at : null}
        onClose={() => setMenu(null)}
        actions={messageActions()}
        emoji={QUICK_EMOJI}
        onReact={(e) => { if (menu) void react(menu.post, e); }}
        onMoreEmoji={() => { setPickerFor(menu?.post ?? null); setMenu(null); }}
      />

      <ForwardSheet
        visible={forwarding !== null}
        busyId={forwardBusy}
        onClose={() => setForwarding(null)}
        onPick={(target) => void forward(target)}
      />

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

      {/* Thread panel: the message, its replies (oldest at the top), and its
          own composer. */}
      <BottomSheet visible={threadFor !== null} onClose={closeThread} title={t('community.thread')}>
        {threadFor ? (
          <View style={styles.threadPanel}>
            <FlatList
              ref={repliesRef}
              style={styles.threadScroll}
              data={[...replies].reverse()}
              inverted
              keyExtractor={(r) => r.id}
              keyboardShouldPersistTaps="handled"
              onEndReached={() => void loadOlderReplies()}
              onEndReachedThreshold={0.3}
              renderItem={({ item: r }) => (
                <Pressable
                  onLongPress={(e) => openMenu(r, e, true)}
                  delayLongPress={350}
                  accessibilityHint={t('community.messageActions')}
                  style={[styles.threadReply, { borderColor: theme.border }, r.id === focus ? { backgroundColor: theme.surfaceMuted } : null]}
                >
                  <View style={styles.threadReplyHead}>
                    <ProfileAvatar uri={r.author.avatarUrl} name={r.author.displayName} size={24} />
                    <AppText variant="captionStrong" numberOfLines={1} style={{ flex: 1 }}>
                      {r.author.displayName || t('community.cook')}
                    </AppText>
                    <AppText tabular style={[typeScale.caption, { color: theme.textSecondary }]}>
                      {new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </AppText>
                  </View>
                  {r.plain ? <AppText>{r.plain}</AppText> : r.plain == null ? <AppText>{t('community.encryptedNoKey')}</AppText> : null}
                  {(r.attachments ?? []).map((att) => (
                    <AttachmentPreview key={att.id} attachment={att} resolved={attachments[att.id]} onOpen={() => void openAttachment(r, att)} onLongPress={(e) => openMenu(r, e, true)} />
                  ))}
                </Pressable>
              )}
              // Visual top of an inverted list: the message being discussed.
              ListFooterComponent={
                <Pressable
                  onLongPress={(e) => openMenu(threadFor, e, true)}
                  delayLongPress={350}
                  accessibilityHint={t('community.messageActions')}
                  style={[styles.threadParent, { borderColor: theme.border }, threadFor.id === focus ? { backgroundColor: theme.surfaceMuted } : null]}
                >
                  <AppText variant="captionStrong">{threadFor.author.displayName}</AppText>
                  {threadFor.plain ? <AppText style={{ color: theme.textSecondary }}>{threadFor.plain}</AppText> : null}
                  {(threadFor.attachments ?? []).map((att) => (
                    <AttachmentPreview key={att.id} attachment={att} resolved={attachments[att.id]} onOpen={() => void openAttachment(threadFor, att)} onLongPress={(e) => openMenu(threadFor, e, true)} />
                  ))}
                  {replies.length === 0 ? <Meta>{t('community.noRepliesYet')}</Meta> : null}
                </Pressable>
              }
            />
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
            <MessageMenu anchor={menu?.inThread ? menu.at : null} onClose={() => setMenu(null)} actions={messageActions()} />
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
        <Image
          source={{ uri: preview.imageUrl }}
          style={preview.youtube ? styles.previewImageYouTube : styles.previewImage}
          accessibilityIgnoresInvertColors
        />
      ) : null}
      <View style={styles.previewCopy}>
        {preview.siteName ? <Meta numberOfLines={1}>{preview.siteName}</Meta> : null}
        {preview.title ? <AppText variant="captionStrong" numberOfLines={2}>{preview.title}</AppText> : null}
        {preview.description ? <Meta numberOfLines={2}>{preview.description}</Meta> : null}
      </View>
    </View>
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

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingVertical: spacing[2] },
  // Channel head: # + name, tools right, meta line under.
  header: { paddingBottom: spacing[2], borderBottomWidth: StyleSheet.hairlineWidth },
  notices: { gap: spacing[2] },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  titleButton: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 44 },
  titleCopy: { flexShrink: 1 },
  titleAction: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  channelMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingLeft: spacing[1] },
  composerArea: { gap: spacing[2], paddingTop: spacing[2] },
  olderRow: { paddingVertical: spacing[3] },
  pendingName: { maxWidth: 160 },
  voteButton: { justifyContent: 'center', borderRadius: radius.pill },
  threadPanel: { gap: spacing[3], flexShrink: 1 },
  // The composer: one rounded bar, actions inside it, like Discord's.
  composerBox: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    borderWidth: 1, borderRadius: radius.control, paddingHorizontal: spacing[1],
  },
  composerInput: { flex: 1, borderWidth: 0, backgroundColor: 'transparent' },
  composerText: { paddingVertical: COMPOSER_PADDING, lineHeight: 22 },
  // The same pill as the floating dock: its width, height and round ends.
  // The vertical padding keeps a tall message clear of the rounded edge.
  composerPill: { alignSelf: 'center', minHeight: 60, borderRadius: 30, paddingHorizontal: spacing[2], paddingVertical: spacing[2] },
  composerAction: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  // Discord's date separator: a small date between two rules.
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingTop: spacing[3] },
  dateRule: { flex: 1, height: StyleSheet.hairlineWidth },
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
  comment: { gap: spacing[1] },
  commentHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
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
  // YouTube's hqdefault thumbnail is 480x360 (4:3): keep that exact ratio.
  previewImageYouTube: { width: '100%', aspectRatio: 4 / 3, resizeMode: 'cover' },
  previewCopy: { padding: spacing[3], gap: spacing[1] },
  sanctionKinds: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  sanctionKind: {
    paddingHorizontal: spacing[3], minHeight: 40, borderRadius: radius.control, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    paddingHorizontal: spacing[2], paddingVertical: spacing[1],
    borderRadius: radius.pill, borderWidth: 1, minHeight: 32,
  },
  replyLine: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 32 },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  emojiCell: { width: '12.5%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
  emojiCellText: { fontSize: 24 },
  menuAction: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 48 },
  threadParent: { gap: spacing[1], padding: spacing[3], borderWidth: 1, borderRadius: radius.control },
  threadScroll: { maxHeight: 360, flexGrow: 0 },
  threadReply: { gap: spacing[1], paddingVertical: spacing[2], borderBottomWidth: StyleSheet.hairlineWidth },
  threadReplyHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
