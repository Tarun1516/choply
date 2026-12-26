// Link previews (Phase 7): find a URL in decrypted message text and ask the
// API for its public metadata.
//
// Privacy note: the message itself never leaves the device. Only the URL the
// cook already pasted is sent, which is the deliberate trade a preview makes
// (the same one WhatsApp/Slack make). Results are cached per URL so scrolling
// a channel does not re-ask for the same link.
import { api } from './client';

export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  siteName: string | null;
  /** True for a YouTube video: the card renders its 480x360 (4:3) thumbnail. */
  youtube?: boolean;
}

/** First http(s) URL in the text, trailing punctuation trimmed. */
export function extractFirstUrl(text: string): string | null {
  const m = /https?:\/\/[^\s<>"']+/i.exec(text);
  if (!m) return null;
  const trimmed = m[0].replace(/[),.;:!?]+$/, '');
  try {
    const u = new URL(trimmed);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** The 11-char video id of a YouTube watch / share / shorts / embed link. */
export function youtubeVideoId(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, '');
    let id: string | null = null;
    if (host === 'youtu.be') {
      id = u.pathname.split('/').filter(Boolean)[0] ?? null;
    } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      id = u.searchParams.get('v');
      if (!id) {
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'v') {
          id = parts[1] ?? null;
        }
      }
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** YouTube's hqdefault thumbnail is exactly 480x360 (4:3). */
export function youtubeThumbnail(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function youtubeFallback(url: string, videoId: string): LinkPreview {
  return {
    url,
    title: null,
    description: null,
    imageUrl: youtubeThumbnail(videoId),
    siteName: 'YouTube',
    youtube: true,
  };
}

const cache = new Map<string, LinkPreview | null>();
const CACHE_MAX = 100;

/** Preview for the first URL in `text`, or null (no URL / nothing to show /
 *  offline). Never throws: a preview is a nicety, not a failure. */
export async function previewForText(text: string): Promise<LinkPreview | null> {
  const url = extractFirstUrl(text);
  if (!url) return null;
  if (cache.has(url)) return cache.get(url) ?? null;
  const ytId = youtubeVideoId(url);
  try {
    const res = await api.get<{ preview: LinkPreview | null }>(`/link-preview?url=${encodeURIComponent(url)}`);
    // A YouTube video always gets a preview: its 480x360 (4:3) thumbnail is
    // derived from the video id even when the page's Open Graph fetch fails.
    const base = ytId ? youtubeFallback(url, ytId) : null;
    const preview: LinkPreview | null = base
      ? {
        ...base,
        title: res.preview?.title ?? base.title,
        description: res.preview?.description ?? base.description,
        siteName: res.preview?.siteName ?? base.siteName,
        imageUrl: base.imageUrl,
      }
      : res.preview;
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(url, preview);
    return preview;
  } catch {
    const preview = ytId ? youtubeFallback(url, ytId) : null;
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(url, preview);
    return preview;
  }
}
