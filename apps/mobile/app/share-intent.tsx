// Share-intent landing (FR-1.1): preview → POST /imports → toast, offline queue if logged-out.
// Media path: one shared/picked image → preview → data-URL upload → import
// queued. POST /imports is JSON-only (validate(createImportSchema): kind
// url|text|media, media needs a server-issued mediaUploadId) and the API
// exposes no mobile multipart/upload endpoint, so images ride as
// {kind:'text', text:'data:image/…;base64,…'} — the workers image branch
// (isImagePayload → gemini-vision-ocr) picks data-URLs up regardless of kind.
// Video shares degrade to a friendly "share the link instead" message: the
// worker video path only handles YouTube URLs, not uploaded blobs.
import { useEffect, useState, useCallback } from 'react';
import { View, Text, TextInput, Pressable, ActivityIndicator, Alert, ScrollView, Image } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { api } from '@/lib/client';
import { useSession } from '@/lib/session';
import { enqueueOfflineShare } from '@/lib/powersync';
import { isImageMime, isVideoMime } from '@/lib/shareIntent';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import PaywallSheet from '@/components/PaywallSheet';
import { Illustrations } from '@/lib/illustrations';
import { t } from '@/lib/i18n';

function platformOf(url: string): string {
  const u = url.toLowerCase();
  if (u.includes('instagram.com')) return 'instagram';
  if (u.includes('youtube.com') || u.includes('youtu.be')) return 'youtube';
  if (u.includes('x.com') || u.includes('twitter.com')) return 'twitter';
  if (u.includes('pinterest.')) return 'pinterest';
  if (u.includes('reddit.com')) return 'reddit';
  if (u.includes('tiktok.com')) return 'tiktok';
  if (u.includes('facebook.com')) return 'facebook';
  return u.startsWith('http') ? 'web' : 'unknown';
}

/** ~6MB of bytes — stays under the worker 10MB image cap after base64. */
const MAX_MEDIA_BASE64_CHARS = 8_000_000;

const firstParam = (v: string | string[] | undefined): string => (typeof v === 'string' ? v : '');

/** Read a local (file:// or content://) URI as a data-URL for the import API. */
async function uriToDataUrl(uri: string, mime: string): Promise<string> {
  const FS = (await import('expo-file-system' as string).catch(() => null)) as unknown as {
    readAsStringAsync?: (uri: string, opts?: Record<string, unknown>) => Promise<string>;
  } | null;
  if (!FS?.readAsStringAsync) throw new Error('file-system unavailable');
  const b64 = await FS.readAsStringAsync(uri, { encoding: 'base64' });
  const clean = b64.replace(/\s+/g, '');
  if (!clean) throw new Error('empty file');
  const type = /^image\//i.test(mime) ? mime : 'image/jpeg';
  return `data:${type};base64,${clean}`;
}

interface PickerAsset {
  uri?: string;
  base64?: string | null;
  mimeType?: string;
}

/** Gallery/camera pick → data-URL. Null = cancelled or permission denied (silent).
 *  Throws only when the picker module itself is missing (Expo Go). */
async function launchPicker(mode: 'gallery' | 'camera'): Promise<{ dataUrl: string; mime: string; uri: string } | null> {
  const mod = (await import('expo-image-picker' as string).catch(() => null)) as unknown as {
    requestMediaLibraryPermissionsAsync?: () => Promise<{ granted: boolean }>;
    requestCameraPermissionsAsync?: () => Promise<{ granted: boolean }>;
    launchImageLibraryAsync?: (o: Record<string, unknown>) => Promise<{ canceled: boolean; assets?: PickerAsset[] }>;
    launchCameraAsync?: (o: Record<string, unknown>) => Promise<{ canceled: boolean; assets?: PickerAsset[] }>;
    MediaTypeOptions?: { Images: unknown };
  } | null;
  const launch = mode === 'gallery' ? mod?.launchImageLibraryAsync : mod?.launchCameraAsync;
  if (!mod || !launch) throw new Error('picker unavailable');
  const request = mode === 'gallery' ? mod.requestMediaLibraryPermissionsAsync : mod.requestCameraPermissionsAsync;
  if (request) {
    const perm = await request().catch(() => null);
    if (perm && !perm.granted) return null;
  }
  const res = await launch({ mediaTypes: mod.MediaTypeOptions?.Images ?? 'Images', quality: 0.5, base64: true });
  const asset = res.canceled ? undefined : res.assets?.[0];
  if (!asset?.uri) return null;
  const mime = asset.mimeType ?? 'image/jpeg';
  if (asset.base64) return { dataUrl: `data:${mime};base64,${asset.base64}`, mime, uri: asset.uri };
  return { dataUrl: await uriToDataUrl(asset.uri, mime), mime, uri: asset.uri };
}

