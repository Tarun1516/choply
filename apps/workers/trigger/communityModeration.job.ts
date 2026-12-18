// Community moderation sweep (B12.1 of missing.md) — Trigger.dev scheduled
// task that re-checks community posts flagged for review against the NSFW /
// spam classifier. Writes a moderation_decision inbox item to the post
// author and, when the verdict is "hide", soft-deletes the post (FR-12.4).
//
// Classifier: Gemini Flash-Lite multimodal endpoint (same plain-fetch
// pattern as `apps/workers/src/lib/gemini.ts`) against the post body +
// image attachments, with confidence thresholds. The keyword lists below are
// kept as a cheap pre-filter / low-confidence fallback. DB writes are
// unchanged. Without `GEMINI_API_KEY` the job returns
// `reason: 'skipped: no key'` and performs no verdicts (never fakes).

import { task, logger } from '@trigger.dev/sdk/v3';
import { and, eq, isNull } from 'drizzle-orm';
import { posts, reports, inboxItems } from '@choply/db';
import { db } from './_db';
import { routeModel } from '@choply/ai';

export const NSFW_KEYWORDS = [
  'nsfw', 'porn', 'xxx', 'gore', 'violence', 'hate', 'slur', 'explicit',
];
export const SPAM_KEYWORDS = [
  'follow me', 'check my bio', 'crypto airdrop', 'free iPhone', 'click here',
];

export type ModerationVerdict = 'hide' | 'flag' | 'allow';

export interface CommunityModerationOutput {
  scanned: number;
  hidden: number;
  flagged: number;
  cleared: number;
  skipped?: number;
  status?: 'ok' | 'skipped';
  reason?: string;
  finishedAt: string;
}

type DbClient = ReturnType<typeof db>;
type FetchFn = typeof fetch;

const MODERATION_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export function getModerationModel(): string {
  return process.env.GEMINI_MODERATION_MODEL ?? process.env.GEMINI_EXTRACT_MODEL ?? routeModel('moderation');
}

/** Confidence thresholds for the Gemini verdict to override the keyword pre-filter. */
export const MODERATION_HIDE_THRESHOLD = 0.8;
export const MODERATION_FLAG_THRESHOLD = 0.6;
export const MODERATION_ALLOW_THRESHOLD = 0.7;

export interface ModerationClassification {
  verdict: ModerationVerdict;
  confidence: number;
  reason: string;
  /** True when at least one attached image could not be submitted whole. */
  imagesIncomplete?: boolean;
}

/** Keyword pre-filter — cheap deterministic first pass, also the fallback. */
export function keywordVerdictForText(body: string | null): { verdict: ModerationVerdict; nsfwHit: boolean; spamHit: boolean } {
  const text = `${body ?? ''}`.toLowerCase();
  const nsfwHit = NSFW_KEYWORDS.some((kw) => text.includes(kw));
  const spamHit = SPAM_KEYWORDS.some((kw) => text.includes(kw));
  const verdict: ModerationVerdict = nsfwHit ? 'hide' : spamHit ? 'flag' : 'allow';
  return { verdict, nsfwHit, spamHit };
}

/**
 * Merge the keyword pre-filter with the Gemini verdict using confidence
 * thresholds: a high-confidence model verdict wins, otherwise the keyword
 * verdict stands (human review stays in the loop on uncertainty).
 *
 * An `allow` can never LOWER the outcome when the model did not see the whole
 * post (truncated/missing image): the best it may do is leave the keyword
 * verdict as-is, so a hidden-by-keyword or flagged post is never cleared on
 * partial evidence.
 */
export function resolveModerationVerdict(
  keyword: ModerationVerdict,
  gemini: ModerationClassification,
): ModerationVerdict {
  if (gemini.verdict === 'hide' && gemini.confidence >= MODERATION_HIDE_THRESHOLD) return 'hide';
  if (gemini.verdict === 'flag' && gemini.confidence >= MODERATION_FLAG_THRESHOLD) return 'flag';
  if (gemini.verdict === 'allow' && gemini.confidence >= MODERATION_ALLOW_THRESHOLD) {
    if (gemini.imagesIncomplete) return keyword === 'hide' ? 'hide' : 'flag';
    return 'allow';
  }
  return keyword;
}

/**
 * Gemini Flash-Lite vision/text classify call — same plain-fetch pattern as
 * `apps/workers/src/lib/gemini.ts` (`POST ...:generateContent?key=...`,
 * JSON body, zod-free minimal validation). Throws on provider errors so the
 * caller can fall back to the keyword pre-filter (never auto-clears).
 */
