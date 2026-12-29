// Share-intent landing (FR-1.1): preview → "Add recipe" → import queued, with
// an offline queue when signed out (replayed on next login).
//  - a link  → the worker downloads and watches the post's video
//  - a video → uploaded to POST /imports/video and watched
//  - an image → data-URL import (vision OCR)
import { useEffect, useState } from 'react';
import { Alert, Image, ScrollView, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { api } from '@/lib/client';
import { newIdempotencyKey } from '@/lib/idempotency';
import { useSession } from '@/lib/session';
import { enqueueOfflineShare } from '@/lib/powersync';
import { isImageMime, isVideoMime, sharedUrl } from '@/lib/shareIntent';
import { importSharedVideo } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { translateLiteral } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale, fontFamily } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import { StatusPill } from '@/components/ui';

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

const firstParam = (v: string | string[] | undefined): string => (typeof v === 'string' ? v : '');

/** Read a local (file:// or content://) URI as a data-URL for the import API. */
async function uriToDataUrl(uri: string, mime: string): Promise<string> {
  const { File } = await import('expo-file-system');
  const b64 = await new File(uri).base64();
  const clean = b64.replace(/\s+/g, '');
  if (!clean) throw new Error('empty file');
  const type = /^image\//i.test(mime) ? mime : 'image/jpeg';
  return `data:${type};base64,${clean}`;
}

export default function ShareIntentScreen() {
  const { url, text, mediaUri, mediaType } = useLocalSearchParams<{
    url?: string; text?: string; mediaUri?: string; mediaType?: string;
  }>();
  const payload = firstParam(url) || firstParam(text) || '';
  const sharedMediaUri = firstParam(mediaUri);
  const sharedMediaType = firstParam(mediaType);
  const { user } = useSession();
  const theme = useTheme();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(payload);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  useEffect(() => {
    setPreview(payload);
  }, [payload]);

  // Incoming OS share with an image attachment: convert once for the upload.
  useEffect(() => {
    if (!sharedMediaUri) return;
    if (!isImageMime(sharedMediaType)) return;
    setMediaLoading(true);
    uriToDataUrl(sharedMediaUri, sharedMediaType)
      .then((dataUrl) => setImageDataUrl(dataUrl))
      .catch(() => setMediaError('Couldn\'t read the shared image. Paste the link instead.'))
      .finally(() => setMediaLoading(false));
  }, [sharedMediaUri, sharedMediaType]);

  // A video file with a link alongside: the link wins, it carries the caption.
  const videoUri = isVideoMime(sharedMediaType) && !payload ? sharedMediaUri : '';

  const failed = (e: unknown) => {
    if ((e as { isEntitlement?: boolean }).isEntitlement) {
      Alert.alert(translateLiteral('Import limit reached'), translateLiteral('Upgrade your plan for more imports — see Settings → Billing.'));
      router.replace('/settings/billing');
    } else {
      Alert.alert(translateLiteral("Couldn't save"), e instanceof Error ? e.message : translateLiteral('Unknown error'));
    }
  };

  const submit = async () => {
    const idempotencyKey = newIdempotencyKey();
    if (videoUri) {
      // Too big for the offline queue, so it needs a signed-in cook now.
      if (!user) {
        router.replace('/(auth)/login');
        return;
      }
      setBusy(true);
      try {
        track(ANALYTICS_EVENTS.shareReceived, { platform: 'video', logged_in: true });
        await importSharedVideo(videoUri, sharedMediaType, idempotencyKey);
        Alert.alert(translateLiteral('Import queued'), translateLiteral('Check Imports for the extracted recipe.'));
        router.replace('/imports');
      } catch (e) {
        failed(e);
      } finally {
        setBusy(false);
      }
      return;
    }
    // Media path first: a shared/picked image becomes a data-URL import.
    if (imageDataUrl) {
      if (!user) {
        await enqueueOfflineShare('media', imageDataUrl, 'image/jpeg');
        Alert.alert(translateLiteral('Saved offline'), translateLiteral("We'll import this when you sign in and reconnect."));
        router.replace('/(tabs)/library');
        return;
      }
      setBusy(true);
      try {
        const res = await api.post<{ status: string; duplicate?: boolean }>(
          '/imports',
          { kind: 'text' as const, text: imageDataUrl },
          idempotencyKey,
        );
        track(ANALYTICS_EVENTS.importCompleted, { platform: 'screenshot', status: res.status });
        Alert.alert(res.duplicate ? translateLiteral('Already in your library') : translateLiteral('Import queued'), translateLiteral('Check Imports for the extracted recipe.'));
        router.replace('/imports');
      } catch (e) {
        failed(e);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!preview.trim()) return;
    const link = sharedUrl(preview);
    const content = link ?? preview.trim();
    const kind = link ? 'url' as const : 'text' as const;
    track(ANALYTICS_EVENTS.shareReceived, { platform: platformOf(content), logged_in: Boolean(user) });
    if (!user) {
      await enqueueOfflineShare(kind, content);
      Alert.alert(translateLiteral('Saved offline'), translateLiteral("We'll import this when you sign in and reconnect."));
      router.replace('/(auth)/login');
      return;
    }
    setBusy(true);
    try {
      const body = kind === 'url' ? { kind, url: content } : { kind, text: content };
      const res = await api.post<{ status: string; duplicate?: boolean }>('/imports', body, idempotencyKey);
      // docs/12 "Ingestion health" measures share→processed p95 from this event.
      track(ANALYTICS_EVENTS.importCompleted, { platform: platformOf(content), status: res.status });
      Alert.alert(res.duplicate ? translateLiteral('Already in your library') : translateLiteral('Import queued'), translateLiteral('Check Imports for the extracted recipe.'));
      router.replace('/imports');
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ paddingHorizontal: spacing[4], paddingTop: spacing[8], paddingBottom: spacing[8], gap: spacing[4] }}
    >
      <View style={{ gap: 4 }}>
        <AppText style={[typeScale.title, { color: theme.text }]}>Save to your recipes</AppText>
        <AppText style={[typeScale.body, { color: theme.textSecondary }]}>
          We'll extract the ingredients and steps automatically.
        </AppText>
      </View>

      {mediaError ? <StatusPill icon="info" label={mediaError} tone="warn" /> : null}
      {mediaLoading ? <StatusPill icon="loader-2" label="Reading shared image…" tone="neutral" /> : null}

      {videoUri ? (
        <StatusPill icon="info" label="Video ready. We'll watch it and write down the recipe." tone="neutral" />
      ) : imageDataUrl ? (
        <Image
          source={{ uri: imageDataUrl }}
          style={{ width: '100%', height: 200, borderRadius: radius.card, borderWidth: 1, borderColor: theme.border }}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <TextInput
          value={preview}
          onChangeText={setPreview}
          multiline
          placeholder="Paste a recipe link or text…"
          placeholderTextColor={theme.textSecondary}
          style={[{ fontFamily: fontFamily.system }, {
            minHeight: 96,
            padding: spacing[3],
            borderRadius: radius.card,
            borderWidth: 1,
            borderColor: theme.border,
            backgroundColor: theme.surface,
            color: theme.text,
            textAlignVertical: 'top',
          }]}
        />
      )}

      <Button
        label={busy ? 'Saving…' : 'Add recipe'}
        variant="action"
        loading={busy}
        disabled={!videoUri && !imageDataUrl && !preview.trim()}
        onPress={() => { void submit(); }}
      />
      <Button label="Cancel" variant="quiet" onPress={() => router.back()} />
    </ScrollView>
  );
}
