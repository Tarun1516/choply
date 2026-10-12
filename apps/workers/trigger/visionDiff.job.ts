// FR-3.4 + M-2 (reference-video timeline comparison): async frame-vs-step
// diff during partner sessions. The live loop stays latency-critical; deep-diff
// passes are deferred here.
//
// Two paths in priority order:
//   1. REFERENCE-VIDEO COMPARE — when the recipe was imported with a source
//      video URL and the step has a `reference_timestamp_s`, we download the
//      source video transiently, extract the matching frame with ffmpeg,
//      and ask Gemini to compare it against the user's live frame. This is
//      the plain-req #3 "compare to internet video" path.
//   2. EXPECTED-STATE COMPARE — fallback when no source video is available.
//      We send only the live frame + step's `expected_state` text.
//
// Frames arrive TRANSIENTLY in the payload (base64 JPEG, ≤2MB) and are never
// persisted — only the verdict lands in session_events (FR-3.13 process-only).
// The client-driven variant of this check lives in POST /sessions/:id/frame-check;
// this job is for the live supervisor (docs/09 §3 vision-diff ticker).
import { task } from '@trigger.dev/sdk/v3';
import { and, eq } from 'drizzle-orm';
import { sessionEvents, partnerSessions, sessionTasks, recipeSteps, recipes } from '@choply/db';
import { db } from './_db';
import { analyzeFrame } from '../src/lib/gemini';
import { compareLiveFrameToReference } from '../src/lib/videoSegmenter';

interface VisionDiffPayload {
  sessionId: string;
  stepOrder: number;
  /** Transient base64 JPEG — processed then discarded. */
  frameBase64: string;
}

export const visionDiff = task({
  id: 'vision-diff',
  machine: 'small-1x',
  retry: { maxAttempts: 2 },
  run: async (payload: VisionDiffPayload) => {
    const d = db();
    const [session] = await d
      .select({
        id: partnerSessions.id,
        state: partnerSessions.state,
        recipeId: partnerSessions.recipeId,
      })
      .from(partnerSessions)
      .where(eq(partnerSessions.id, payload.sessionId));
    if (!session || session.state === 'ended') return { skipped: true };

    const [task] = await d
      .select({ label: sessionTasks.label })
      .from(sessionTasks)
      .where(and(eq(sessionTasks.sessionId, payload.sessionId), eq(sessionTasks.taskOrder, payload.stepOrder)));
    if (!task) return { skipped: true };

    const [step] = await d
      .select({
        expectedState: recipeSteps.expectedState,
        referenceTimestampS: recipeSteps.referenceTimestampS,
      })
      .from(recipeSteps)
      .where(and(eq(recipeSteps.recipeId, session.recipeId), eq(recipeSteps.stepOrder, payload.stepOrder)));

    const [recipe] = await d
      .select({ sourceUrl: recipes.sourceUrl })
      .from(recipes)
      .where(eq(recipes.id, session.recipeId));

    // Reference-video path — only when we have a source URL + timestamp + key.
    const apiKey = process.env.GEMINI_API_KEY;
    const refSec = step?.referenceTimestampS ? Number(step.referenceTimestampS) : null;
    let source: 'reference_video' | 'expected_state' = 'expected_state';
    let verdict: { onPath: boolean; confidence: number; observation: string } = {
      onPath: true,
      confidence: 0.3,
      observation: 'vision pass unavailable',
    };

    if (recipe?.sourceUrl && refSec !== null && Number.isFinite(refSec) && apiKey) {
      const ref = await compareLiveFrameToReference({
        sourceUrl: recipe.sourceUrl,
        stepOrder: payload.stepOrder,
        referenceSec: refSec,
        userFrameBase64: payload.frameBase64,
        apiKey,
      });
      if (ref.compared) {
        source = 'reference_video';
        verdict = {
          onPath: ref.onPath,
          confidence: ref.confidence,
          observation: ref.observation,
        };
      }
    }

    // Fallback path — only used if we didn't compare against the source video.
    if (source === 'expected_state') {
      try {
        verdict = await analyzeFrame({
          frameBase64: payload.frameBase64,
          stepLabel: task.label.slice(0, 300),
          expectedState: step?.expectedState ?? null,
        });
      } catch (e) {
        console.error('[vision-diff] model call failed:', e instanceof Error ? e.message : e);
      }
    }

    await d.insert(sessionEvents).values({
      sessionId: payload.sessionId,
      kind: verdict.onPath ? 'question' : 'off_path_flag',
      payload: {
        stepOrder: payload.stepOrder,
        observation: verdict.observation,
        confidence: verdict.confidence,
        source,
        referenceSec: refSec,
      },
    });

    return { ok: true, onPath: verdict.onPath, confidence: verdict.confidence, source };
  },
});
