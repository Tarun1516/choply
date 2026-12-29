/**
 * How an agent run ends and whether it uses one of the month's runs.
 * A run the model never answered costs nothing, and approving a draft does not
 * count the run a second time.
 */
export function runOutcome(r: { isApplyPhase: boolean; answered: boolean; requiresConfirmation: boolean }) {
  if (r.isApplyPhase) return { status: 'completed' as const, meter: false };
  if (!r.answered) return { status: 'failed' as const, meter: false };
  return { status: r.requiresConfirmation ? ('awaiting_confirm' as const) : ('completed' as const), meter: true };
}
