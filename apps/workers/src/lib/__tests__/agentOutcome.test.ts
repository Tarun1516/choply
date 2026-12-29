import { describe, expect, it } from 'vitest';
import { runOutcome } from '../agentOutcome';

describe('agent run outcome', () => {
  it('counts a run that produced an answer', () => {
    expect(runOutcome({ isApplyPhase: false, answered: true, requiresConfirmation: false })).toEqual({ status: 'completed', meter: true });
    expect(runOutcome({ isApplyPhase: false, answered: true, requiresConfirmation: true })).toEqual({ status: 'awaiting_confirm', meter: true });
  });
  it('fails, and costs nothing, when the model never answered', () => {
    expect(runOutcome({ isApplyPhase: false, answered: false, requiresConfirmation: true })).toEqual({ status: 'failed', meter: false });
  });
  it('does not count the same run again when it is approved', () => {
    expect(runOutcome({ isApplyPhase: true, answered: false, requiresConfirmation: false })).toEqual({ status: 'completed', meter: false });
  });
});
