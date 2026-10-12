// Re-export the system prompts and structured-output schemas that a runtime or
// an eval actually consumes.
//
// REMOVED (P2-30): the eight per-agent prompt files and `src/agents/index.ts`.
// They described a tool-calling Mastra agent architecture that the app does not
// run — `@mastra/core` had zero importers and `AGENTS` was imported only by its
// own test. The live agent runtime is the JSON-decision tool loop in
// `apps/workers/trigger/agentRun.job.ts`, which carries its own system prompts
// inline. Keeping two prompt sets for one runtime meant they would drift; the
// dead set is gone rather than left claiming to be wired.
//
// What remains is genuinely consumed:
//   DISCOVERY_SYSTEM_PROMPT  evals/discovery.eval.ts, evals/liveHost.ts,
//                            safety.suite.test.ts
//   PARTNER_SYSTEM_PROMPT    evals/liveHost.ts, safety.suite.test.ts,
//                            prompts/partnerPersonaLocales.ts
//   EXTRACTION_SCHEMA/PROMPT workers/trigger/extractRecipe.job.ts, evals
//   PERSONA / getPersona     apps/workers/agents/sessionSupervisor.ts (the
//                            only prompt a production runtime reads)

export { DISCOVERY_SYSTEM_PROMPT } from './discoverySystem.js';
export { PARTNER_SYSTEM_PROMPT } from './partnerSystem.js';
export { EXTRACTION_SCHEMA, EXTRACTION_PROMPT } from './extractionSchema.js';
export { PERSONA, SUPPORTED_LOCALES, getPersona, renderPersonaFragment, type LocaleCode, type PersonaBundle } from './partnerPersonaLocales.js';
