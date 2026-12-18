// Link previews for community messages (Phase 7).
//
// Why the client sends the URL: messages are E2E, so the server never sees the
// text and cannot find links itself. The device extracts the URL from text it
// decrypted and asks for its public Open Graph metadata. That is a deliberate,
// documented metadata disclosure (the same one any link-preview service
// makes), and it is bounded: only public http(s) URLs are fetched, through the
// repo's SSRF guards, with a size cap and a deadline.
import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from '../env';
import { err } from '../middleware/errors';
import { assertPublicHttpUrl, assertResolvesPublic } from '../lib/ssrf';

export const linkPreviewRoutes = new Hono<{ Bindings: Env }>();

const previewSchema = z.object({ url: z.string().url().max(2_000) });

const MAX_HTML_BYTES = 256 * 1024;
const DEADLINE_MS = 6_000;

/** The metadata a chat bubble shows. Title and description are the page's
 *  own public claims; the image is a URL the client loads directly. */
export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  siteName: string | null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'");
}

/** Parse Open Graph / twitter meta tags and the <title> fallback from HTML. */
export function parsePreviewMetadata(html: string, url: string): LinkPreview {
  const meta: Record<string, string> = {};
  for (const m of html.matchAll(/<meta[^>]+(?:property|name)=["']([\w:.-]+)["'][^>]*content=["']([^"']*)["']/gi)) {
    meta[m[1]!.toLowerCase()] = decodeEntities(m[2]!);
  }
  // Attribute order varies; retry with content before the name.
  for (const m of html.matchAll(/<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']([\w:.-]+)["']/gi)) {
    meta[m[2]!.toLowerCase()] ??= decodeEntities(m[1]!);
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, ' ').trim();
  const pick = (...keys: string[]) => keys.map((k) => meta[k]).find((v) => v && v.trim()) ?? null;
  const image = pick('og:image', 'og:image:url', 'twitter:image');
  return {
    url,
    title: pick('og:title', 'twitter:title') ?? (titleTag ? decodeEntities(titleTag) : null),
    description: pick('og:description', 'twitter:description'),
    imageUrl: image ? new URL(image, url).toString() : null,
    siteName: pick('og:site_name') ?? (/^(?:https?:\/\/)?([^/]+)/i.exec(url)?.[1] ?? null),
  };
}

export interface GifResult {
  id: string;
  title: string;
  /** A URL for the bubble (fixed height) and a small one for the grid. */
  url: string;
  previewUrl: string;
}

/**
 * GET /gifs?q=... — the community GIF picker's search.
 *
 * Proxied through the API so the provider key never ships in the app, and
 * so the answer is honest when no key is configured (`available: false`),
 * which is what the composer checks before showing the picker at all.
 */
linkPreviewRoutes.get('/gifs', async (c) => {
  const key = c.env.GIPHY_API_KEY?.trim();
  if (!key) return c.json({ available: false, data: [] });
  const q = (c.req.query('q') ?? '').trim().slice(0, 80);
  const base = (c.env.GIPHY_API_BASE?.trim() || 'https://api.giphy.com').replace(/\/$/, '');
  const endpoint = q
    ? `${base}/v1/gifs/search?api_key=${encodeURIComponent(key)}&q=${encodeURIComponent(q)}&limit=24&rating=pg-13`
    : `${base}/v1/gifs/trending?api_key=${encodeURIComponent(key)}&limit=24&rating=pg-13`;
  try {
    const res = await fetch(endpoint);
    if (!res.ok) return c.json({ available: true, data: [], error: `giphy ${res.status}` });
    const body = (await res.json()) as { data?: Array<{ id?: string; title?: string; images?: { fixed_height?: { url?: string }; fixed_height_small?: { url?: string } } }> };
    const data: GifResult[] = (body.data ?? [])
      .map((g) => ({
        id: String(g.id ?? ''),
        title: String(g.title ?? ''),
        url: g.images?.fixed_height?.url ?? '',
        previewUrl: g.images?.fixed_height_small?.url ?? g.images?.fixed_height?.url ?? '',
      }))
      .filter((g) => g.id && g.url);
    return c.json({ available: true, data });
  } catch {
    return c.json({ available: true, data: [], error: 'giphy unreachable' });
  }
});

/** GET /link-preview?url=... — public metadata for one link. */
linkPreviewRoutes.get('/link-preview', async (c) => {
  const parsed = previewSchema.safeParse({ url: c.req.query('url') });
  if (!parsed.success) throw err.validation('url must be a valid URL', { url: ['invalid'] });
  const raw = parsed.data.url;

  /** One guard for every hop: public http(s) only, and the hostname must not
   *  resolve to a private/loopback/metadata address. */
  const assertPublic = async (u: string): Promise<URL> => {
    const target = assertPublicHttpUrl(u);
    if (!target) throw err.validation('Only public http(s) links are previewed', { url: ['not public'] });
    if (!(await assertResolvesPublic(target.hostname))) throw err.validation('That host is not public', { url: ['not public'] });
    return target;
  };
  let target = await assertPublic(raw);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEADLINE_MS);
  try {
    // Redirects are followed BY HAND, re-checking each hop: with
    // redirect:'follow' a public URL could 302 to 169.254.169.254 or an
    // intranet host and the guard would never see the target.
    let res: Response | null = null;
    for (let hop = 0; hop < 5; hop++) {
      const r = await fetch(target.toString(), {
        headers: { Accept: 'text/html', 'User-Agent': 'ChoplyBot/1.0 (+link preview)' },
        signal: controller.signal,
        redirect: 'manual',
      });
      if (r.status >= 300 && r.status < 400) {
        const location = r.headers.get('location');
        if (!location) return c.json({ preview: null });
        target = await assertPublic(new URL(location, target).toString());
        continue;
      }
      res = r;
      break;
    }
    if (!res) return c.json({ preview: null });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('text/html')) return c.json({ preview: null });
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.byteLength;
        if (size >= MAX_HTML_BYTES) { await reader.cancel().catch(() => undefined); break; }
      }
    }
    const html = new TextDecoder().decode(Buffer.concat(chunks));
    const preview = parsePreviewMetadata(html, target.toString());
    // Nothing worth a bubble: the client shows the bare link.
    if (!preview.title && !preview.description && !preview.imageUrl) return c.json({ preview: null });
    return c.json({ preview });
  } catch {
    // Unreachable / timed out: the client shows the bare link, never an error.
    return c.json({ preview: null });
  } finally {
    clearTimeout(timer);
  }
});
