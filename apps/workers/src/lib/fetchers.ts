// Content fetchers: yt-dlp wrapper + Apify actors + oEmbed (FR-1.2).
// Every user-supplied URL passes the SSRF guard stack (docs/10 §6.4) via
// lib/ssrf.ts — scheme allowlist, IP-literal + DNS denylist, redirect
// re-validation with IP pinning, 20s/100MB caps, content-type allowlists.
import {
  guardedFetch,
  assertUrlAllowed,
  resolveHostIps,
  SsrfError,
} from './ssrf';
import {
  createHash,
  createHmac,
  createPrivateKey,
  sign as cryptoSign,
} from 'node:crypto';

export type FetcherKind = 'youtube' | 'instagram' | 'tiktok' | 'web';

export interface FetchResult {
  kind: FetcherKind;
  title: string | null;
  text: string;
  mediaUrl: string | null;
  platform: string;
  /** Creator handle when the platform exposes it (attribution, FR-1.5). */
  author?: string | null;
  /** Non-fatal fetch caveats surfaced to the user (FR-1.2/B1.2). */
  warnings?: string[];
  /** True when the platform serves a real video we can send to Gemini's video
   *  understanding. `video-first import` (changes.md §7) routes on this. */
  hasVideo?: boolean;
}

/** FR-1 edge: videos longer than 60 minutes are rejected, not truncated. */
export class VideoTooLongError extends Error {
  constructor(public readonly seconds?: number) {
    super(`UNSUPPORTED_MEDIA: video exceeds the ${MAX_VIDEO_SECONDS / 60}-minute processing cap`);
    this.name = 'VideoTooLongError';
  }
}

function isDurationRejection(e: unknown): boolean {
  const msg = e instanceof Error ? `${e.message} ${(e as { stderr?: unknown }).stderr ?? ''}` : String(e);
  return /match.?filter|duration/i.test(msg);
}

/** §6.4.4 edge case: videos longer than 60 minutes are rejected. */
const MAX_VIDEO_SECONDS = 3600;

const WEB_CONTENT_TYPES = /text\/html|application\/xhtml|application\/json|text\/plain/;
const INSTAGRAM_HOST_RE = /^([a-z0-9-]+\.)*instagram\.com$/i;
const YOUTUBE_HOST_RE = /^([a-z0-9-]+\.)*(youtube\.com|youtu\.be)$/i;

export class FetchBlockedError extends Error {
  constructor(cause: unknown) {
    super('fetch blocked by ssrf guard');
    this.name = 'FetchBlockedError';
    this.cause = cause;
  }
}

function wrapSsrf(e: unknown): never {
  if (e instanceof SsrfError) throw new FetchBlockedError(e);
  throw e as Error;
}

/** Resolve a shared URL to raw content. Falls back to page HTML. */
export async function fetchShareable(sourceUrl: string): Promise<FetchResult> {
  if (/youtube\.com|youtu\.be/i.test(sourceUrl)) return fetchYouTube(sourceUrl);
  if (/instagram\.com/i.test(sourceUrl)) return fetchInstagram(sourceUrl);
  // Platform-specific paths (PRD F1: Pinterest, Reddit, X/Twitter, TikTok):
  // each gets og/json metadata extraction with the SSRF stack, then the web
  // fallback catches anything left.
  if (/pinterest\.[a-z.]+/i.test(sourceUrl)) return fetchPinterest(sourceUrl);
  if (/reddit\.com/i.test(sourceUrl)) return fetchReddit(sourceUrl);
  // By host: a bare /x\.com/ also matches netflix.com and dropbox.com.
  if (/^(x|twitter)\.com$/.test(socialHost(sourceUrl) ?? '')) return fetchTwitterX(sourceUrl);
  if (/tiktok\.com/i.test(sourceUrl)) return fetchTikTok(sourceUrl);
  return fetchWeb(sourceUrl);
}

/** Hosts whose posts may carry a video that yt-dlp can fetch, whether or not
 *  the metadata step could tell. */
const SOCIAL_VIDEO_HOSTS = [
  'instagram.com', 'x.com', 'twitter.com', 'facebook.com', 'fb.watch', 'threads.net', 'threads.com',
  'tiktok.com', 'youtube.com', 'youtu.be', 'reddit.com', 'pinterest.com', 'pin.it',
];

