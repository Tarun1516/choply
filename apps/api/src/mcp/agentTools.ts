// MCP agent hub tools — proxy + descriptions for the agent runner.
// These let the Live session and Mastra invoke background agent runs
// (F4 — Agent Hub) and inspect their history, instead of having to
// know the underlying REST routes.
import { z } from 'zod';

// agent.run — queue a new agent run. The host persists the run row and
// the Trigger.dev job (agentRun.job.ts) picks it up on the next tick.
export const agentRunSchema = z.object({
  type: z.enum([
    'shopping',
    'nutrition',
    'budget',
    'learning',
    'recipe_improvement',
    'event_planning',
    'kitchen_management',
    'cooking_partner',
    'recipe_extraction',
    'memory',
    'replan',
  ]),
  input: z.record(z.string(), z.unknown()).default({}),
});
export type AgentRunInput = z.infer<typeof agentRunSchema>;

// agent.confirm — user explicitly approved a confirm-gated draft (cart,
// recipe diff). The host flips the run back to queued with confirmedAt
// set, which re-enters the apply phase.
export const agentConfirmSchema = z.object({ runId: z.string().uuid() });
export type AgentConfirmInput = z.infer<typeof agentConfirmSchema>;

// agent.apply — alias for confirm-then-run; the host may require an extra
// apply step for destructive paths (e.g. pantry bulk update).
export const agentApplySchema = z.object({ runId: z.string().uuid() });
export type AgentApplyInput = z.infer<typeof agentApplySchema>;

// agent.history — recent runs of a given type for the caller.
export const agentHistorySchema = z.object({
  type: z
    .enum([
      'shopping',
      'nutrition',
      'budget',
      'learning',
      'recipe_improvement',
      'event_planning',
      'kitchen_management',
      'cooking_partner',
      'recipe_extraction',
      'memory',
      'replan',
    ])
    .optional(),
  limit: z.number().int().min(1).max(50).default(20),
});
export type AgentHistoryInput = z.infer<typeof agentHistorySchema>;

export const AGENT_TOOL_DEFS = [
  {
    name: 'agent.run',
    description:
      'Queue a new background agent run (shopping, nutrition, budget, etc.). Returns { runId, status } so the caller can poll for completion.',
    parameters: agentRunSchema,
  },
  {
    name: 'agent.confirm',
    description:
      'Approve a confirm-gated draft (cart, recipe diff). Re-queues the run in apply phase; the host persists confirmationAt.',
    parameters: agentConfirmSchema,
  },
  {
    name: 'agent.apply',
    description:
      'Run the apply phase of a previously confirmed agent run. The host executes the materialisation step (cart creation, recipe mutation).',
    parameters: agentApplySchema,
  },
  {
    name: 'agent.history',
    description:
      'List recent agent runs (optionally filtered by type) for the caller. Returns up to N runs with status, output preview, and confirmation flag.',
    parameters: agentHistorySchema,
  },
] as const;

export const AGENT_TOOL_DOCS = {
  'agent.run': 'Queue a new background agent run. Returns { runId, status } so callers can poll.',
  'agent.confirm': 'Approve a confirm-gated draft (cart, recipe diff). Re-queues the run in apply phase.',
  'agent.apply': 'Run the apply phase of a previously confirmed run — materialises the draft.',
  'agent.history': 'List recent runs (optionally filtered by type) for the caller.',
} as const;
