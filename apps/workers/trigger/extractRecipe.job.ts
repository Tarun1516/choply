// FR-1.2: share → fetch → Gemini extract → validate → save recipe + children.
// ×3 backoff. Enqueued from POST /imports and POST /recipes/from-voice.
// Confidence gating per docs/09 §5.3: ≥0.85 ready · 0.5–0.85 ready(needs
// review flag) · <0.5 or isRecipe=false → not_a_recipe (bookmark fallback).
//
// changes.md §7 — VIDEO-FIRST: for Reel/Shorts/YouTube/TikTok shares the
// priority path is `fetch → Gemini video understanding → schema-constrained
// Recipe`. The screenshot/text path is a FALLBACK, not a co-equal branch: a
// platform that blocks video download still produces a recipe rather than a
// dead end. Blog/text imports are last.
//
// changes.md §8 — the recipe's NAME is the source video's own title, after
// noise-stripping. `titleSource` records the origin so the review UI can show
// it, and a user edit ('user') is never overwritten on re-import.
import { task } from '@trigger.dev/sdk/v3';
import { eq, sql } from 'drizzle-orm';
import { imports, importJobs, recipes, recipeIngredients, recipeSteps, voiceNotes, inboxItems } from '@uneats/db';
import { db } from './_db';
import type { ExtractedRecipe } from '../src/lib/gemini';
import { extractRecipeFromPayload, extractRecipeFromVideo, extractRecipeFromUploadedVideo, extractRecipeFromImage, isImagePayload, resolveImageBytes, bytesToBase64 } from '../src/lib/gemini';
import { fetchShareable, downloadVideo, socialHost, VideoTooLongError } from '../src/lib/fetchers';
import { predictServings, chooseTitle, extractRecipeFromJsonLd, dietTagsFor, type JsonLdRecipe } from '@uneats/shared';
import { trackEvent, ANALYTICS_EVENTS } from '@uneats/shared';

/** Prefix of an import whose payload is a shared video file already uploaded
 *  to the Gemini Files API: `gemini-video:files/<id>|<mime>`. */
const UPLOADED_VIDEO = 'gemini-video:';

/** The pipeline itself, separate from the task so the local stack can run it
 *  without a Trigger.dev deployment. */
