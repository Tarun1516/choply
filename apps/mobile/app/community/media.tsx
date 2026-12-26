// Media and links shared across the cook's conversations: one channel, one
// community, or everything. Images, videos, documents and links only, never
// message text. Tapping an item asks which the cook wants: the message it was
// sent in, or the file itself.
//
// Files are end-to-end encrypted, so their names and types are read on this
// device and each picture is opened here as it scrolls into view. Links come
// from the messages this device has already opened.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, FlatList, Image, Linking, Modal, Pressable, StyleSheet, View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import EmptyState from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen } from '@/components/ui';
import BottomSheet from '@/components/community/BottomSheet';
import { NavRow } from '@/components/community/Rows';
import {
  openAttachment, readAttachmentMeta, saveAttachment, mediaKind,
  type OpenedAttachment,
} from '@/lib/attachments';
import { listCommunityChannels, listSharedMedia, type SharedMedia } from '@/lib/endpoints';
import { getCachedConversationKey } from '@/lib/e2e';
import { getChannelKey } from '@/lib/e2eSession';
import { listIndexed } from '@/lib/messageIndex';
import { extractLinks, type LinkKind } from '@/lib/sharedLinks';
import { errorMessage } from '@/lib/useEndpoint';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useLayout } from '@/lib/theme/layout';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';

type Tab = 'images' | 'videos' | 'documents' | 'links';

interface Item {
  id: string;
  kind: 'image' | 'video' | 'document' | 'link';
  name: string;
  createdAt: string;
  channelId: string;
  /** The top-level message that holds it. */
  threadId: string;
  postId: string;
  senderName?: string;
  /** Set for something shared as a URL. */
  url?: string;
  /** Set for an encrypted upload. */
  file?: SharedMedia;
}

const TAB_KIND: Record<Tab, Item['kind']> = { images: 'image', videos: 'video', documents: 'document', links: 'link' };

/** The key for reading only: never mints one for a channel this device lacks. */
async function readKey(channelId: string): Promise<string | null> {
  const cached = await getCachedConversationKey(channelId);
  if (cached) return cached;
  const never = { memberDevices: Number.MAX_SAFE_INTEGER, sealedDevices: Number.MAX_SAFE_INTEGER };
  return getChannelKey(channelId, [], never).catch(() => null);
}

