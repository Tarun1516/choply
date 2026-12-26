// Config-driven model routing (docs/09 §1, normative).
//
// The AI system design specifies "Routing is config-driven (ai/model-routing.ts)
// so a pricing change or deprecation is a one-line edit + OTA update, not a
// release." In practice seven model strings were hardcoded across six files
// (apps/api/src/lib/gemini.ts, apps/api/src/lib/geminiVision.ts,
// apps/workers/src/lib/gemini.ts, apps/workers/agents/agentWorker.ts,
// apps/workers/agents/toolRouter.ts, apps/workers/trigger/agentRun.job.ts,
// apps/workers/trigger/communityModeration.job.ts,
// apps/workers/src/lib/gemini.ts, packages/ai/src/evals/liveHost.ts), so a
// price change or a model deprecation meant editing every call site and
// redeploying — exactly what the doc said would not happen.
//
// This module is that single source. Every consumer resolves its model through
// `routeModel(task)`; env overrides let an operator pin a task to a different
// model without a code change (docs/03 D-locked table is the default).

export type ModelTask =
  | 'live_voice'            // Gemini Live native-audio session
  | 'live_vision'           // in-session camera frames
  | 'vision_diff'           // async off-path detection
  | 'extraction_video'      // video understanding → recipe JSON
  | 'extraction_image'      // screenshot OCR → recipe JSON
  | 'extraction_text'       // caption / transcript structuring
  | 'stt_indic'             // Sarvam/Deepgram async STT
  | 'tts_indic'             // Indic TTS
  | 'tts_premium'           // premium voice pack (add-on gated)
  | 'discovery_chat'        // F2 discovery
  | 'discovery_free_tier'   // F2 discovery on Free
  | 'agent_cheap'           // shopping delta, budget, kitchen mgmt
  | 'agent_complex'         // event planning, recipe improvement
  | 'embeddings'            // memory + recipe search
  | 'summarize'             // session summaries, chat compaction
  | 'moderation';           // community NSFW/spam screen

export interface ModelRoute {
  task: ModelTask;
  /** Primary model id. */
  model: string;
  /** Ordered fallbacks, tried when the primary errors. */
  fallbacks: string[];
  /** Approximate USD per unit, for the cost telemetry table (docs/09 §9). */
  approxCostUsd: string;
  /** Why this model — kept next to the id so a future edit has the rationale. */
  note: string;
}

