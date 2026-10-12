// Own-recipe next-step confidence threshold tests (F3.6, plain-requirement #3).
// The model is told to set askFirst=true below ~0.6. The server enforces that
// floor regardless of what the model returned, so a misbehaving model can't
// silently auto-guide at low confidence.
import { describe, it, expect } from 'vitest';
import { applyNextStepSafety, NEXT_STEP_CONFIRM_THRESHOLD } from '../lib/nextStepSafety';

describe('applyNextStepSafety', () => {
  it('forces askFirst=true when confidence is below the threshold', () => {
    const guess = { guess: 'Add salt', confidence: 0.3, reasoning: '...', askFirst: false };
    const out = applyNextStepSafety(guess);
    expect(out.askFirst).toBe(true);
    expect(out.guess).toBe('Add salt');
    expect(out.confidence).toBe(0.3);
  });

  it('preserves askFirst=true when the model already set it', () => {
    const guess = { guess: 'Stir', confidence: 0.9, reasoning: '...', askFirst: true };
    expect(applyNextStepSafety(guess).askFirst).toBe(true);
  });

  it('does not flip askFirst when confidence is at or above the threshold and the model said false', () => {
    const guess = { guess: 'Plate it', confidence: NEXT_STEP_CONFIRM_THRESHOLD, reasoning: '...', askFirst: false };
    expect(applyNextStepSafety(guess).askFirst).toBe(false);
    const guess2 = { ...guess, confidence: 0.85 };
    expect(applyNextStepSafety(guess2).askFirst).toBe(false);
  });

  it('does not mutate the input object', () => {
    const guess = { guess: 'Stir', confidence: 0.4, reasoning: '...', askFirst: false };
    applyNextStepSafety(guess);
    expect(guess.askFirst).toBe(false);
  });
});
