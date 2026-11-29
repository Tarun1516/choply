// Gemini text-embedding helper for the API worker — the same
// gemini-embedding-001@3072 contract as apps/workers memoryEmbed.job so query
// and document vectors share one space. Kept separate from lib/gemini.ts to
// keep that file focused on chat/proposals.
import type { DbClient } from '@choply/db';
import { sql } from 'drizzle-orm';
import { RECALL_WEIGHTS } from '@choply/ai';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const MODEL = 'gemini-embedding-001';

/** Embed a recall query into the 3072-dim space used by memories.embedding. */
export async function embedQuery(apiKey: string, text: string): Promise<number[]> {
  const res = await fetch(`${BASE}/models/${MODEL}:embedContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content: { parts: [{ text: text.slice(0, 8000) }] },
      outputDimensionality: 3072,
    }),
  });
  if (!res.ok) throw new Error(`gemini embed ${res.status}`);
  const out = (await res.json()) as { embedding?: { values?: number[] } };
  if (!out.embedding?.values) throw new Error('gemini embed returned no values');
  return out.embedding.values;
}

export interface MemoryCandidate {
  memoryId: string;
  recipeId: string | null;
  title: string | null;
  cookedAt: Date;
  snippet: string;
  score: number;
}

/** FR-11.3 light-weight recall used by Partner and Agent tool layers.
 *  Uses the same blending weights as /memories/recall (semantic + recency +
 *  frequency + exact-ingredient) so behaviour stays consistent. */
export async function recallMemories(
  db: DbClient,
  userId: string,
  query: string,
  limit: number,
  apiKey?: string,
): Promise<MemoryCandidate[]> {
  const rows = await db.query.memories.findMany({
    where: (m, { and, eq, gte }) => and(eq(m.ownerId, userId), gte(m.occurredAt, sql`now() - interval '2 years'`)),
    orderBy: (m, { desc }) => [desc(m.occurredAt)],
    limit: 40,
  });
  if (rows.length === 0) return [];

  let queryVec: number[] | null = null;
  if (apiKey && rows.some((m) => m.embedding != null)) {
    try {
      queryVec = await embedQuery(apiKey, query);
    } catch {
      queryVec = null;
    }
  }

  const tokens = new Set(query.toLowerCase().split(/\W+/).filter(Boolean));
  const freqCount = new Map<string, number>();
  for (const r of rows) {
    const title = (r.structured as { title?: string } | null)?.title;
    if (title) freqCount.set(title, (freqCount.get(title) ?? 0) + 1);
  }

  const now = Date.now();
  const scored = rows
    .map((m) => {
      const hay = `${m.content} ${JSON.stringify(m.structured ?? '')}`.toLowerCase();
      const overlap = tokens.size === 0 ? 0 : [...tokens].filter((t) => hay.includes(t)).length / tokens.size;
      const semantic = queryVec && m.embedding ? cosine(queryVec, m.embedding as unknown as number[]) : 0;
      const ageDays = (now - m.occurredAt.getTime()) / 86_400_000;
      const recencyBoost = Math.exp(-ageDays / 365);
      const title = (m.structured as { title?: string } | null)?.title;
      const frequency = title ? Math.min(1, (freqCount.get(title) ?? 0) / 5) : 0;
      return {
        m,
        score: RECALL_WEIGHTS.semantic * semantic + RECALL_WEIGHTS.recency * recencyBoost + RECALL_WEIGHTS.frequency * frequency + RECALL_WEIGHTS.exact * overlap,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return scored.map(({ m, score }) => {
    const struct = m.structured as { recipeId?: string; title?: string } | null;
    return {
      memoryId: m.id,
      recipeId: struct?.recipeId ?? null,
      title: struct?.title ?? null,
      cookedAt: m.occurredAt,
      snippet: m.content.slice(0, 160),
      score: Number(score.toFixed(4)),
    };
  });
}

function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0; let na = 0; let nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; na += a[i]! * a[i]!; nb += b[i]! * b[i]!; }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}
