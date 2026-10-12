// OS share-target helpers (FR-1.1): any app's "Share → Choply" lands here.
// expo-share-intent requires a dev build (config plugin in app.json); the
// dynamic import keeps Expo Go / web builds compiling without the native module.
import type { ShareIntent } from 'expo-share-intent';

export interface SharedPayload {
  url?: string;
  text?: string;
  mediaUrl?: string;
  /** Local file URI of the first shared attachment (expo-share-intent `path`). */
  mediaUri?: string;
  mediaType?: string;
  mediaName?: string;
}

/** A share attachment reduced to what fits in a router query param. */
export interface SharedFileRef {
  /** Local URI (`path` on the common file shape; file:// or content://). */
  uri: string;
  mimeType: string;
  fileName: string;
}

/** First attachment of the intent, if any. No I/O — pure shape mapping. */
export function firstSharedFile(intent: ShareIntent | null): SharedFileRef | null {
  const raw = intent?.files?.[0] as
    | { path?: unknown; mimeType?: unknown; fileName?: unknown }
    | undefined;
  if (!raw || typeof raw.path !== 'string' || !raw.path) return null;
  return {
    uri: raw.path,
    mimeType: typeof raw.mimeType === 'string' && raw.mimeType ? raw.mimeType : 'application/octet-stream',
    fileName: typeof raw.fileName === 'string' && raw.fileName ? raw.fileName : 'shared-file',
  };
}

/** Image mimes the recipe screenshot OCR path understands (workers gemini.ts). */
export function isImageMime(mime: string): boolean {
  return /^image\/(jpeg|png|webp|heic|heif|gif)/i.test(mime.trim());
}

/** Video shares have no mobile upload endpoint — the UI degrades to a hint. */
export function isVideoMime(mime: string): boolean {
  return /^video\//i.test(mime.trim());
}

/** Map the native ShareIntent shape to our share-intent screen params.
 *
 *  URL/text ride as before. The first attachment (previously dropped) now
 *  rides as mediaUri/mediaType/mediaName so share-intent.tsx can offer the
 *  pick → preview → upload path for 1 image. Only the first file is
 *  forwarded — multi-file shares degrade to "first image only" (documented
 *  in the screen; no new strings needed for that). Pure-media shares (no
 *  URL/text) now produce params instead of '' so +native-intent routes them
 *  instead of dropping them silently. */
export function toScreenParams(intent: ShareIntent | null): string {
  if (!intent) return '';
  const params = new URLSearchParams();
  const raw = intent.webUrl ?? intent.text ?? '';
  if (raw) {
    if (/^https?:\/\//i.test(raw.trim())) params.set('url', raw.trim());
    else params.set('text', raw);
  }
  const file = firstSharedFile(intent);
  if (file) {
    params.set('mediaUri', file.uri);
    params.set('mediaType', file.mimeType);
    params.set('mediaName', file.fileName);
  }
  return params.toString();
}

/** True when this intent carries anything we can ingest (URL, text, or a media file URL). */
export function isIngestible(intent: ShareIntent | null): boolean {
  return Boolean(intent && (intent.webUrl || intent.text || intent.files?.length));
}
