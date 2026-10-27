// Phase-based capture routing (changes.md §10) — pure-function cover for the
// same logic the API tick and the worker frame path both run.
import { describe, it, expect } from 'vitest';
import { detectPhase, planPhase } from '../partnerPhase';

const NOW = 1_800_000_000_000;

function input(over: Partial<Parameters<typeof planPhase>[0]> = {}): Parameters<typeof planPhase>[0] {
  return {
    frameMode: 'phase_auto',
    tasks: [],
    runningTimers: [],
    askedQuestion: false,
    currentPhase: null,
    lastPhaseChangeAt: null,
    now: NOW,
    ...over,
  };
}

describe('detectPhase — raw phase conditions (changes.md §10 table)', () => {
  it('qa: a question with no task movement wins', () => {
    const phase = detectPhase(input({ askedQuestion: true, tasks: [{ taskOrder: 1, status: 'pending' }] }));
    expect(phase).toBe('qa');
  });

  it('active: a task in progress is vision-relevant', () => {
    const phase = detectPhase(input({ tasks: [{ taskOrder: 2, status: 'active' }] }));
    expect(phase).toBe('active');
  });

  it('waiting: a timer running ≥60s with no active task', () => {
    const phase = detectPhase(input({
      runningTimers: [{ firesAt: NOW + 600_000, startedAt: NOW - 61_000 }],
    }));
    expect(phase).toBe('waiting');
  });

  it('a short timer (<60s) is NOT waiting — the cook is still mid-prep', () => {
    const phase = detectPhase(input({
      runningTimers: [{ firesAt: NOW + 30_000, startedAt: NOW - 10_000 }],
    }));
    expect(phase).toBe('active');
  });

  it('a question does NOT beat an active task (the pan still needs watching)', () => {
    const phase = detectPhase(input({
      askedQuestion: true,
      tasks: [{ taskOrder: 1, status: 'active' }],
    }));
    expect(phase).toBe('active');
  });
});

describe('planPhase — hysteresis and override (changes.md §10)', () => {
  it('first decision of a session applies immediately', () => {
    const d = planPhase(input({ runningTimers: [{ firesAt: NOW + 600_000, startedAt: NOW - 120_000 }] }));
    expect(d).toMatchObject({ phase: 'waiting', changed: true, debouncing: false, routed: true, frameIntervalMs: 10_000 });
  });

  it('a phase must hold 5s before switching (no flapping waiting↔active)', () => {
    // The waiting condition is present the whole time; only the hysteresis
    // clock decides whether this tick switches.
    const base = input({
      currentPhase: 'active',
      lastPhaseChangeAt: NOW - 2_000,
      runningTimers: [{ firesAt: NOW + 600_000, startedAt: NOW - 120_000 }],
    });
    const d = planPhase(base);
    expect(d).toMatchObject({ phase: 'active', changed: false, debouncing: true });
    // Once the condition has held 5s the switch lands.
    const settled = planPhase({ ...base, lastPhaseChangeAt: NOW - 5_000 });
    expect(settled).toMatchObject({ phase: 'waiting', changed: true, debouncing: false, frameIntervalMs: 10_000 });
  });

  it('no change when the raw phase matches the current one', () => {
    const d = planPhase(input({ currentPhase: 'active', lastPhaseChangeAt: NOW - 30_000 }));
    expect(d).toMatchObject({ phase: 'active', changed: false, debouncing: false });
  });

  it('user override wins: continuous is never auto-downgraded (routed: false)', () => {
    const d = planPhase(input({
      frameMode: 'continuous',
      currentPhase: 'active',
      runningTimers: [{ firesAt: NOW + 600_000, startedAt: NOW - 300_000 }],
      lastPhaseChangeAt: NOW - 30_000,
    }));
    expect(d).toMatchObject({ phase: 'active', changed: false, routed: false, frameIntervalMs: 1_000 });
  });

  it('user override wins: ondemand keeps null frame cadence', () => {
    const d = planPhase(input({ frameMode: 'ondemand', currentPhase: 'active' }));
    expect(d).toMatchObject({ routed: false, frameIntervalMs: null });
  });

  it('phase cadence: active = 1 FPS, waiting = 1 frame/10s, qa = no frames', () => {
    expect(planPhase(input({ tasks: [{ taskOrder: 1, status: 'active' }] })).frameIntervalMs).toBe(1_000);
    expect(planPhase(input({ runningTimers: [{ firesAt: NOW + 600_000, startedAt: NOW - 120_000 }] })).frameIntervalMs).toBe(10_000);
    expect(planPhase(input({ askedQuestion: true })).frameIntervalMs).toBeNull();
  });
});