export default function SharedMediaScreen() {
  const { channelId, communityId, name } = useLocalSearchParams<{ channelId?: string; communityId?: string; name?: string }>();
  const theme = useTheme();
  const layout = useLayout();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>('images');
  const [files, setFiles] = useState<Item[]>([]);
  const [links, setLinks] = useState<Item[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Item | null>(null);
  const [viewing, setViewing] = useState<{ kind: LinkKind; url: string; name: string } | null>(null);
  const busy = useRef(false);
  // Opened files, so a cell scrolled back into view is not decrypted again.
  const opened = useRef(new Map<string, Promise<OpenedAttachment | null>>());

  const open = useCallback((item: Item): Promise<OpenedAttachment | null> => {
    const known = opened.current.get(item.id);
    if (known) return known;
    const work = (async () => {
      const file = item.file;
      if (!file) return null;
      const key = await readKey(item.channelId);
      if (!key) return null;
      return openAttachment(file, key, { channelId: item.channelId, senderId: file.senderId, postId: item.postId });
    })().catch(() => {
      opened.current.delete(item.id);
      return null;
    });
    opened.current.set(item.id, work);
    return work;
  }, []);

  const loadFiles = useCallback(async (before?: string) => {
    const res = await listSharedMedia({ channelId, communityId, before });
    const keys = new Map<string, Promise<string | null>>();
    const rows = await Promise.all(res.data.map(async (file): Promise<Item | null> => {
      if (!keys.has(file.channelId)) keys.set(file.channelId, readKey(file.channelId));
      const key = await keys.get(file.channelId)!;
      // Without the key on this device a file cannot even be named.
      if (!key) return null;
      const meta = await readAttachmentMeta(file, key, { channelId: file.channelId, senderId: file.senderId, postId: file.postId })
        .catch(() => null);
      if (!meta) return null;
      return {
        id: file.id,
        kind: mediaKind(meta.mime),
        name: meta.name,
        createdAt: file.createdAt,
        channelId: file.channelId,
        postId: file.postId,
        threadId: file.parentId ?? file.postId,
        file,
      };
    }));
    const found = rows.filter((r): r is Item => r !== null);
    setFiles((prev) => (before ? [...prev, ...found] : found));
    setCursor(res.page.nextCursor);
  }, [channelId, communityId]);

  const loadLinks = useCallback(async () => {
    const scope = channelId
      ? [channelId]
      : communityId
        ? (await listCommunityChannels(communityId)).data.map((c) => c.id)
        : undefined;
    const messages = await listIndexed(scope);
    setLinks(messages.flatMap((m) => extractLinks(m.text).map((link, i): Item => ({
      id: `${m.id}:${i}`,
      kind: link.kind,
      name: link.url,
      url: link.url,
      createdAt: m.createdAt,
      channelId: m.channelId,
      postId: m.id,
      threadId: m.id,
      senderName: m.senderName,
    }))));
  }, [channelId, communityId]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      await Promise.all([loadFiles(), loadLinks()]);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [loadFiles, loadLinks]);

  useEffect(() => { void load(); }, [load]);

  const loadMore = useCallback(async () => {
    if (!cursor || busy.current || tab === 'links') return;
    busy.current = true;
    setLoadingMore(true);
    try {
      await loadFiles(cursor);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      busy.current = false;
      setLoadingMore(false);
    }
  }, [cursor, loadFiles, tab]);

  const items = [...files, ...links]
    .filter((i) => i.kind === TAB_KIND[tab])
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  // A tab with nothing yet may have its files further back: keep looking.
  useEffect(() => {
    if (!loading && items.length === 0) void loadMore();
  }, [items.length, loading, loadMore]);

  const openInThread = () => {
    const item = chosen!;
    setChosen(null);
    router.push({
      pathname: '/community/channels/[id]',
      params: { id: item.channelId, thread: item.threadId, focus: item.postId },
    } as never);
  };

  const openFile = async () => {
    const item = chosen!;
    setChosen(null);
    try {
      if (item.kind === 'link') {
        await Linking.openURL(item.url!);
        return;
      }
      if (item.url) {
        setViewing({ kind: item.kind === 'video' ? 'video' : 'image', url: item.url, name: item.name });
        return;
      }
      const file = await open(item);
      if (!file) throw new Error(t('community.encryptedNoKey'));
      if (item.kind === 'document') await saveAttachment(file);
      else setViewing({ kind: item.kind, url: file.url, name: file.name });
    } catch (e) {
      Alert.alert(t('community.openMediaFile'), errorMessage(e));
    }
  };

  const grid = tab === 'images' || tab === 'videos';
  const columns = grid ? (layout.contentMax > 600 ? 4 : 3) : 1;

  return (
    <Screen scroll={false} topInset={false} contentStyle={styles.page}>
      <ChoplyTopBar channelId={channelId} communityId={communityId} />
      <View>
        <AppText variant="title" numberOfLines={1}>{t('community.mediaTitle')}</AppText>
        {name ? <Meta numberOfLines={1}>{name}</Meta> : null}
      </View>

      <View style={styles.tabs} accessibilityRole="tablist">
        {([
          ['images', t('community.mediaImages')],
          ['videos', t('community.mediaVideos')],
          ['documents', t('community.mediaDocuments')],
          ['links', t('community.mediaLinks')],
        ] as Array<[Tab, string]>).map(([key, label]) => (
          <Pressable
            key={key}
            onPress={() => { haptics.selection(); setTab(key); }}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === key }}
            style={[styles.tab, { borderBottomColor: tab === key ? theme.primary : 'transparent' }]}
          >
            <AppText style={[typeScale.captionStrong, { color: tab === key ? theme.text : theme.textSecondary }]} numberOfLines={1}>
              {label}
            </AppText>
          </Pressable>
        ))}
      </View>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {loading ? <SkeletonList rows={4} /> : (
        <FlatList
          // numColumns cannot change on a mounted list.
          key={`${tab}-${columns}`}
          style={styles.list}
          contentContainerStyle={{ paddingBottom: insets.bottom + spacing[6] }}
          data={items}
          numColumns={columns}
          keyExtractor={(i) => i.id}
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.5}
          ListEmptyComponent={loadingMore ? null : (
            <EmptyState
              icon={tab === 'links' ? 'link' : tab === 'documents' ? 'file-text' : tab === 'videos' ? 'video' : 'image'}
              title={t('community.mediaEmpty')}
              body={tab === 'links' ? t('community.mediaLinksHint') : undefined}
            />
          )}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={theme.textSecondary} style={styles.more} /> : null}
          renderItem={({ item }) => (grid ? (
            <Pressable
              onPress={() => { haptics.selection(); setChosen(item); }}
              accessibilityRole="button"
              accessibilityLabel={item.name}
              style={[styles.cell, { width: `${100 / columns}%` }]}
            >
              <Thumbnail item={item} open={open} />
            </Pressable>
          ) : (
            <NavRow
              icon={item.kind === 'link' ? 'link' : 'file-text'}
              label={item.name}
              meta={new Date(item.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
              onPress={() => setChosen(item)}
            />
          ))}
        />
      )}

      <BottomSheet visible={chosen !== null} onClose={() => setChosen(null)} title={chosen?.name ?? ''}>
        <Button label={t('community.openInThread')} variant="outline" onPress={openInThread} />
        <Button label={t('community.openMediaFile')} variant="action" onPress={() => void openFile()} />
      </BottomSheet>

      <Modal visible={viewing !== null} animationType="fade" onRequestClose={() => setViewing(null)}>
        <View style={[styles.viewer, { backgroundColor: theme.bg, paddingTop: insets.top + spacing[2], paddingBottom: insets.bottom + spacing[2] }]}>
          <View style={styles.viewerHead}>
            <AppText variant="captionStrong" numberOfLines={1} style={{ flex: 1 }}>{viewing?.name}</AppText>
            {viewing && !viewing.url.startsWith('http') ? (
              <Pressable
                onPress={() => void saveAttachment({ url: viewing.url, name: viewing.name, mime: viewing.kind === 'video' ? 'video/mp4' : 'image/jpeg' }).catch(() => undefined)}
                accessibilityRole="button"
                accessibilityLabel={t('community.saveFile')}
                style={styles.viewerAction}
              >
                <Icon name="download" size={20} color={theme.text} />
              </Pressable>
            ) : null}
            <Pressable onPress={() => setViewing(null)} accessibilityRole="button" accessibilityLabel={t('common.close')} style={styles.viewerAction}>
              <Icon name="x" size={20} color={theme.text} />
            </Pressable>
          </View>
          {viewing?.kind === 'video' ? <Player url={viewing.url} /> : null}
          {viewing && viewing.kind !== 'video' ? (
            <Image source={{ uri: viewing.url }} style={styles.full} resizeMode="contain" accessibilityLabel={viewing.name} />
          ) : null}
        </View>
      </Modal>
    </Screen>
  );
}

