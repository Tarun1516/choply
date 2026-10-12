# ADR-003 — Agent runtime: custom bounded tool loop vs. Mastra workflows

**Status:** Accepted
**Date:** 2026-09-01
**Deciders:** Engineering
**Relates to:** docs/04-Architecture §5, docs/09-AI-System-Design §3 (Agent Hub)

---

## Context

`packages/ai/package.json` declares `@mastra/core ^0.10.0` as a dependency. The
agent runtime in `apps/workers/trigger/agentRun.job.ts` is **not** a Mastra
workflow — it is a hand-rolled bounded tool loop:

- Per-agent scoped toolset (`agentRun.job.ts:113-160`)
- Wall-clock, tool-call, and cost caps (`agentRun.job.ts:60-92`)
- Every call logged to `agentRuns.toolCalls[]` for the Run History view
- Confirm-before-act: `awaiting_confirm` → `/agents/runs/:id/confirm` →
  `applying` phase, surfaced as a banner in the mobile UI

The Mastra dependency was originally declared in the planning phase because
the team expected a "visual workflow editor" and orchestration primitives for
multi-agent fan-out (Supervisor pattern). The current shipping product
implements only the **single-agent, sequential, tool-loop** path, so Mastra
is unused at runtime.

## Decision

**Continue with the custom bounded tool loop** as the agent runtime. Keep
`@mastra/core` as a declared dependency for now, but stop relying on it
until a concrete need emerges.

## Consequences

**Positive**

- Simpler debuggability — every tool call is logged, the run record in
  `agentRuns` is the single source of truth for what the agent did.
- No extra runtime hop — Mastra's workflow engine would add latency on
  every tool dispatch.
- Smaller surface area — fewer deps to patch and audit for security.
- The current 7-agent catalog (shopping, nutrition, budget, learning,
  recipe_improvement, event_planning, kitchen_management) all use the
  same loop with different scoped toolsets. This is the right abstraction
  for the v1 scope.

**Negative / trade-offs**

- No visual workflow editor (Mastra's selling point).
- If we add multi-agent orchestration — a Supervisor that branches to
  sub-agents in parallel — we will re-implement primitives that Mastra
  already provides.
- The current loop has no built-in retry / backoff for partial failures;
  any retry logic must be hand-written in the worker.

**Mitigation**

- The custom loop is **well under 500 LOC** (`agentRun.job.ts` +
  `packages/ai/src/registry.ts`). Replacing it with a Mastra workflow is
  a one-week refactor, not a rewrite.

## When to revisit

Adopt Mastra (or build a Supervisor) when **any** of the following becomes
a real requirement:

1. **Multi-agent orchestration**: a coordinator agent that fans out to
   sub-agents in parallel (e.g. "plan a Diwali dinner" → event_planning
   + shopping + budget + kitchen_management in parallel, then merge).
2. **Persistent workflow state across runs**: a long-running workflow
   that survives worker restarts with checkpointed state.
3. **Visual debugging for non-engineers**: a UI that lets a product
   manager inspect or edit an agent's flow.

If a future milestone (M4+ widening) hits one of these, revisit this ADR
and re-evaluate Mastra. Otherwise the cost/benefit favors the custom
loop.

## Alternatives considered

- **Mastra workflows now**: rejected for v1. Adds runtime complexity for
  capabilities not yet needed. We can adopt later if requirements change.
- **LangGraph**: similar trade-off; no clear win over Mastra for our
  needs.
- **Hand-rolled multi-agent without Mastra**: feasible, but the
  primitives (state, retry, parallel branch) we'd need are not
  significantly easier to build than adopting Mastra when the time
  comes. Keep as the fallback if Mastra is abandoned upstream.

---

*This ADR is referenced by `COMPLETION_REPORT_2026-09-01.md` F4.1 row
("Mastra workflow runtime (or document ADR)"). Once the agent runtime
gains multi-agent orchestration, supersede with ADR-004.*