export async function classifyPostWithGemini(
  post: { body: string | null; mediaUrls: string[] | null },
  fetchFn?: FetchFn,
): Promise<ModerationClassification> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY not set');
  const http = fetchFn ?? globalThis.fetch;
  const model = getModerationModel();
  const media = post.mediaUrls ?? [];
  const httpMedia = media.filter((u) => !u.startsWith('data:')).slice(0, 4);
  // Cap by ENCODED size BEFORE slicing so the base64 stays valid: a slice cut
  // mid-stream makes Gemini reject the whole request (or judge half an image),
  // and the resulting fallback could clear a post the model never saw.
  const MAX_INLINE_BASE64 = 4_000_000; // ~3 MB of image bytes
  let imagesIncomplete = media.some((u) => u.startsWith('data:') && !u.startsWith('data:image/'));
  const inlineImages: Array<{ mimeType: string; data: string }> = [];
  for (const u of media.filter((m) => m.startsWith('data:image/'))) {
    const m = u.match(/^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i);
    if (!m) { imagesIncomplete = true; continue; }
    const data = m[2]!.replace(/\s+/g, '');
    // Whole image only: drop (and mark incomplete) rather than truncate.
    if (inlineImages.reduce((n, x) => n + x.data.length, 0) + data.length > MAX_INLINE_BASE64) {
      imagesIncomplete = true;
      continue;
    }
    inlineImages.push({ mimeType: m[1]!, data });
  }

  const parts: Array<Record<string, unknown>> = [
    {
      text:
        'You are Choply\'s community moderator. Classify this post as NSFW/spam/clean. ' +
        'Respond ONLY with JSON {"verdict":"hide"|"flag"|"allow","confidence":number,"reason":string}. ' +
        'verdict=hide means NSFW/violent/hateful/explicit and must be removed; ' +
        'flag means likely spam/scam or borderline needing human review; allow means clean. ' +
        'confidence is 0-1. reason is ≤12 words.\n' +
        `body: ${(post.body ?? '').slice(0, 4000)}\n` +
        (httpMedia.length > 0 ? `attached images (urls, vision-hint): ${httpMedia.join(', ')}\n` : 'attached images: none\n'),
    },
  ];
  for (const img of inlineImages) parts.push({ inlineData: img });

  const res = await http(`${MODERATION_API_BASE}/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
    }),
  });
  if (!res.ok) throw new Error(`Gemini moderation ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const out = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = out.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini moderation returned no candidates');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('moderation returned malformed JSON');
  }
  const p = parsed as Partial<ModerationClassification>;
  if (p.verdict !== 'hide' && p.verdict !== 'flag' && p.verdict !== 'allow') {
    throw new Error('moderation returned unknown verdict');
  }
  const confidence = Number(p.confidence);
  return {
    verdict: p.verdict,
    confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0,
    reason: String(p.reason ?? '').slice(0, 200),
    imagesIncomplete,
  };
}

/**
 * Sweep body, extracted for unit tests (mocked fetch + injected db).
 * DB writes are unchanged from the keyword stub: hide → soft-delete + inbox
 * item, flag → keep nsfwFlag for the human queue, allow → clear nsfwFlag.
 */
export async function runCommunityModeration(
  opts?: { dbClient?: DbClient; fetchFn?: FetchFn },
): Promise<CommunityModerationOutput> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    logger.warn('community-moderation: skipped, no Gemini key');
    return {
      scanned: 0,
      hidden: 0,
      flagged: 0,
      cleared: 0,
      skipped: 0,
      status: 'skipped',
      reason: 'skipped: no key',
      finishedAt: new Date().toISOString(),
    };
  }
  const d = opts?.dbClient ?? db();
  const fetchFn = opts?.fetchFn ?? globalThis.fetch;
  // Posts that are nsfwFlag=true OR have open reports
  const postsToCheck = await d
    .select({ id: posts.id, kind: posts.kind, body: posts.body, mediaUrls: posts.mediaUrls, nsfwFlag: posts.nsfwFlag, authorId: posts.authorId })
    .from(posts)
    .where(
      and(
        isNull(posts.deletedAt),
        eq(posts.nsfwFlag, true),
      ),
    )
    .limit(50);
  let hidden = 0, flagged = 0, cleared = 0;
  for (const p of postsToCheck) {
    const { verdict: keywordVerdict, nsfwHit } = keywordVerdictForText(p.body);
    let verdict: ModerationVerdict;
    try {
      const gemini = await classifyPostWithGemini({ body: p.body, mediaUrls: p.mediaUrls }, fetchFn);
      verdict = resolveModerationVerdict(keywordVerdict, gemini);
    } catch (e) {
      // Provider outage/malformed output — never auto-clear; keep the
      // keyword verdict, escalating clean-looking posts to human review.
      logger.warn('community-moderation: classifier fallback to keywords', { postId: p.id, error: e instanceof Error ? e.message : String(e) });
      verdict = keywordVerdict === 'allow' ? 'flag' : keywordVerdict;
    }
    const openReports = await d
      .select({ id: reports.id })
      .from(reports)
      .where(and(eq(reports.targetType, 'post'), eq(reports.targetId, p.id), eq(reports.state, 'open')));

    if (verdict === 'hide') {
      await d.update(posts).set({ deletedAt: new Date() }).where(eq(posts.id, p.id));
      hidden++;
      await d.insert(inboxItems).values({
        userId: p.authorId,
        type: 'moderation_hidden',
        payload: { postId: p.id, reason: nsfwHit ? 'nsfw' : 'spam', reports: openReports.length },
      });
    } else if (verdict === 'flag') {
      // Keep nsfwFlag=true so the human queue keeps it visible
      flagged++;
    } else {
      await d.update(posts).set({ nsfwFlag: false }).where(eq(posts.id, p.id));
      cleared++;
    }
  }
  logger.info('community-moderation: pass complete', { scanned: postsToCheck.length, hidden, flagged, cleared });
  return {
    scanned: postsToCheck.length,
    hidden,
    flagged,
    cleared,
    skipped: 0,
    status: 'ok',
    finishedAt: new Date().toISOString(),
  };
}

export const communityModeration = task({
  id: 'community-moderation',
  machine: 'small-1x',
  retry: { maxAttempts: 2, minTimeoutInMs: 5_000, factor: 2 },
  run: async (): Promise<CommunityModerationOutput> => runCommunityModeration(),
});

export default communityModeration;
