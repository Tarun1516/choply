// Pure helper for the next-step confidence threshold. Extracted so the
// safety net is testable without spinning up a Hono app or a fake Gemini.
// Plain-requirement #3: "the intelligence part must guess the next ingredients"
// — we always surface the guess, but require confirmation when confidence
// is low (the threshold the model is also prompted to respect).

export interface NextStepGuess {
  guess: string;
  confidence: number;
  reasoning: string;
  askFirst: boolean;
}

export const NEXT_STEP_CONFIRM_THRESHOLD = 0.6;

/** Apply the server-side safety net to a model-emitted next-step guess.
 *  The model is prompted to set askFirst=true below ~0.6; this function
 *  enforces that floor regardless of what the model returned, so a
 *  misbehaving model can't silently auto-guide at low confidence. */
export function applyNextStepSafety(guess: NextStepGuess): NextStepGuess {
  return {
    ...guess,
    askFirst: guess.askFirst || guess.confidence < NEXT_STEP_CONFIRM_THRESHOLD,
  };
}
