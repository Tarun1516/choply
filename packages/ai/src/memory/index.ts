// Memory layer — pgvector recall, summarizers, sliding-window context packer.
// One export per concept; all are pure functions of (input, db) so they can be
// unit-tested without a real DB by injecting a fake.

export {
  recallMemories,
  rankRecallCandidates,
  RECALL_WEIGHTS,
  type RecallCandidate,
  type RecallInput,
  type RecallOptions,
} from './retrieval.js';

export {
  summarizeSessionToMemory,
  extractPreferencesFromChat,
} from './summarizers.js';

export {
  packContextWindow,
  type ContextPack,
  type ContextPackOptions,
} from './contextPacker.js';
