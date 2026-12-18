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

const cache = new Map<string, LinkPreview | null>();
const CACHE_MAX = 100;

/** Preview for the first URL in `text`, or null (no URL / nothing to show /
 *  offline). Never throws: a preview is a nicety, not a failure. */
export async function previewForText(text: string): Promise<LinkPreview | null> {
  const url = extractFirstUrl(text);
  if (!url) return null;
  if (cache.has(url)) return cache.get(url) ?? null;
  try {
    const res = await api.get<{ preview: LinkPreview | null }>(`/link-preview?url=${encodeURIComponent(url)}`);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(url, res.preview);
    return res.preview;
  } catch {
    cache.set(url, null);
    return null;
  }
}
