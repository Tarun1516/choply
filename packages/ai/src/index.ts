// @choply/ai — single source of truth for Choply AI:
//   • prompts/    — system prompts and structured-output schemas
//   • tools/      — MCP tool implementations (the one tool layer)
//   • memory/     — pgvector retrieval + summarizers + context packer
//   • evals/      — extraction, discovery, partner, scaling evaluation suites
//
// ADR-003: this package is the ONE tool layer for Gemini Live function-calling
// and the agent tool loop. Consumers: apps/api, apps/workers.
//
// The `agents/` registry and the eight per-agent prompt files were removed in
// P2-30: they declared a Mastra architecture that the app does not run (Mastra
// had zero importers, and the registry was read only by its own test). The live
// agent runtime is the JSON-decision tool loop in
// apps/workers/trigger/agentRun.job.ts, which carries its prompts inline.
// Mobile (apps/mobile) MUST NOT import this package — ESLint enforced.

export * from './prompts/index.js';
export * from './tools/index.js';
export * from './memory/index.js';
export * from './evals/index.js';
export * from './modelRouting.js';
export * from './costBreakers.js';
