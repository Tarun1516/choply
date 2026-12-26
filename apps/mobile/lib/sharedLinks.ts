// The URLs inside decrypted messages, for the media pages. Only the address is
// shown there, never the message around it. A GIF or picture sent as a URL is
// media, so it is told apart from an ordinary link.
export type LinkKind = 'image' | 'video' | 'link';

export interface SharedLink {
  url: string;
  kind: LinkKind;
}

export function linkKind(url: string): LinkKind {
  let path: string;
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    return 'link';
  }
  if (/\.(gif|png|jpe?g|webp)$/.test(path)) return 'image';
  if (/\.(mp4|mov|webm)$/.test(path)) return 'video';
  return 'link';
}

/** Every http(s) URL in a message, trailing punctuation trimmed, once each. */
export function extractLinks(text: string): SharedLink[] {
  const seen = new Set<string>();
  for (const match of text.match(/https?:\/\/[^\s<>"']+/gi) ?? []) {
    const url = match.replace(/[),.;:!?\]]+$/, '');
    try {
      const { protocol } = new URL(url);
      if (protocol === 'http:' || protocol === 'https:') seen.add(url);
    } catch {
      /* not a URL after all */
    }
  }
  return [...seen].map((url) => ({ url, kind: linkKind(url) }));
}