/** docs/09 §1 model routing table. */
export const MODEL_ROUTES: readonly ModelRoute[] = [
  {
    task: 'live_voice',
    model: 'gemini-2.5-flash-native-audio-preview-09-2025',
    fallbacks: ['gpt-realtime-2.1'],
    approxCostUsd: '$0.12–0.14 / 10 min audio-only',
    note: 'Only Gemini has native 1 FPS camera; OpenAI fallback is voice-only (docs/03 §2.2).',
  },
  {
    task: 'live_vision',
    model: 'gemini-2.5-flash-native-audio-preview-09-2025',
    fallbacks: [],
    approxCostUsd: '+$0.16–0.47 / 10 min',
    note: 'Native video-in rides the same socket as audio.',
  },
  {
    task: 'vision_diff',
    model: 'gemini-2.5-flash',
    fallbacks: ['gemini-2.5-flash-lite'],
    approxCostUsd: '~$0.14 / 10 min session',
    note: 'Async compare runs outside the Live session; nudges injected back.',
  },
  {
    task: 'extraction_video',
    // 2.x is retired for new API keys (404), which failed every import.
    model: 'gemini-3.5-flash',
    fallbacks: ['gemini-3.5-flash-lite'],
    approxCostUsd: '$0.01–0.04 / 60s video',
    note: 'Gemini video understanding collapses STT + keyframes + LLM (docs/03 §4).',
  },
  {
    task: 'extraction_image',
    // 2.x is retired for new API keys (404), which failed every import.
    model: 'gemini-3.5-flash',
    fallbacks: ['gemini-3.5-flash-lite'],
    approxCostUsd: '$0.002–0.005 / image',
    note: 'Zero-ToS-risk import path for login-walled posts.',
  },
  {
    task: 'extraction_text',
    // 2.x is retired for new API keys (404), which failed every import.
    model: 'gemini-3.5-flash',
    fallbacks: ['gemini-3.5-flash-lite'],
    approxCostUsd: '<$0.005 / note',
    note: 'Caption/transcript structuring, same schema as the other extractors.',
  },
  {
    task: 'stt_indic',
    model: 'sarvam:saarika:v1',
    fallbacks: ['deepgram:nova-3'],
    approxCostUsd: '₹30/hr (~$0.35/hr)',
    note: '11 Indian languages, code-mixed strength. Deepgram is the async EN path.',
  },
  {
    task: 'tts_indic',
    model: 'sarvam:bulbul:v3',
    fallbacks: ['gemini-tts'],
    approxCostUsd: '₹30 / 10K chars',
    note: 'Subtitle readback + offline packs. The Live loop needs no TTS (native audio).',
  },
  {
    task: 'tts_premium',
    model: 'elevenlabs:multilingual_v3',
    fallbacks: ['cartesia:sonic-3.5'],
    approxCostUsd: '$0.10 / 1K chars',
    note: 'Entitlement-gated behind the ₹79/mo priority voice pack.',
  },
  {
    task: 'discovery_chat',
    model: 'gemini-3.5-flash',
    fallbacks: ['gemini-3.5-flash-lite'],
    approxCostUsd: '$0.001–0.003 / msg',
    // gemini-2.5-flash was retired for new API keys ("no longer available to
    // new users", HTTP 404), which failed every Discovery chat turn. This is
    // exactly the deprecation edit the table exists for (docs/09 §1).
    note: 'Food-only scoped; citations mandatory (docs/09 §6.1).',
  },
  {
    task: 'discovery_free_tier',
    model: 'gemini-3.5-flash-lite',
    fallbacks: ['gemini-3.5-flash'],
    approxCostUsd: '<$0.001 / msg',
    note: 'Free tier routes to the cheap model to protect COGS (docs/09 §9.3).',
  },
  {
    task: 'agent_cheap',
    // Probed 2026-12-11 with the deployment key: 2.5-flash is retired for new
    // keys (404) and 3.5-flash answered 429, while 3.5-flash-lite returned 200.
    // The lite model leads so an agent run actually executes; the stronger
    // models stay as fallbacks for keys that can use them.
    model: 'gemini-3.5-flash-lite',
    fallbacks: ['gemini-3.5-flash', 'gemini-2.5-flash'],
    approxCostUsd: '$0.005–0.02 / run',
    note: 'Tool-heavy, schema-constrained: shopping, budget, nutrition, kitchen.',
  },
  {
    task: 'agent_complex',
    model: 'gemini-3.5-flash-lite',
    fallbacks: ['gemini-3.5-flash'],
    approxCostUsd: '$0.05–0.25 / run',
    note: 'Frontier reasoning only for Event Planning + Recipe Improvement (docs/03 §6).',
  },
  {
    task: 'embeddings',
    model: 'gemini-embedding-001',
    fallbacks: ['text-embedding-3-large'],
    approxCostUsd: '$0.15 / 1M tok',
    note: '3072-dim, matches the pgvector column width.',
  },
  {
    task: 'summarize',
    model: 'gemini-2.5-flash-lite',
    fallbacks: ['gemini-2.5-flash'],
    approxCostUsd: '<$0.001 / summary',
    note: 'Session supervisor compression + memory write path.',
  },
  {
    task: 'moderation',
    model: 'gemini-2.5-flash-lite',
    fallbacks: ['gemini-2.5-flash'],
    approxCostUsd: '<$0.001 / post',
    note: 'Community NSFW/spam auto-screen.',
  },
] as const;

const BY_TASK = new Map<ModelTask, ModelRoute>(MODEL_ROUTES.map((r) => [r.task, r]));

/**
 * Resolve the primary model for a task.
 *
 * Env override: `CHOPLY_MODEL_<TASK>` wins, so an operator can repoint any
 * single task (e.g. during a deprecation window) without touching code.
 * Throws on an unknown task so a typo fails loudly instead of silently
 * falling back to some default model.
 */
export function routeModel(task: ModelTask): string {
  const route = BY_TASK.get(task);
  if (!route) throw new Error(`no model route for task '${task}'`);
  const override = process.env[`CHOPLY_MODEL_${task.toUpperCase()}`];
  return override && override.trim() ? override.trim() : route.model;
}

/** Ordered candidate list: primary then fallbacks, env override first. */
export function routeModelChain(task: ModelTask): string[] {
  const route = BY_TASK.get(task);
  if (!route) throw new Error(`no model route for task '${task}'`);
  const override = process.env[`CHOPLY_MODEL_${task.toUpperCase()}`];
  const head = override && override.trim() ? [override.trim()] : [];
  return [...head, route.model, ...route.fallbacks].filter((m, i, a) => a.indexOf(m) === i);
}

/** Full route record (for cost telemetry / diagnostics). */
export function getRoute(task: ModelTask): ModelRoute {
  const route = BY_TASK.get(task);
  if (!route) throw new Error(`no model route for task '${task}'`);
  return route;
}

/** Every task id, for the drift guard test. */
export function allModelTasks(): ModelTask[] {
  return MODEL_ROUTES.map((r) => r.task);
}