const STEPS = [
  { id: 1, platform: 'Instagram' },
  { id: 2, platform: 'X / Twitter' },
  { id: 3, platform: 'Pinterest' },
  { id: 4, platform: 'Reddit' },
] as const;

export default function ShareIntentScreen() {
  const { url, text, mediaUri, mediaType, mediaName } = useLocalSearchParams<{
    url?: string; text?: string; mediaUri?: string; mediaType?: string; mediaName?: string;
  }>();
  const payload = firstParam(url) || firstParam(text) || '';
  const sharedMediaUri = firstParam(mediaUri);
  const sharedMediaType = firstParam(mediaType);
  const sharedMediaName = firstParam(mediaName);
  const { user } = useSession();
  const theme = useTheme();
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<'url' | 'text' | 'media'>('url');
  const [preview, setPreview] = useState(payload);
  const [paywall, setPaywall] = useState(false);
  // Media state: incoming share file + picked photo converge here.
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [imageType, setImageType] = useState('');
  const [imageName, setImageName] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [mediaLoading, setMediaLoading] = useState(false);

  useEffect(() => {
    if (payload.startsWith('http')) setKind('url');
    else if (payload) setKind('text');
    setPreview(payload);
  }, [payload]);

  // Incoming OS share with an attachment: keep the file for the media path.
  // Images preload to a data-URL so Save uploads instantly; videos keep only
  // the ref — Save degrades to the "share the link instead" hint.
  useEffect(() => {
    if (!sharedMediaUri) return;
    setImageUri(sharedMediaUri);
    setImageType(sharedMediaType);
    setImageName(sharedMediaName);
    if (!payload) setKind('media');
    if (sharedMediaType && !isVideoMime(sharedMediaType) && (isImageMime(sharedMediaType) || !sharedMediaType)) {
      setMediaLoading(true);
      uriToDataUrl(sharedMediaUri, sharedMediaType || 'image/jpeg')
        .then((d) => setImageDataUrl(d))
        .catch(() => undefined)
        .finally(() => setMediaLoading(false));
    }
  }, [sharedMediaUri, sharedMediaType, sharedMediaName, payload]);

  const pickFromGallery = useCallback(async () => {
    setKind('media');
    try {
      const res = await launchPicker('gallery');
      if (!res) return;
      if (res.dataUrl.length > MAX_MEDIA_BASE64_CHARS) {
        Alert.alert(t('recipe.couldNotUpload'), t('community.importLimit'));
        return;
      }
      setImageUri(res.uri);
      setImageType(res.mime);
      setImageDataUrl(res.dataUrl);
    } catch {
      Alert.alert(t('pantry.cameraUnavailable'), t('pantry.cameraUnavailableBody'));
    }
  }, []);

  const takePhoto = useCallback(async () => {
    setKind('media');
    try {
      const res = await launchPicker('camera');
      if (!res) return;
      if (res.dataUrl.length > MAX_MEDIA_BASE64_CHARS) {
        Alert.alert(t('recipe.couldNotUpload'), t('community.importLimit'));
        return;
      }
      setImageUri(res.uri);
      setImageType(res.mime);
      setImageDataUrl(res.dataUrl);
    } catch {
      Alert.alert(t('pantry.cameraUnavailable'), t('pantry.cameraUnavailableBody'));
    }
  }, []);

  const enqueue = useCallback(async () => {
    if (kind === 'media') {
      // Video uploads have no server path (worker video = YouTube URLs only).
      if (imageType && isVideoMime(imageType)) {
        Alert.alert(t('recipe.couldNotUpload'), t('library.emptyImports'));
        return;
      }
      let dataUrl = imageDataUrl;
      if (!dataUrl && imageUri) {
        setBusy(true);
        try {
          dataUrl = await uriToDataUrl(imageUri, imageType || 'image/jpeg');
          setImageDataUrl(dataUrl);
        } catch {
          setBusy(false);
          Alert.alert(t('library.failedToLoad'), t('errors.unknown'));
          return;
        }
        setBusy(false);
      }
      if (!dataUrl) { Alert.alert(t('common.empty')); return; }
      if (dataUrl.length > MAX_MEDIA_BASE64_CHARS) {
        Alert.alert(t('recipe.couldNotUpload'), t('community.importLimit'));
        return;
      }
      track(ANALYTICS_EVENTS.shareReceived, { platform: 'image', logged_in: Boolean(user) });
      if (!user) {
        // FR-1.1: offline media is cached to the app sandbox (not SecureStore
        // — base64 would blow the entry budget) and replayed after login via
        // flushOfflineShares(). Only if caching itself fails do we ask to
        // sign in; nothing is silently dropped.
        try {
          const FS = (await import('expo-file-system').catch(() => null)) as never as {
            copyAsync: (opts: { from: string; to: string }) => Promise<void>;
            cacheDirectory?: string | null;
            documentDirectory?: string | null;
          } | null;
          const srcUri = imageUri;
          const base = FS?.cacheDirectory ?? FS?.documentDirectory ?? null;
          if (!FS || !srcUri || !base) throw new Error('no-cache');
          const ext = (imageType && imageType.includes('png')) ? 'png' : 'jpg';
          const dest = `${base}offline-share-${Date.now()}.${ext}`;
          try {
            await FS.copyAsync({ from: srcUri, to: dest });
          } catch {
            // New expo-file-system File API fallback (legacy copyAsync removed).
            const mod = FS as unknown as { File?: new (uri: string) => { copy: (dest: string) => Promise<void> } };
            if (!mod.File) throw new Error('no-copy');
            await new mod.File(srcUri).copy(dest);
          }
          await enqueueOfflineShare('media', dest, imageType ?? 'image/jpeg');
          Alert.alert(t('common.saved'), t('library.offlineNotice'));
          router.back();
          return;
        } catch {
          Alert.alert(t('library.offlineNotice'), t('auth.loginSubtitle'));
          router.back();
          return;
        }
      }
      setBusy(true);
      try {
        const idempotencyKey = `share-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const res = await api.post<{ importId: string; status: string; duplicate?: boolean }>(
          '/imports',
          // See header: image rides as text-kind data-URL into vision OCR.
          { kind: 'text' as const, text: dataUrl },
          idempotencyKey,
        );
        if ((res as { duplicate?: boolean }).duplicate) Alert.alert(t('ai.addedToLibrary'));
        else Alert.alert(t('common.saving'), t('library.reEnqueuedBody'));
        router.replace('/(tabs)/library');
      } catch (e) {
        if ((e as { isEntitlement?: boolean }).isEntitlement) {
          setPaywall(true);
        } else {
          Alert.alert(t('channel.couldNotAdd'), e instanceof Error ? e.message : t('errors.unknown'));
        }
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!preview.trim()) { Alert.alert(t('common.empty')); return; }
    track(ANALYTICS_EVENTS.shareReceived, { platform: kind === 'url' ? platformOf(preview) : 'unknown', logged_in: Boolean(user) });
    if (!user) {
      await enqueueOfflineShare(kind, preview.trim());
      Alert.alert(t('common.saved'), t('library.offlineNotice'));
      router.back();
      return;
    }
    setBusy(true);
    try {
      const idempotencyKey = `share-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const body = kind === 'url' ? { kind: 'url' as const, url: preview.trim() } : { kind: 'text' as const, text: preview.trim() };
      const res = await api.post<{ importId: string; status: string; duplicate?: boolean }>(
        '/imports',
        body,
        idempotencyKey,
      );
      if ((res as { duplicate?: boolean }).duplicate) Alert.alert(t('ai.addedToLibrary'));
      else Alert.alert(t('common.saving'), t('library.reEnqueuedBody'));
      // docs/12 "Ingestion health" measures share->processed p95 from this
      // event; it pairs with share_received to give the real success rate.
      track(ANALYTICS_EVENTS.importCompleted, {
        platform: kind === 'url' ? platformOf(preview) : kind,
        status: res.status,
      });
      router.replace('/(tabs)/library');
    } catch (e) {
      if ((e as { isEntitlement?: boolean }).isEntitlement) {
        setPaywall(true);
      } else {
        Alert.alert(t('channel.couldNotAdd'), e instanceof Error ? e.message : t('errors.unknown'));
      }
    } finally {
      setBusy(false);
    }
  }, [kind, preview, user, imageDataUrl, imageUri, imageType]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 20, gap: 14, justifyContent: 'center' }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('channel.addToLibraryTitle')}</Text>
      <Text style={{ color: theme.textSecondary }}>{t('library.empty')}</Text>
      <TextInput
        value={preview}
        onChangeText={setPreview}
        placeholder={t('memory.recallPlaceholder')}
        placeholderTextColor={theme.textSecondary}
        multiline
        style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, backgroundColor: theme.surface, minHeight: 96, color: theme.text }}
      />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable onPress={() => setKind('url')} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: kind==='url'?theme.ai:theme.surface, borderWidth:1, borderColor: kind==='url'?theme.ai:theme.border }}>
          <Text style={{ color: kind==='url'?theme.onAi:theme.textSecondary, fontWeight:'600' }}>{t('common.share')}</Text>
        </Pressable>
        <Pressable onPress={() => setKind('text')} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: kind==='text'?theme.ai:theme.surface, borderWidth:1, borderColor: kind==='text'?theme.ai:theme.border }}>
          <Text style={{ color: kind==='text'?theme.onAi:theme.textSecondary, fontWeight:'600' }}>{t('pantry.manual')}</Text>
        </Pressable>
        <Pressable onPress={() => void pickFromGallery()} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: kind==='media'?theme.ai:theme.surface, borderWidth:1, borderColor: kind==='media'?theme.ai:theme.border }}>
          <Text style={{ color: kind==='media'?theme.onAi:theme.textSecondary, fontWeight:'600' }}>{t('pantry.pickPhoto')}</Text>
        </Pressable>
      </View>
      {kind === 'media' ? (
        <View style={{ gap: 10 }}>
          {mediaLoading ? (
            <View style={{ padding: 20, alignItems: 'center', gap: 8 }}>
              <ActivityIndicator color={theme.primary} />
              <Text style={{ color: theme.textSecondary }}>{t('common.uploading')}</Text>
            </View>
          ) : imageDataUrl || imageUri ? (
            <View style={{ borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: theme.border }}>
              <Image
                source={{ uri: imageDataUrl ?? imageUri ?? '' }}
                accessibilityLabel={imageName || t('pantry.pickPhoto')}
                style={{ width: '100%', height: 220 }}
                resizeMode="cover"
              />
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable onPress={() => void takePhoto()} style={{ flex: 1, padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
              <Text style={{ color: theme.text, fontWeight: '600' }}>{t('pantry.takePhoto')}</Text>
            </Pressable>
            <Pressable onPress={() => void pickFromGallery()} style={{ flex: 1, padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
              <Text style={{ color: theme.text, fontWeight: '600' }}>{t('pantry.pickPhoto')}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      <Pressable onPress={enqueue} disabled={busy} style={{ padding: 14, borderRadius: 12, alignItems:'center', backgroundColor: theme.primary, opacity: busy?0.6:1 }}>
        {busy ? <ActivityIndicator color={theme.onPrimary} /> : <Text style={{ color:theme.onPrimary, fontWeight:'700' }}>{user ? t('common.save') : t('library.offlineNotice')}</Text>}
      </Pressable>

      {/* A1: How-to-share illustration strip (docs/08 F1) */}
      <View style={{ marginTop: 8, padding: 14, backgroundColor: theme.surface, borderRadius: 12, borderWidth: 1, borderColor: theme.border, gap: 10 }}>
        <Image
          source={Illustrations.importHowTo}
          style={{ width: '100%', height: 170, borderRadius: 10 }}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
          accessibilityLabel={t('recipe.shareThisRecipe')}
        />
        <Text style={{ fontWeight: '700', color: theme.text, fontSize: 16 }}>{t('recipe.shareThisRecipe')}</Text>
        <Text style={{ color: theme.textSecondary }}>
          {t('library.empty')}
        </Text>
        {STEPS.map((s) => (
          <View key={s.id} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: theme.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: theme.primaryText, fontWeight: '700' }}>{s.id}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '600', color: theme.text }}>{s.platform}</Text>
              <Text style={{ color: theme.textSecondary }}>{t('common.share')}</Text>
            </View>
          </View>
        ))}
      </View>

      <Pressable onPress={() => router.back()} style={{ alignItems:'center', paddingVertical: 8 }}>
        <Text style={{ color: theme.textSecondary }}>{t('common.cancel')}</Text>
      </Pressable>

      <PaywallSheet visible={paywall} trigger="import" onClose={() => setPaywall(false)} />
    </ScrollView>
  );
}