export async function runExtractRecipe(payload: { importId: string }) {
    const d = db();
    const [imp] = await d.select().from(imports).where(eq(imports.id, payload.importId));
    if (!imp) throw new Error(`import ${payload.importId} not found`);
    if (imp.recipeId && imp.status === 'ready') return { recipeId: imp.recipeId };

    await d.update(imports).set({ status: 'processing' }).where(eq(imports.id, imp.id));
    // Attempt = prior job rows for this import + 1 (status is unreliable —
    // a failed run leaves status 'failed', which retry resets to queued).
    const [{ count: priorAttempts } = { count: 0 }] = await d
      .select({ count: sql<number>`count(*)::int` })
      .from(importJobs)
      .where(eq(importJobs.importId, imp.id));
    const attempt = Number(priorAttempts ?? 0) + 1;
    const started = performance.now();

    try {
      // Assigned on every branch; `!` because the video-fallback nesting
      // defeats TS control-flow analysis.
      let extracted!: ExtractedRecipe;
      let fetcherUsed: string | null = null;
      let sourceUrl: string | null = null;
      let voiceNoteId: string | null = null;
      let fetchedMediaUrl: string | null = null;
      let fetchWarnings: string[] = [];
      /**
       * NF17 — which rung of the fallback chain produced this recipe:
       * 'jsonld' (page's own structured data) | 'video' | 'text' | 'vision' |
       * 'voice'. Reported back to the client so "why does this list look
       * different" has an answer.
       */
      let extractionPath: 'jsonld' | 'video' | 'text' | 'vision' | 'voice' = 'text';
      // Source metadata title + creator handle (changes.md §8). The model's
      // own `title` is only used when this is absent or unusable.
      let sourceTitle: string | null = null;
      let sourceAuthor: string | null = null;
      /** True when video understanding actually produced the recipe. */
      let usedVideoUnderstanding = false;

      if (imp.payloadKind === 'url') {
        const fetched = await fetchShareable(imp.rawPayload);
        fetcherUsed = fetched.kind;
        sourceUrl = imp.rawPayload;
        fetchedMediaUrl = fetched.mediaUrl;
        fetchWarnings = fetched.warnings ?? [];
        sourceTitle = fetched.title ?? null;
        sourceAuthor = fetched.author ?? null;

        // Rung 1 (NF17): the page's own schema.org/Recipe. It is the
        // publisher's exact words, so it beats re-reading the rendered page:
        // no transcription error, no token spend, and it works when the model
        // is down. Skipped for video pages, where the video is the source.
        // A social post may hold a video even when its metadata did not say so
        // (Instagram and X often do not): try for the video either way.
        const mayHaveVideo = Boolean(fetched.hasVideo) || socialHost(imp.rawPayload) !== null;
        const jsonLd = !fetched.hasVideo && fetched.text ? extractRecipeFromJsonLd(fetched.text) : null;
        if (jsonLd) {
          extracted = jsonLdToExtracted(jsonLd);
          fetcherUsed = 'jsonld';
          extractionPath = 'jsonld';
        }

        // Primary path (docs/09 §5, ADR-004, changes.md §7): transient video
        // download → Gemini video understanding (audio + on-screen text +
        // frames in one call). Any failure falls back to the text/subtitle
        // path below, so one blocked platform never becomes a dead end.
        let videoDone = false;
        if (!jsonLd && mayHaveVideo && process.env.GEMINI_VIDEO_UNDERSTANDING !== 'off') {
          const video = await downloadVideo(imp.rawPayload).catch(() => null);
          if (video) {
            try {
              extracted = await extractRecipeFromVideo(video.bytes, video.mime);
              fetcherUsed = `${fetched.kind}-video`;
              videoDone = true;
              usedVideoUnderstanding = true;
              extractionPath = 'video';
            } catch (e) {
              console.warn('[extract] video understanding fell back to text:', e instanceof Error ? e.message : e);
              fetchWarnings.push('VIDEO_FALLBACK_TO_TEXT');
            }
          } else {
            // No rendition fit the cap — screenshot/text path, honestly noted.
            fetchWarnings.push('VIDEO_UNAVAILABLE_TEXT_FALLBACK');
          }
        }
        if (!videoDone && !jsonLd) {
          // Neither a video nor any words: there is nothing to read, and a
          // model asked to read nothing would make a recipe up.
          if (!fetched.text.trim()) {
            throw new Error('Could not read this post: the platform would not serve its video or caption. Share the video file or a screenshot instead.');
          }
          extracted = await extractRecipeFromPayload({ kind: fetched.kind, raw: fetched.text });
          extractionPath = 'text';
        }
      } else if (imp.payloadKind === 'voice') {
        // API already ran STT (R2 binding lives there); rawPayload carries
        // { transcript, voiceNoteId }. Extraction runs on the transcript.
        const envelope = JSON.parse(imp.rawPayload) as { transcript: string; voiceNoteId: string };
        voiceNoteId = envelope.voiceNoteId;
        if (!envelope.transcript?.trim()) throw new Error('voice note has no transcript');
        fetcherUsed = 'sarvam-stt';
        extractionPath = 'voice';
        extracted = await extractRecipeFromPayload({ kind: 'voice_transcript', raw: envelope.transcript });
      } else if (imp.payloadKind === 'media' && imp.rawPayload.startsWith(UPLOADED_VIDEO)) {
        // A video file shared from the phone (not a link).
        const [name = '', mime = 'video/mp4'] = imp.rawPayload.slice(UPLOADED_VIDEO.length).split('|');
        extracted = await extractRecipeFromUploadedVideo(name, mime);
        fetcherUsed = 'shared-video';
        extractionPath = 'video';
        usedVideoUnderstanding = true;
      } else if (isImagePayload(imp.payloadKind, imp.rawPayload)) {
        // Screenshot / image import (FR-1.2): Gemini vision OCR → the same
        // zod-validated recipe JSON as the text path, so the confidence
        // buckets below (≥0.85 ready / 0.5–0.85 needs-review / <0.5
        // not-a-recipe) apply unchanged. Bytes are transient — never persisted.
        const { bytes, mime } = await resolveImageBytes(imp.rawPayload);
        if (bytes.byteLength === 0) throw new Error('empty image payload');
        if (bytes.byteLength > 10 * 1024 * 1024) throw new Error('image exceeds 10MB processing cap');
        fetcherUsed = 'gemini-vision-ocr';
        extractionPath = 'vision';
        extracted = await extractRecipeFromImage(bytesToBase64(bytes), mime);
      } else {
        extracted = await extractRecipeFromPayload({ kind: imp.payloadKind, raw: imp.rawPayload });
      }

      // Not-a-recipe / low-confidence gate (FR-1.3): no library write; the raw
      // payload stays on the import so the user can bookmark-with-notes or edit.
      const confidence = Number(extracted.confidence);
      if (!isFinite(confidence) || confidence < 0.5) {
        await d.update(imports).set({ status: 'not_a_recipe', failureReason: `low confidence ${confidence}` }).where(eq(imports.id, imp.id));
        await d.insert(inboxItems).values({
          userId: imp.ownerId,
          type: 'import_done',
          payload: { importId: imp.id, outcome: 'not_a_recipe' },
          actionState: 'pending',
        });
        await d.insert(importJobs).values({
          importId: imp.id,
          attempt,
          fetcherUsed,
          stageReached: 'structure',
          model: process.env.GEMINI_EXTRACT_MODEL ?? null,
          confidence: String(confidence),
          costUsd: '0',
          triggerRunId: payload.importId,
        });
        trackEvent(process.env, imp.ownerId, ANALYTICS_EVENTS.importCompleted, { platform: imp.platform ?? 'unknown', status: 'not_a_recipe' });
        return { outcome: 'not_a_recipe', confidence };
      }

      const prediction = predictServings(
        extracted.ingredients.map((i) => ({ name: i.name, qty: i.qty, unit: i.unit })),
      );
      const servings = extracted.servings ?? prediction.serves;
      const thumbnailUrl = extracted.thumbnailUrl ?? (fetcherUsed ? fetchedMediaUrl : null);

      // changes.md §8 — the recipe's NAME is the source's own title (video,
      // blog or pin), stripped of platform noise. The model's guess only wins
      // when the source has no usable title, and the origin is recorded.
      const titled = chooseTitle(sourceTitle, extracted.title);

      const [recipe] = await d
        .insert(recipes)
        .values({
          ownerId: imp.ownerId,
          createdBy: imp.ownerId,
          sourceType: 'import',
          sourceUrl,
          title: titled.title,
          titleSource: titled.source,
          body: { description: extracted.description, ingredients: extracted.ingredients, steps: extracted.steps },
          servings: String(servings),
          servingPrediction: { serves: prediction.serves, basis: prediction.basis, confidence },
          prepMinutes: extracted.prepMinutes,
          cookMinutes: extracted.cookMinutes,
          cuisine: extracted.cuisine,
          course: extracted.course,
          // Diets are also read off the ingredient list, only when the reading is sure.
          dietTags: confidence >= 0.85
            ? [...new Set([...(extracted.dietTags ?? []), ...dietTagsFor({
              id: '', title: titled.title ?? '', servings: null, createdAt: '', steps: [],
              ingredients: extracted.ingredients.map((i) => ({ name: i.name, quantity: null, unit: null })),
            })])]
            : extracted.dietTags,
          thumbnailUrl,
          language: extracted.language,
          confidence: String(confidence),
          // Attribution (FR-1.5 / changes.md §7): creator handle + source URL.
          // fieldConfidence rides along so the review UI can point at the
          // section to check instead of one blob score.
          sourceAttribution: {
            platform: fetcherUsed ?? undefined,
            url: sourceUrl ?? undefined,
            author: sourceAuthor ?? extracted.sourceAttribution?.author ?? undefined,
            extractedViaVideo: usedVideoUnderstanding,
            extractionPath,
            ...(extracted.fieldConfidence ? { fieldConfidence: extracted.fieldConfidence } : {}),
          },
        })
        .returning({ id: recipes.id });
      if (!recipe) throw new Error('recipe insert returned no row');

      // Child rows power search, calendar↔pantry checks and the editor
      // (docs/05 recipes domain) — imports must materialize them too.
      if (extracted.ingredients.length > 0) {
        await d.insert(recipeIngredients).values(
          extracted.ingredients.map((i, idx) => ({
            recipeId: recipe!.id,
            lineOrder: idx,
            name: i.name,
            quantity: i.qty != null ? String(i.qty) : null,
            unit: i.unit ?? null,
            groupHeader: i.group ?? null,
          })),
        );
      }
      if (extracted.steps.length > 0) {
        await d.insert(recipeSteps).values(
          extracted.steps.map((s) => ({
            recipeId: recipe!.id,
            stepOrder: s.index,
            text: s.text,
            timerSeconds: s.timerSec ?? null,
            expectedState: s.expectedState ?? null,
            referenceTimestampS: s.startSec != null ? String(s.startSec) : null,
          })),
        );
      }

      // Status vocabulary is queued/processing/ready/failed/not_a_recipe
      // (docs/06 §2.2) — GET /imports filters key off these exact values.
      // Confidence buckets (docs/09 §5.3): ≥0.85 ready · 0.5–0.85 ready with
      // needsReview flag · <0.5 not_a_recipe (handled above).
      await d.update(imports).set({ status: 'ready', recipeId: recipe.id }).where(eq(imports.id, imp.id));

      // Notify the owner (inbox row; push-dispatch cron fans out to devices).
      // B1.2: fetch caveats (e.g. Instagram caption unavailable without
      // Apify) ride along so the user knows WHY the recipe may be thin.
      const needsReview = confidence < 0.85;
      await d.insert(inboxItems).values({
        userId: imp.ownerId,
        type: 'import_done',
        payload: {
          importId: imp.id,
          recipeId: recipe.id,
          confidence,
          // Which rung of the import chain produced this recipe (NF17).
          extractionPath,
          ...(needsReview ? { needsReview: true } : {}),
          ...(fetchWarnings.length > 0 ? { warnings: fetchWarnings } : {}),
        },
        actionState: 'pending',
      });

      // Voice notes attach to their derived recipe (FR-1.6 "delete audio only").
      if (voiceNoteId) {
        await d.update(voiceNotes).set({ recipeId: recipe.id }).where(eq(voiceNotes.id, voiceNoteId));
      }

      await d.insert(importJobs).values({
        importId: imp.id,
        attempt,
        fetcherUsed,
        stageReached: 'saved',
        model: process.env.GEMINI_EXTRACT_MODEL ?? null,
        confidence: String(confidence),
        costUsd: '0',
        triggerRunId: payload.importId,
      });
      trackEvent(process.env, imp.ownerId, ANALYTICS_EVENTS.importCompleted, { platform: fetcherUsed ?? imp.payloadKind ?? 'unknown', status: 'ready' });
      return { recipeId: recipe.id, ms: Math.round(performance.now() - started), confidence, extractionPath };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // FR-1 edge: over-60-minute videos fail as UNSUPPORTED_MEDIA (415
      // semantics), not a generic PROVIDER_ERROR — the client offers the
      // screenshot-import path instead of a blind retry.
      const failureReason =
        e instanceof VideoTooLongError
          ? `UNSUPPORTED_MEDIA: video exceeds the 60-minute processing cap — share a screenshot or a shorter clip instead`
          : message.slice(0, 500);
      await d
        .update(imports)
        .set({ status: 'failed', failureReason })
        .where(eq(imports.id, imp.id));
      // Only the FINAL attempt notifies — intermediate retries stay silent.
      if (attempt >= 3) {
        await d.insert(inboxItems).values({
          userId: imp.ownerId,
          type: 'import_failed',
          payload: { importId: imp.id, reason: message.slice(0, 200) },
          actionState: 'pending',
        });
      }
      await d.insert(importJobs).values({
        importId: imp.id,
        attempt,
        stageReached: 'failed',
        error: { message: message.slice(0, 500) },
        triggerRunId: payload.importId,
      });
      throw e;
    }
}

