// Encrypted chat attachments on this device: pick, seal and upload; fetch,
// open and hand to a viewer. Shared by the chat screen and the media pages.
//
// The server only ever holds ciphertext, so the type and name of a file are
// known here and nowhere else.
import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { api } from '@/lib/client';
import { decryptFile, encryptFile } from '@/lib/e2eSession';
import { decryptMessage, encryptMessage } from '@/lib/e2e';
import { getCachedMedia, putCachedMedia } from '@/lib/mediaCache';
import { t } from '@/lib/i18n';

export interface SealedAttachment {
  id: string;
  mimeCiphertext: string;
  nameCiphertext: string;
  fileKeySealed: string;
  byteSize: number;
}

export interface OpenedAttachment {
  url: string;
  mime: string;
  name: string;
}

export interface PickedFile {
  uri: string;
  mime: string;
  name: string;
}

/** The server's cap (community.ts MAX_ATTACHMENT_BYTES). */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export type MediaKind = 'image' | 'video' | 'document';

export function mediaKind(mime: string): MediaKind {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  return 'document';
}

interface Sender {
  channelId: string;
  senderId: string;
  postId: string;
}

/** Decrypt only the name and type: enough to list a file without fetching it. */
export async function readAttachmentMeta(
  attachment: Pick<SealedAttachment, 'mimeCiphertext' | 'nameCiphertext'>,
  key: string,
  { channelId, senderId, postId }: Sender,
): Promise<{ mime: string; name: string }> {
  const aad = { channelId, senderId, messageId: postId, kind: 'post' as const };
  const [mime, name] = await Promise.all([
    decryptMessage(attachment.mimeCiphertext, key, { ...aad, extra: 'mime' }),
    decryptMessage(attachment.nameCiphertext, key, { ...aad, extra: 'name' }),
  ]);
  return { mime, name };
}

/** Download and decrypt one attachment into a URI a viewer can draw. A file
 *  this device already opened is served from its cache. */
export async function openAttachment(
  attachment: SealedAttachment,
  key: string,
  from: Sender,
): Promise<OpenedAttachment> {
  const { mime, name } = await readAttachmentMeta(attachment, key, from);
  const cached = await getCachedMedia(attachment.id, mime);
  if (cached) return { url: cached, mime, name };
  const res = await api.requestRaw(`/attachments/${attachment.id}`);
  if (!res.ok || !res.body) throw new Error(String(res.status));
  // Stream the ciphertext into the decryptor: memory stays bounded by one
  // frame instead of the whole file.
  const plain = await decryptFile(streamToAsyncIterable(res.body), attachment.fileKeySealed, key, from);
  // Persist for the next visit; fall back to an in-memory URL if there is no
  // cache (web without the Cache API, or a read-only FS).
  const url = (await putCachedMedia(attachment.id, mime, plain)) ?? await bytesToUri(plain, mime);
  return { url, mime, name };
}

/** Seal one picked file and attach it to a message already on the server. */
export async function uploadAttachment(file: PickedFile, key: string, { channelId, senderId, postId }: Sender): Promise<void> {
  const bytes = new Uint8Array(await (await fetch(file.uri)).arrayBuffer());
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new Error(t('community.attachmentTooLarge', { name: file.name }));
  const encrypted = await encryptFile(bytes, key, { channelId, senderId, postId });
  const aad = { channelId, senderId, messageId: postId, kind: 'post' as const };
  const meta = await encryptMessage(file.mime, key, { ...aad, extra: 'mime' });
  const name = await encryptMessage(file.name, key, { ...aad, extra: 'name' });
  const form = new FormData();
  form.append('media', new Blob([toBlobPart(encrypted.ciphertext)], { type: 'application/octet-stream' }), 'blob.bin');
  form.append('mimeCiphertext', meta.ciphertext);
  form.append('nameCiphertext', name.ciphertext);
  form.append('fileKeySealed', encrypted.sealedFileKey);
  const res = await api.requestRaw(`/posts/${postId}/attachments`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(String(res.status));
}

/** Photos and videos from the library; several at once. */
export async function pickPhotosAndVideos(): Promise<PickedFile[]> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return [];
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], quality: 0.9, allowsMultipleSelection: true, selectionLimit: 5 });
  if (picked.canceled) return [];
  return (picked.assets ?? []).map((a) => ({
    uri: a.uri,
    mime: a.mimeType ?? (a.type === 'video' ? 'video/mp4' : 'image/jpeg'),
    name: a.fileName ?? (a.type === 'video' ? 'video.mp4' : 'photo.jpg'),
  }));
}

/** Any other file. Loaded on demand: the native module needs a dev build. */
export async function pickDocuments(): Promise<PickedFile[]> {
  const DocumentPicker = await import('expo-document-picker');
  const picked = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (picked.canceled) return [];
  return picked.assets.slice(0, 5).map((a) => ({
    uri: a.uri,
    mime: a.mimeType ?? 'application/octet-stream',
    name: a.name,
  }));
}

/** Hand an opened file to the device: share sheet on a phone, download on the
 *  web.
 *
 *  On the web a file is ALWAYS downloaded, never navigated to: a blob URL opens
 *  in this app's own origin, so showing a sender's HTML or SVG file in a tab
 *  would run their script as this user. */
export async function saveAttachment({ url, mime, name }: OpenedAttachment): Promise<void> {
  if (Platform.OS === 'web') {
    const a = document.createElement('a');
    a.href = url;
    a.download = name || 'attachment';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }
  const Sharing = await import('expo-sharing');
  await Sharing.shareAsync(url, { mimeType: mime, dialogTitle: name });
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