/** The social platform a URL belongs to, or null. Matches whole host labels. */
export function socialHost(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  return SOCIAL_VIDEO_HOSTS.find((h) => host === h || host.endsWith(`.${h}`)) ?? null;
}

/** Pinterest pin — oEmbed JSON gives the caption/title without scraping. */
async function fetchPinterest(url: string): Promise<FetchResult> {
  assertUrlAllowed(url);
  await resolveHostIps(new URL(url).hostname).catch((e) => wrapSsrf(e));
  try {
    const res = await guardedFetch(
      `https://www.pinterest.com/resource/PinResource/get/?source_url=${encodeURIComponent(url)}`,
      { allowedContentTypes: /application\/json/ },
    );
    const data = JSON.parse(res.text) as {
      resource_response?: { data?: { grid_title?: string; description?: string; images?: Record<string, Array<{ url?: string }>> } };
    };
    const pin = data.resource_response?.data;
    const image = pin?.images?.['736x']?.[0]?.url ?? null;
    return { kind: 'web', title: pin?.grid_title ?? null, text: [pin?.grid_title ?? '', pin?.description ?? ''].filter(Boolean).join('\n\n'), mediaUrl: image, platform: 'pinterest' };
  } catch {
    return fetchWeb(url); // extractor miss → generic HTML path still works
  }
}

/** Reddit post — public .json endpoint carries title + selftext + preview. */
async function fetchReddit(url: string): Promise<FetchResult> {
  assertUrlAllowed(url);
  const u = new URL(url);
  await resolveHostIps(u.hostname).catch((e) => wrapSsrf(e));
  try {
    const jsonUrl = `${u.origin}${u.pathname.replace(/\/$/, '')}.json`;
    const res = await guardedFetch(jsonUrl, { allowedContentTypes: /application\/json/ });
    const posts = JSON.parse(res.text) as Array<{ data?: { children?: Array<{ data?: { title?: string; selftext?: string; url_overridden_by_dest?: string; thumbnail?: string } }> } }>;
    const post = posts[0]?.data?.children?.[0]?.data;
    return {
      kind: 'web',
      title: post?.title ?? null,
      text: [post?.title ?? '', post?.selftext ?? ''].filter(Boolean).join('\n\n'),
      mediaUrl: post?.url_overridden_by_dest ?? (post?.thumbnail?.startsWith('http') ? post.thumbnail : null),
      platform: 'reddit',
    };
  } catch {
    return fetchWeb(url);
  }
}

