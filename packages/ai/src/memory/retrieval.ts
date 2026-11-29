// FR-11.2 — semantic + lexical + recency + frequency recall.
//
// Ranking: 0.55 semantic + 0.25 recency + 0.15 frequency + 0.05 exact (PRD
// §9 / docs/09 §11). The query "that paneer thing from two years ago" should
// surface the matching cook with its name and timestamp in top-3.
//
// pgvector HNSW over the embedding column; falls back to JS cosine when no
// Gemini API key is configured. The host wires the real DB; this file is
// pure logic over the candidates it receives.

import type { MemoryEntry } from './types.js';

export interface RecallCandidate {
  memoryId: string;
  recipeId: string | null;
  title: string | null;
  cookedAt: string;
  snippet: string;
  score: number;
}

/** Host supplies a flattened shape: MemoryEntry + the host's semantic
 *  pre-score (from pgvector HNSW) + a cook-frequency count. */
export type RecallInput = MemoryEntry & { semanticScore: number; cookCount: number };

export interface RecallOptions {
  limit?: number;
  /** Reference date for recency decay (defaults to now). Tests can inject. */
  now?: Date;
  /** Weights; defaults to PRD §9. */
  weights?: { semantic: number; recency: number; frequency: number; exact: number };
}

/** docs/09 §8.2 recall blend — single source of truth (API recall routes
 *  import this instead of re-declaring the constants). */
export const RECALL_WEIGHTS = { semantic: 0.55, recency: 0.25, frequency: 0.15, exact: 0.05 } as const;
const DEFAULT_WEIGHTS = RECALL_WEIGHTS;

/** Pure scoring — no I/O. Apply on the result of pgvector HNSW or a JS cosine
 *  loop. Returns the top N candidates with their combined score. */
export function rankRecallCandidates(
  query: string,
  entries: RecallInput[],
  opts: RecallOptions = {},
): RecallCandidate[] {
  const w = { ...DEFAULT_WEIGHTS, ...(opts.weights ?? {}) };
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 5;
  const qLower = query.toLowerCase().trim();
  const queryTokens = qLower.split(/\s+/).filter(Boolean);

  const scored = entries.map((e) => {
    const textLower = (e.text ?? '').toLowerCase();
    const exact = queryTokens.length === 0 ? 0 : queryTokens.filter((t) => textLower.includes(t)).length / queryTokens.length;
    // Recency decay: 1.0 today, ~0.5 at 1 year, ~0.0 at 3+ years
    const ageMs = Math.max(0, now.getTime() - new Date(e.cookedAt).getTime());
    const ageYears = ageMs / (365.25 * 24 * 3600 * 1000);
    const recency = 1 / (1 + ageYears);
    // Frequency saturates — high cookCount still gets a boost but not unbounded
    const frequency = 1 - 1 / (1 + Math.log1p(Math.max(0, e.cookCount)));
    const score = w.semantic * e.semanticScore + w.recency * recency + w.frequency * frequency + w.exact * exact;
    return {
      memoryId: e.id,
      recipeId: e.recipeId ?? null,
      title: e.title ?? null,
      cookedAt: e.cookedAt,
      snippet: (e.text ?? '').slice(0, 280),
      score: Math.max(0, Math.min(1, score)),
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

/** Convenience wrapper for the API handler — accepts a list of memory
 *  entries (no DB dependency) and the user's query. Real callers will run
 *  pgvector HNSW first, then pass the topK semantic matches to this scorer
 *  for the blended ranking. */
export function recallMemories(
  query: string,
  entries: RecallInput[],
  opts: RecallOptions = {},
): RecallCandidate[] {
  return rankRecallCandidates(query, entries, opts);
}