export const extractRecipe = task({
  id: 'extract-recipe',
  machine: 'medium-1x',
  // Downloading and watching a video takes longer than reading a page.
  maxDuration: 900,
  retry: { maxAttempts: 3, minTimeoutInMs: 5_000, factor: 2 },
  run: runExtractRecipe,
});

/**
 * Map a schema.org/Recipe onto the extraction shape the rest of the job uses.
 *
 * Confidence is high but not 1: JSON-LD is the publisher's own text, yet it
 * occasionally describes a variant or carries leftover fields, so the review
 * UI still gets a score it can gate on.
 */
function jsonLdToExtracted(recipe: JsonLdRecipe): ExtractedRecipe {
  const lang = recipe.language ? recipe.language.slice(0, 2).toLowerCase() : 'en';
  return {
    title: recipe.title,
    description: recipe.description,
    servings: recipe.servings,
    prepMinutes: recipe.prepMinutes,
    cookMinutes: recipe.cookMinutes,
    cuisine: recipe.cuisine,
    course: recipe.course,
    dietTags: recipe.dietTags,
    language: lang,
    thumbnailUrl: recipe.thumbnailUrl,
    ingredients: recipe.ingredients.map((i) => ({ name: i.name, qty: i.qty, unit: i.unit })),
    steps: recipe.steps,
    confidence: 0.95,
    fieldConfidence: {
      title: 0.95,
      ingredients: recipe.ingredients.length > 0 ? 0.98 : 0.3,
      steps: recipe.steps.length > 0 ? 0.95 : 0.3,
      servings: recipe.servings != null ? 0.95 : 0.5,
      timing: recipe.prepMinutes != null || recipe.cookMinutes != null ? 0.95 : 0.5,
    },
    sourceAttribution: { author: recipe.author ?? undefined },
  };
}