/** X/Twitter — public oEmbed (no auth) for the post text + author. */
async function fetchTwitterX(url: string): Promise<FetchResult> {
  assertUrlAllowed(url);
  await resolveHostIps(new URL(url).hostname).catch((e) => wrapSsrf(e));
  try {
    const res = await guardedFetch(
      `https://publish.twitter.com/oembed?omit_script=1&dnt=1&url=${encodeURIComponent(url)}`,
      { allowedContentTypes: /application\/json/ },
    );
    const data = JSON.parse(res.text) as { html?: string; author_name?: string };
    const text = (data.html ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return { kind: 'web', title: null, text: text.slice(0, 8000), mediaUrl: null, platform: 'twitter', author: data.author_name ?? null };
  } catch {
    return fetchWeb(url);
  }
}

/** TikTok / YouTube Shorts / Reels — yt-dlp metadata path (same extractor
 *  class as YouTube). Returns the REAL video title so the recipe can take it
 *  as its name (changes.md §8) and `hasVideo` so the import job chooses video
 *  understanding first (changes.md §7). */
async function fetchTikTok(url: string): Promise<FetchResult> {
  assertUrlAllowed(url);
  await resolveHostIps(new URL(url).hostname).catch((e) => wrapSsrf(e));
  try {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const exec = promisify(execFile);
    const { stdout } = await exec('yt-dlp', ['--dump-json', '--no-download', ...YTDLP_SAFE_ARGS, '--match-filter', `duration<=${MAX_VIDEO_SECONDS}`, url], { maxBuffer: YTDLP_MAX_BUFFER });
    const meta = JSON.parse(stdout) as {
      title?: string;
      description?: string;
      thumbnail?: string;
      uploader?: string;
      uploader_id?: string;
      webpage_url?: string;
    };
    return {
      kind: 'tiktok',
      title: meta.title ?? null,
      text: meta.description ?? '',
      mediaUrl: meta.thumbnail ?? null,
      platform: 'tiktok',
      author: meta.uploader_id ?? meta.uploader ?? null,
      hasVideo: true,
    };
  } catch {
    return fetchWeb(url);
  }
}

async function fetchYouTube(url: string): Promise<FetchResult> {
  // yt-dlp performs its own network access — pre-validate scheme/host/DNS so
  // it can never be aimed at internal infrastructure.
  assertUrlAllowed(url);
  const u = new URL(url);
  if (!YOUTUBE_HOST_RE.test(u.hostname)) throw new FetchBlockedError(new Error(`not a youtube host: ${u.hostname}`));
  await resolveHostIps(u.hostname).catch((e) => wrapSsrf(e));

  // Preferred: yt-dlp via exec in the Trigger.dev worker image.
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const exec = promisify(execFile);
  let stdout: string;
  try {
    ({ stdout } = await exec('yt-dlp', [
      '--dump-json',
      '--no-download',
      '--skip-download',
      ...YTDLP_SAFE_ARGS,
      // Subtitles are fetched over HTTP from the returned VTT URLs; writing
      // them into the process CWD (attacker-influenced names) serves nothing.
      '--match-filter', `duration<=${MAX_VIDEO_SECONDS}`, // §6.4.4 60-min rejection
      url,
    ], { maxBuffer: YTDLP_MAX_BUFFER }));
  } catch (e) {
    // A match-filter rejection means "too long" — surface it as an explicit
    // UNSUPPORTED_MEDIA failure instead of a generic fetch error (FR-1 edge).
    if (isDurationRejection(e)) throw new VideoTooLongError();
    throw e;
  }
  const meta = JSON.parse(stdout) as {
    title?: string;
    description?: string;
    thumbnail?: string;
    uploader?: string;
    uploader_id?: string;
    webpage_url?: string;
    subtitles?: Record<string, Array<{ url?: string; ext?: string }>>;
    automatic_captions?: Record<string, Array<{ url?: string; ext?: string }>>;
  };
  // Spoken content beats description-only extraction (docs/09 §5): pull the
  // first available VTT track and flatten it into the extraction payload.
  const track = pickVtt(meta.subtitles) ?? pickVtt(meta.automatic_captions);
  let transcript = '';
  if (track) {
    transcript = await fetchVttText(track).catch(() => '');
  }
  return {
    kind: 'youtube',
    title: meta.title ?? null,
    text: [meta.description ?? '', transcript].filter(Boolean).join('\n\nTRANSCRIPT:\n'),
    mediaUrl: meta.thumbnail ?? null,
    platform: 'youtube',
    author: meta.uploader_id ?? meta.uploader ?? null,
    hasVideo: true,
  };
}

function pickVtt(tracks?: Record<string, Array<{ url?: string; ext?: string }>>): string | null {
  if (!tracks) return null;
  for (const lang of ['en', 'hi', 'gu', 'mr']) {
    const entry = tracks[lang]?.find((t) => t.ext === 'vtt' || t.url?.includes('vtt'));
    if (entry?.url) return entry.url;
  }
  const any = Object.values(tracks).flat().find((t) => t.url);
  return any?.url ?? null;
}

/** Max stdout of a yt-dlp metadata call (execFile buffers it in memory). */
export const YTDLP_MAX_BUFFER = 16 * 1024 * 1024;

/** Shared yt-dlp flags: no playlists, sanitized filenames, and this Node as
 *  the JavaScript runtime. YouTube hides most formats from yt-dlp without one
 *  (only Deno is used unless told otherwise). */
const YTDLP_SAFE_ARGS = ['--no-playlist', '--restrict-filenames', '--js-runtimes', `node:${process.execPath}`];

/** §6.4.4 worker-memory cap for transient video processing. */
export const MAX_VIDEO_DOWNLOAD_BYTES = 48 * 1024 * 1024;

/**
 * Download a small, low-resolution rendition of the video for Gemini
 * video-understanding (docs/09 §5 primary path, changes.md §7). The bytes are
 * TRANSIENT — processed in one model call and never persisted. Returns null
 * when no rendition fits the cap.
 *
 * Supports any yt-dlp extractor, not just YouTube, so a TikTok/Reel/Shorts
 * share takes the same video-first path.
 */
export async function downloadVideo(url: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  assertUrlAllowed(url);
  await resolveHostIps(new URL(url).hostname).catch((e) => wrapSsrf(e));

  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { readFile, unlink, mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const exec = promisify(execFile);
  // A private mkdtemp directory (mode 0700, unpredictable name) instead of a
  // predictable /tmp path: no pre-planted symlink can redirect the write and
  // no other local process can read the downloaded video.
  const workDir = await mkdtemp(join(tmpdir(), 'choply-import-'));
  const outPath = join(workDir, 'video.mp4');
  try {
    // No --no-download here: that flag means "write nothing", and with it this
    // function returned null for every link, so no video was ever watched.
    await exec('yt-dlp', [
      ...YTDLP_SAFE_ARGS,
      '--max-filesize', String(MAX_VIDEO_DOWNLOAD_BYTES),
      '--match-filter', `duration<=?${MAX_VIDEO_SECONDS}`,
      // One file with picture AND sound (the spoken method matters as much as
      // what is shown), as small as still readable. The fallbacks cover
      // platforms that do not report a height or codecs.
      // Separate video + audio are merged by ffmpeg when there is no single file.
      '-f', 'best[height<=480][vcodec!=none][acodec!=none]/bv*[height<=480]+ba/worst[vcodec!=none][acodec!=none]/best/worst',
      '--merge-output-format', 'mp4',
      '-o', outPath,
      url,
    ], { maxBuffer: YTDLP_MAX_BUFFER, timeout: 240_000 });
    const stat = await import('node:fs/promises').then((fs) => fs.stat(outPath)).catch(() => null);
    if (!stat || stat.size === 0 || stat.size > MAX_VIDEO_DOWNLOAD_BYTES) return null;
    const bytes = await readFile(outPath);
    return { bytes: new Uint8Array(bytes), mime: 'video/mp4' };
  } catch {
    return null; // no fitting rendition or extractor miss → caller falls back to text path
  } finally {
    await unlink(outPath).catch(() => undefined);
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function fetchVttText(vttUrl: string): Promise<string> {
  // YouTube CDN URLs — still run through the guard stack.
  const res = await guardedFetch(vttUrl, { allowedContentTypes: /text\/|application\// });
  // Flatten VTT cues: drop WEBVTT headers, NOTE blocks, cue indices, timestamps.
  return res.text
    .split('\n')
    .filter((l) => l && !/^WEBVTT|NOTE|^$|-->|^\d+$/.test(l.trim()))
    .map((l) => l.trim())
    .join(' ')
    .slice(0, 40_000);
}

async function fetchInstagram(url: string): Promise<FetchResult> {
  // Host allowlist fast-path (§6.4.5) — only real IG hosts go to Apify.
  assertUrlAllowed(url);
  const u = new URL(url);
  if (!INSTAGRAM_HOST_RE.test(u.hostname)) throw new FetchBlockedError(new Error(`not an instagram host: ${u.hostname}`));
  await resolveHostIps(u.hostname).catch((e) => wrapSsrf(e));

  const apifyToken = process.env.APIFY_TOKEN;
  if (apifyToken) {
    const res = await fetch('https://api.apify.com/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apifyToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [url] }),
    });
    if (res.ok) {
      const items = (await res.json()) as Array<{
        caption?: string;
        displayUrl?: string;
        ownerUsername?: string;
        type?: string;
      }>;
      const first = items[0];
      if (first) {
        return {
          kind: 'instagram',
          title: null,
          text: first.caption ?? '',
          mediaUrl: first.displayUrl ?? null,
          platform: 'instagram',
          author: first.ownerUsername ?? null,
          // Apify resolves a video's media URL; a photo has none.
          hasVideo: Boolean(first.displayUrl && /\.mp4|video/i.test(first.displayUrl)),
        };
      }
    }
  }
  // Fallback: oEmbed partial metadata (caption via page is rate-limited).
  // B1.2: say so honestly — the import continues as metadata-only and the
  // worker turns this warning into an inbox notice ("Instagram caption
  // unavailable without Apify") instead of failing silently.
  return {
    kind: 'instagram',
    title: null,
    text: '',
    mediaUrl: null,
    platform: 'instagram',
    warnings: apifyToken ? ['INSTAGRAM_CAPTION_UNAVAILABLE'] : ['MISSING_TOKEN:INSTAGRAM_CAPTION_UNAVAILABLE'],
  };
}

async function fetchWeb(url: string): Promise<FetchResult> {
  let text: string;
  try {
    // Full §6.4 stack: validation, DNS denylist, pinned connection, ≤5
    // re-validated redirects, 20s deadline, streamed 100MB byte cap,
    // content-type allowlist enforced before body download.
    ({ text } = await guardedFetch(url, {
      allowedContentTypes: WEB_CONTENT_TYPES,
    }));
  } catch (e) {
    wrapSsrf(e);
  }
  const title = text.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? null;
  const ogImage = text.match(/property="og:image"\s+content="([^"]+)"/i)?.[1] ?? null;
  return { kind: 'web', title, text, mediaUrl: ogImage, platform: new URL(url).hostname };
}

// ── ONDC Beckn buyer-side calls (A3) ─────────────────────────────────────
// Beckn ONDC buyer flow: /search → /select → /init → /confirm → /status on
// the gateway. Auth is the subscriber Authorization header produced by
// `signBeckn` below.
//
// Fail-closed contract: every helper throws when credentials or the gateway
// are missing (never syntheses fake confirmations). The only exception is
// explicit dev mode (`ONDC_DEV=1`), which uses the HMAC dev signature so
// local development can run against a mock gateway.

/** Gateway URL: `ONDC_REGISTRY_URL` (buyer job) or legacy `ONDC_REGISTRY_LOOKUP_URL`. */
export function getOndcGatewayUrl(): string | null {
  return process.env.ONDC_REGISTRY_URL ?? process.env.ONDC_REGISTRY_LOOKUP_URL ?? null;
}

/** BAP URI: `ONDC_SUBSCRIBER_URL` (buyer job) or legacy `ONDC_BAP_URI`. */
export function getOndcBapUri(subscriberId: string): string {
  return (
    process.env.ONDC_SUBSCRIBER_URL ??
    process.env.ONDC_BAP_URI ??
    `https://${subscriberId}.choply.app`
  );
}

function requireOndcGateway(): string {
  const base = getOndcGatewayUrl();
  if (!base) throw new Error('No ONDC registry URL configured (set ONDC_REGISTRY_URL)');
  return base;
}

function requireOndcSubscriber(): string {
  const sub = process.env.ONDC_SUBSCRIBER_ID;
  if (!sub) throw new Error('No ONDC subscriber ID configured (set ONDC_SUBSCRIBER_ID)');
  return sub;
}

function becknBaseContext(action: string, transactionId: string): Record<string, unknown> {
  const sub = requireOndcSubscriber();
  return {
    domain: 'retail',
    country: 'IND',
    city: 'std:080',
    action,
    core_version: '1.2.0',
    bap_id: sub,
    bap_uri: getOndcBapUri(sub),
    transaction_id: transactionId,
    message_id: cryptoRandomId(),
    timestamp: new Date().toISOString(),
  };
}

async function postBeckn<T>(action: string, body: unknown): Promise<T> {
  const base = requireOndcGateway();
  // Throws when no signing key and not in explicit dev mode — fail closed.
  const auth = await signBeckn(body);
  const res = await fetch(`${base.replace(/\/$/, '')}/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: auth },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`ONDC /${action} failed: ${res.status}`);
  return (await res.json()) as T;
}

export interface OndcSearchItem {
  bppId: string;
  itemId: string;
  descriptor: { name: string };
  price: { value: string; currency: string };
  quantity: { available: { count: number } };
  provider: { id: string; descriptor: { name: string } };
}

export interface OndcSearchResponse {
  messageId: string;
  transactionId: string;
  items: OndcSearchItem[];
}

/** Beckn /search — find providers for a given item description in a city.
 *  Pure HTTP call against the configured gateway; signs the request body
 *  with the subscriber's signing key per Beckn's Authorization header.
 *  Throws when ONDC creds/gateway are missing (fail closed — never fakes). */
export async function ondcSearch(params: { city: string; q: string }): Promise<OndcSearchResponse> {
  const transactionId = cryptoRandomId();
  const body = {
    context: { ...becknBaseContext('search', transactionId), city: params.city },
    message: { intent: { item: { descriptor: { name: params.q } }, fulfillment: { end: { location: { city: { code: params.city } } } } } },
  };
  const json = await postBeckn<{
    context: { message_id: string; transaction_id: string };
    message: { catalog: { providers: Array<{ id: string; items: OndcSearchItem[] }> } };
  }>('search', body);
  const items: OndcSearchItem[] = [];
  for (const provider of json.message.catalog.providers ?? []) {
    for (const item of provider.items ?? []) items.push({ ...item, provider: { id: provider.id, descriptor: { name: provider.id } } });
  }
  return { messageId: json.context.message_id, transactionId: json.context.transaction_id, items };
}

export interface OndcSelectParams {
  transactionId: string;
  providerId: string;
  bppId?: string;
  items: Array<{ itemId: string; quantity: number }>;
}

/** Beckn /select — lock the provider/items quote before init. */
export async function ondcSelect(params: OndcSelectParams): Promise<{ messageId: string; transactionId: string }> {
  const body = {
    context: becknBaseContext('select', params.transactionId),
    message: {
      order: {
        provider: { id: params.providerId },
        items: params.items.map((i) => ({ id: i.itemId, quantity: { count: i.quantity } })),
        ...(params.bppId ? { bpp_id: params.bppId } : {}),
      },
    },
  };
  const json = await postBeckn<{ context: { message_id: string; transaction_id: string } }>('select', body);
  return { messageId: json.context.message_id, transactionId: json.context.transaction_id };
}

export interface OndcInitParams {
  transactionId: string;
  providerId: string;
  bppId?: string;
  items: Array<{ itemId: string; quantity: number }>;
  billing?: Record<string, unknown>;
  fulfillment?: Record<string, unknown>;
}

/** Beckn /init — share billing/fulfillment so the BPP can quote delivery. */
export async function ondcInit(params: OndcInitParams): Promise<{ messageId: string; transactionId: string }> {
  const body = {
    context: becknBaseContext('init', params.transactionId),
    message: {
      order: {
        provider: { id: params.providerId },
        items: params.items.map((i) => ({ id: i.itemId, quantity: { count: i.quantity } })),
        billing: params.billing ?? { name: 'Choply buyer' },
        fulfillment: params.fulfillment ?? { type: 'Delivery' },
        ...(params.bppId ? { bpp_id: params.bppId } : {}),
      },
    },
  };
  const json = await postBeckn<{ context: { message_id: string; transaction_id: string } }>('init', body);
  return { messageId: json.context.message_id, transactionId: json.context.transaction_id };
}

/** Beckn /confirm — final commit. The user has already confirmed in our app;
 *  this call turns the draft cart into a real order on the BPP.
 *  Throws without creds (never returns a fake DRAFT order). */
export async function ondcConfirm(params: { transactionId: string; bppId: string; items: Array<{ itemId: string; quantity: number }> }): Promise<{ orderId: string; state: string }> {
  const body = {
    context: becknBaseContext('confirm', params.transactionId),
    message: { order: { provider: { id: params.bppId }, items: params.items.map((i) => ({ id: i.itemId, quantity: { count: i.quantity } })) } },
  };
  const json = await postBeckn<{ context: { message_id: string }; message: { order: { id: string; state: string } } }>(
    'confirm',
    body,
  );
  return { orderId: json.message.order.id, state: json.message.order.state };
}

/** Beckn /status — poll the confirmed order until the BPP reports terminal state. */
export async function ondcStatus(params: { transactionId: string; orderId: string }): Promise<{ orderId: string; state: string }> {
  const body = {
    context: becknBaseContext('status', params.transactionId),
    message: { order_id: params.orderId },
  };
  const json = await postBeckn<{ context: { message_id: string }; message: { order: { id: string; state: string } } }>(
    'status',
    body,
  );
  return { orderId: json.message.order.id, state: json.message.order.state };
}

/**
 * Sign a Beckn request body for the `Authorization` header (subscriber auth).
 *
 * - Production path: when `ONDC_SIGNING_KEY` is set, Ed25519 per the
 *   Beckn/ONDC spec. The key is base64 of the 32-byte seed (or 64-byte
 *   libsodium private key — first 32 bytes are the seed), PKCS8 DER, or PEM.
 *   The signing string is `(created)/(expires)/digest` with a BLAKE2b-512
 *   body digest, signed with Ed25519 and emitted as a `Signature` header.
 * - Dev path: HMAC-SHA256 only when explicitly `ONDC_DEV=1` (local mock
 *   gateways). Uses `ONDC_SIGNING_PRIVATE_KEY` (legacy) or a dev fallback.
 * - Otherwise throws (fail closed — callers must surface the reason, never
 *   fake a confirmation).
 */
export async function signBeckn(body: unknown): Promise<string> {
  const edKey = process.env.ONDC_SIGNING_KEY?.trim();
  if (edKey) {
    const subscriberId = process.env.ONDC_SUBSCRIBER_ID ?? 'choply-bap-dev';
    const keyId = process.env.ONDC_UNIQUE_KEY_ID ?? '1';
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    let digestB64: string;
    try {
      digestB64 = createHash('blake2b512').update(data, 'utf8').digest('base64');
    } catch {
      digestB64 = createHash('sha256').update(data, 'utf8').digest('base64');
    }
    const created = Math.floor(Date.now() / 1000).toString();
    const expires = (Math.floor(Date.now() / 1000) + 3600).toString();
    const signingString = `(created): ${created}\n(expires): ${expires}\ndigest: BLAKE-512=${digestB64}`;
    const privateKey = loadEd25519PrivateKey(edKey);
    const sig = cryptoSign(null, Buffer.from(signingString, 'utf8'), privateKey);
    return (
      `Signature keyId="${subscriberId}|${keyId}|ed25519",algorithm="ed25519",` +
      `created="${created}",expires="${expires}",headers="(created) (expires) digest",` +
      `signature="${sig.toString('base64')}"`
    );
  }
  if (process.env.ONDC_DEV === '1') {
    // Explicit dev mode only — deterministic HMAC for mock gateways.
    const subKey = process.env.ONDC_SIGNING_PRIVATE_KEY ?? 'choply-dev-key';
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    const sig = createHmac('sha256', subKey).update(data).digest('base64');
    return `Signature keyId="${process.env.ONDC_SUBSCRIBER_ID ?? 'choply-bap-dev'}|${process.env.ONDC_UNIQUE_KEY_ID ?? '1'}",algorithm="hmac-sha256",signature="${sig}"`;
  }
  throw new Error('ONDC signing key not configured (set ONDC_SIGNING_KEY)');
}

function loadEd25519PrivateKey(keyMaterial: string): ReturnType<typeof createPrivateKey> {
  const t = keyMaterial.trim();
  if (t.includes('BEGIN')) return createPrivateKey(t);
  const raw = Buffer.from(t, 'base64');
  const prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  if (raw.length === 32) {
    return createPrivateKey({ key: Buffer.concat([prefix, raw]), format: 'der', type: 'pkcs8' });
  }
  if (raw.length === 64) {
    return createPrivateKey({ key: Buffer.concat([prefix, raw.subarray(0, 32)]), format: 'der', type: 'pkcs8' });
  }
  if (raw.length >= 46 && raw.length <= 50 && raw[0] === 0x30) {
    return createPrivateKey({ key: raw, format: 'der', type: 'pkcs8' });
  }
  throw new Error('ONDC_SIGNING_KEY must be base64 of 32 or 64 bytes (ed25519 seed), PKCS8 DER, or PEM');
}

export function cryptoRandomId(): string {
  return crypto.randomUUID();
}
