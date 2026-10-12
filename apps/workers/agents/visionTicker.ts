// Producer for the deferred reference-timeline diff (FR-3.4, plain-req #3).
//
// The heavy `vision-diff` task (apps/workers/trigger/visionDiff.job.ts) does a
// true pixel-vs-pixel compare: it downloads the source video, ffmpeg-extracts
// the frame at the step's `reference_timestamp_s`, and asks Gemini how the
// cook's live frame compares. The live Gemini-socket path-check stays
// latency-critical and single-frame; this ticker samples frames every
// VISION_DIFF_INTERVAL_MS and defers the deep compare to the task.
//
// It runs OUTSIDE the Trigger.dev runtime (the agent worker is a plain node
// process), so we trigger over the same HTTP API the API worker uses. Absent
// TRIGGER_SECRET_KEY / GEMINI_API_KEY it degrades silently — the session keeps
// its single-frame live checks; nothing downstream depends on this firing.
const TRIGGER_API = 'https://api.trigger.dev/api/v1';
export const VISION_DIFF_INTERVAL_MS = 30_000;
/** Floor between two dispatches caused by step changes. */
export const MIN_STEP_CHANGE_GAP_MS = 5_000;

export interface VisionTickerDeps {
  sessionId: string;
  /** Recipe source URL — no source video means no reference to diff against. */
  sourceUrl: string | null;
  now?: () => number;
  /** Injected for tests; defaults to the Trigger.dev HTTP trigger. */
  trigger?: (taskId: string, payload: Record<string, unknown>) => Promise<boolean>;
  log?: (msg: string) => void;
}

/** Per-session last-dispatch timestamps; a session supervises at ≤1 FPS. */
const lastDispatch = new Map<string, number>();
/** Per-session step the ticker last dispatched for. docs/09 §2 path 3 samples
 *  "every ~30s, plus on step change" — the step-change trigger bypasses the
 *  30s throttle because a fresh step is exactly when an off-path verdict is
 *  most useful (and most likely, e.g. the cook skipped a stage). */
const lastStep = new Map<string, number>();

async function httpTrigger(taskId: string, payload: Record<string, unknown>): Promise<boolean> {
  const key = process.env.TRIGGER_SECRET_KEY;
  if (!key) return false;
  try {
    const res = await fetch(`${TRIGGER_API}/tasks/${taskId}/trigger`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Called from the frame path (≤ once per frame). Enqueues a vision-diff for
 * `stepOrder` at most once per VISION_DIFF_INTERVAL_MS per session, and only
 * when a source video exists (otherwise there is nothing to compare against).
 * Returns true if a diff was dispatched this call.
 */
export async function maybeEnqueueVisionDiff(
  deps: VisionTickerDeps,
  stepOrder: number,
  frameBase64: string,
): Promise<boolean> {
  const { sessionId, sourceUrl } = deps;
  if (!sourceUrl) return false; // expected-state compare is already inline; skip the task
  if (!process.env.GEMINI_API_KEY || !process.env.TRIGGER_SECRET_KEY) return false;
  if (!frameBase64) return false;

  const now = (deps.now ?? Date.now)();
  const last = lastDispatch.get(sessionId) ?? 0;
  // Step change → dispatch immediately, bypassing the interval throttle.
  // Still bounded by MIN_STEP_GAP so a flapping task list cannot spam the queue.
  const prevStep = lastStep.get(sessionId);
  const stepChanged = prevStep !== undefined && prevStep !== stepOrder;
  const minGap = stepChanged ? MIN_STEP_CHANGE_GAP_MS : VISION_DIFF_INTERVAL_MS;
  if (now - last < minGap) return false;
  lastDispatch.set(sessionId, now);
  lastStep.set(sessionId, stepOrder);

  const trigger = deps.trigger ?? httpTrigger;
  const ok = await trigger('vision-diff', { sessionId, stepOrder, frameBase64 });
  if (!ok) {
    // Roll the throttle back so a transient trigger outage doesn't cost a full
    // interval — the next frame can retry immediately.
    lastDispatch.delete(sessionId);
    deps.log?.(`[vision-ticker] ${sessionId} dispatch failed`);
  }
  return ok;
}

/** Test/lifecycle hook: drop a session's throttle entry when it ends. */
export function resetVisionTicker(sessionId: string): void {
  lastDispatch.delete(sessionId);
  lastStep.delete(sessionId);
}
