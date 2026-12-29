// OS share-target helpers (FR-1.1): any app's "Share → Uneats" lands here.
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

/** A shared video file is uploaded and watched (POST /imports/video). */
export function isVideoMime(mime: string): boolean {
  return /^video\//i.test(mime.trim());
}

const SOCIAL_HOSTS = /(^|\.)(instagram\.com|x\.com|twitter\.com|youtube\.com|youtu\.be|tiktok\.com|facebook\.com|fb\.watch|threads\.net|threads\.com|reddit\.com|pinterest\.[a-z.]+|pin\.it)$/i;

/**
 * The link to import from what was shared or pasted, or null when it is plain
 * recipe text. Social apps often share "caption + link", and the link is the
 * part that leads to the video. A long pasted recipe that merely cites an
 * ordinary web page stays text.
 */
export function sharedUrl(input: string): string | null {
  const text = input.trim();
  const found = text.match(/https?:\/\/[^\s<>"']+/gi);
  if (!found) return null;
  // Sentence punctuation after a link is not part of it.
  const links = found.map((link) => link.replace(/[.,;:!?)\]]+$/, ''));
  const social = links.find((link) => {
    const host = link.replace(/^https?:\/\//i, '').split(/[/?#:]/)[0] ?? '';
    return SOCIAL_HOSTS.test(host);
  });
  if (social) return social;
  const [first] = links;
  return first && text.replace(found[0]!, '').trim().length < 200 ? first : null;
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
    const link = sharedUrl(raw);
    if (link) params.set('url', link);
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
