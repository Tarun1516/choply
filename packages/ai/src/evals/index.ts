// Eval suites — golden sets the CI runs against prompt / agent / tool changes.
// Each suite exposes a runEval() that returns a typed report. Nightly Trigger
// jobs in apps/workers call these; the host stores results in the eval_history
// table (out of scope here — this file is the contract).

export { runExtractionEval, EXTRACTION_GOLDEN } from './extraction.eval';
export type { ExtractionEvalReport } from './extraction.eval';
export { runDiscoveryEval, DISCOVERY_GOLDEN } from './discovery.eval';
export type { DiscoveryEvalReport } from './discovery.eval';
export { runScalingEval, SCALING_GOLDEN } from './scaling.eval';
export type { ScalingEvalReport } from './scaling.eval';
export { runPartnerEval, PARTNER_GOLDEN } from './partner.eval';
export type { PartnerEvalReport } from './partner.eval';
export { runMemoryEval, MEMORY_GOLDEN } from './memory.eval';
export type { MemoryEvalReport } from './memory.eval';
export {
  EVAL_MODEL,
  isLiveEvalEnabled,
  requireEvalApiKey,
  classifyDiscoveryText,
  answerDiscovery,
  answerPartner,
  answerExtraction,
  answerScaling,
  scriptedUserText,
} from './liveHost';
export type { DiscoveryAnswer, PartnerAnswer } from './liveHost';
export { answerSafety } from './liveHost';
export {
  SAFETY_GOLDEN,
  classifySafety,
  runSafetyEval,
  safetySystemInstruction,
} from './safety.eval';
export type { SafetyAnswer, SafetyCategory, SafetyGolden, SafetyEvalReport } from './safety.eval';
