// Phase-based capture routing (`phase_auto`) — changes.md §10, FR-3.14.
//
// The routing decision is a PURE function so the same logic runs in the API
// (the heartbeat tick) and in the agent worker (the frame path) without either
// side reimplementing it. It reads durable session state and decides:
//
//   waiting  timer running ≥60s with no active task → 1 frame / 10s
//   active   a vision-relevant task is in progress  → continuous 1 FPS
//   qa       the cook asked a question, no task change → no frames
//
// Hysteresis: a phase must hold PHASE_HYSTERESIS_MS before it is applied, so a
// flapping task list cannot ping-pong waiting ↔ active. The caller passes the
// timestamp of the last applied change; this function answers "should we switch
// now, and if the condition is new, when would it become eligible".
import {
  PHASE_HYSTERESIS_MS,
  WAITING_PHASE_MIN_TIMER_MS,
  WAITING_FRAME_INTERVAL_MS,
  FRAME_INTERVAL_MS,
} from '../constants/partnerCost';
import type { FrameMode, PartnerPhase } from '../types/enums';

export interface PhaseInput {
  /** The session's capture mode. Only `phase_auto` routes automatically. */
  frameMode: FrameMode;
  /** Tasks in the session, with their status. */
  tasks: Array<{ taskOrder: number; status: string; kind?: string | null }>;
  /** Running timers, with the ms since each was started (or null if unknown). */
  runningTimers: Array<{ firesAt: number | null; startedAt: number | null }>;
  /** True when the cook's last interaction was a question with no task change. */
  askedQuestion?: boolean;
  /** Epoch ms the previous phase was applied, or null when none yet. */
  lastPhaseChangeAt?: number | null;
  /** The phase currently in force, or null when none has been recorded. */
  currentPhase?: PartnerPhase | null;
  /** Epoch ms "now" — injected so tests are deterministic. */
  now: number;
}

export interface PhaseDecision {
  /** The phase that should be in force for this instant. */
  phase: PartnerPhase;
  /** True when `phase` differs from `currentPhase` and hysteresis has elapsed. */
  changed: boolean;
  /** True when the condition differs from `currentPhase` but is still settling. */
  debouncing: boolean;
  /** Milliseconds between frames for this phase; null = no automatic frames. */
  frameIntervalMs: number | null;
  /** `phase_auto` only routes; every other mode keeps its own cadence. */
  routed: boolean;
}

/** Is there an active, vision-relevant task? */
function hasActiveVisionTask(tasks: PhaseInput['tasks']): boolean {
  return tasks.some((t) => t.status === 'active');
}

/** Is there a long-running timer with no active task? */
function hasLongWaitingTimer(timers: PhaseInput['runningTimers'], now: number): boolean {
  return timers.some((tm) => tm.startedAt != null && now - tm.startedAt >= WAITING_PHASE_MIN_TIMER_MS);
}

/**
 * Raw phase for the current state, ignoring hysteresis. Exported for the
 * worker's frame gate and for tests that want the un-smoothed answer.
 */
export function detectPhase(input: Omit<PhaseInput, 'lastPhaseChangeAt' | 'currentPhase'>): PartnerPhase {
  // A question with no task movement takes precedence: the cook is talking to
  // the partner, not asking it to look at the pan.
  if (input.askedQuestion && !hasActiveVisionTask(input.tasks)) return 'qa';
  if (hasActiveVisionTask(input.tasks)) return 'active';
  if (hasLongWaitingTimer(input.runningTimers, input.now)) return 'waiting';
  // Default to active: with no timer and no tasks, the cook is most likely
  // mid-prep and the partner should be able to see what they are doing.
  return 'active';
}

export function planPhase(input: PhaseInput): PhaseDecision {
  if (input.frameMode !== 'phase_auto') {
    // User override wins — never auto-downgrade a cook who chose continuous or
    // ondemand (changes.md §10 "User override wins").
    const interval = FRAME_INTERVAL_MS[input.frameMode];
    return {
      phase: input.currentPhase ?? 'active',
      changed: false,
      debouncing: false,
      frameIntervalMs: interval,
      routed: false,
    };
  }

  const raw = detectPhase(input);
  const intervalFor = (p: PartnerPhase): number | null => {
    switch (p) {
      case 'waiting': return WAITING_FRAME_INTERVAL_MS;
      case 'active': return FRAME_INTERVAL_MS.continuous;
      case 'qa': return null; // no frames while the cook is just talking
    }
  };

  if (input.currentPhase == null) {
    // First decision of the session — apply immediately; there is nothing to
    // debounce against.
    return { phase: raw, changed: true, debouncing: false, frameIntervalMs: intervalFor(raw), routed: true };
  }

  if (raw === input.currentPhase) {
    return { phase: raw, changed: false, debouncing: false, frameIntervalMs: intervalFor(raw), routed: true };
  }

  const since = input.now - (input.lastPhaseChangeAt ?? 0);
  if (since < PHASE_HYSTERESIS_MS) {
    // The condition is new but has not held long enough — stay on the current
    // phase this tick rather than flapping.
    return {
      phase: input.currentPhase,
      changed: false,
      debouncing: true,
      frameIntervalMs: intervalFor(input.currentPhase),
      routed: true,
    };
  }

  return { phase: raw, changed: true, debouncing: false, frameIntervalMs: intervalFor(raw), routed: true };
}