/** A square of the grid. A picture is decrypted when its cell appears; a video
 *  stays an icon until opened, so scrolling never downloads one. */
function Thumbnail({ item, open }: { item: Item; open: (item: Item) => Promise<OpenedAttachment | null> }) {
  const theme = useTheme();
  const [uri, setUri] = useState<string | null>(item.kind === 'image' ? item.url ?? null : null);

  useEffect(() => {
    if (item.kind !== 'image' || item.url) return;
    let live = true;
    void open(item).then((file) => { if (live && file) setUri(file.url); });
    return () => { live = false; };
  }, [item, open]);

  return (
    <View style={[styles.thumb, { backgroundColor: theme.surfaceMuted }]}>
      {uri ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
      ) : (
        <>
          <Icon name={item.kind === 'video' ? 'play' : 'image'} size={24} color={theme.textSecondary} />
          {item.kind === 'video' ? <AppText variant="caption" numberOfLines={1} style={styles.thumbName}>{item.name}</AppText> : null}
        </>
      )}
    </View>
  );
}

function Player({ url }: { url: string }) {
  const player = useVideoPlayer(url, (p) => { p.loop = false; p.play(); });
  return <VideoView player={player} nativeControls contentFit="contain" style={styles.full} />;
}

const styles = StyleSheet.create({
  page: { flex: 1, gap: spacing[2] },
  list: { flex: 1 },
  tabs: { flexDirection: 'row' },
  tab: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2 },
  more: { paddingVertical: spacing[3] },
  cell: { padding: 2 },
  thumb: {
    aspectRatio: 1, borderRadius: radius.control, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center', gap: spacing[1],
  },
  thumbName: { paddingHorizontal: spacing[2] },
  viewer: { flex: 1, paddingHorizontal: spacing[3], gap: spacing[2] },
  viewerHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  viewerAction: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  full: { flex: 1, width: '100%' },
});
