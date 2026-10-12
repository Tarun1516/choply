// Session → memory summarization (FR-3.11).
// Takes a finished partner session and produces a structured memory entry:
//   • what was cooked (title + recipe id)
//   • duration + serving count
//   • substitutions made
//   • key user feedback (rating, notes)
//
// This is a pure transformer over the session payload — the host calls
// the LLM, gets a JSON back, and the host then writes the row + embeds it.

export interface SessionSummaryInput {
  sessionId: string;
  recipeId: string;
  recipeTitle: string;
  startedAt: string;
  endedAt: string;
  rating?: number | null;
  notes?: string | null;
  substitutions: Array<{ fromIngredient: string; toIngredient: string }>;
}

export interface MemoryWritePayload {
  category: 'cook_history';
  text: string;
  recipeId: string;
  title: string;
  cookedAt: string;
  source: 'session';
}

export function summarizeSessionToMemory(input: SessionSummaryInput): MemoryWritePayload {
  const durationMs = Math.max(0, new Date(input.endedAt).getTime() - new Date(input.startedAt).getTime());
  const minutes = Math.max(1, Math.round(durationMs / 60_000));
  const subPart = input.substitutions.length > 0
    ? ` Substitutions: ${input.substitutions.map((s) => `${s.fromIngredient} → ${s.toIngredient}`).join('; ')}.`
    : '';
  const ratingPart = typeof input.rating === 'number' ? ` Rated ${input.rating}/5.` : '';
  const notesPart = input.notes ? ` Notes: ${input.notes}` : '';
  return {
    category: 'cook_history',
    text: `Cooked ${input.recipeTitle} (${minutes} min).${subPart}${ratingPart}${notesPart}`.trim(),
    recipeId: input.recipeId,
    title: input.recipeTitle,
    cookedAt: input.endedAt,
    source: 'session',
  };
}

/** Extract user preferences from a chat transcript. Pure regex pass — the
 *  host can also call an LLM for higher-quality extraction. Conservative
 *  defaults: only emits "dislikes" and "cuisinePrefs" lines. */
export function extractPreferencesFromChat(transcript: string): { dislikes: string[]; cuisinePrefs: string[] } {
  const out = { dislikes: [] as string[], cuisinePrefs: [] as string[] };
  const dislikeRegex = /\b(?:i (?:don't|do not|hate|dislike|avoid)|no)\s+([a-z][a-z\s]{2,30})/gi;
  const cuisineRegex = /\b(?:i (?:love|like|prefer|enjoy))\s+([a-z][a-z\s]{2,30}(?:\s+cuisine|\s+food|\s+cooking)?)/gi;
  let m: RegExpExecArray | null;
  while ((m = dislikeRegex.exec(transcript))) {
    const phrase = m[1]?.trim().toLowerCase().split(/[.!?]/)[0];
    if (phrase && !out.dislikes.includes(phrase)) out.dislikes.push(phrase);
  }
  while ((m = cuisineRegex.exec(transcript))) {
    const phrase = m[1]?.trim().toLowerCase().split(/[.!?]/)[0];
    if (phrase && !out.cuisinePrefs.includes(phrase)) out.cuisinePrefs.push(phrase);
  }
  return out;
}
