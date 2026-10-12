// useResumeSnapshot — FR-3.10 task-position restore ("Resume from step N?").
//
// The session screen (app/partner/session/[id].tsx) was deliberately NOT
// restructured for this: its load/poll/livekit effects are load-bearing.
// Instead this hook owns the whole affordance — snapshot read, step math,
// persist helper — and the screen adopts it in 3 lines:
//
//   1. import { useResumeSnapshot } from '@/lib/useResumeSnapshot';
//   2. const resume = useResumeSnapshot(id, tasks.map((x) => ({ taskOrder: x.taskOrder, status: x.status })));
//   3. {resume.showBanner ? (
//        <Pressable onPress={resume.dismiss} accessibilityRole="button"
//          accessibilityLabel={t('partner.resumeSession')}>
//          <Text>{t('partner.resumeSession')}</Text>
//          <Text>{t('partner.stepSubtitle', { n: resume.stepN, label: '' })}</Text>
//        </Pressable>
//      ) : null}
//
// Persist progress wherever the screen ticks a task (e.g. inside toggleTask
// after the optimistic setTasks):
//
//   void resume.persist(nextOrder);
//
// Copy uses existing keys only: partner.resumeSession ("Resume session?")
// for the banner title and partner.stepSubtitle ("Step {{n}}: {{label}}")
// for the position line. No new strings, no screen restructuring.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getActiveSessionSnapshot, saveActiveSession, type ActiveSessionSnapshot } from './powersync';

export interface ResumeTaskView {
  taskOrder: number;
  status: string;
}

export interface ResumeState {
  /** True when a saved position exists for this session and is still pending. */
  showBanner: boolean;
  /** 1-based step number to surface ("Resume from step N?"). */
  stepN: number;
  /** Hide the banner for this mount (snapshot is kept for next launch). */
  dismiss: () => void;
  /** Persist the new active position (call on every task tick). */
  persist: (taskOrder: number | null) => void;
}

/** Pure step math (unit-tested): resume at the saved order when that task is
 *  still pending/active; otherwise fall back to the first incomplete task. */
export function resolveResumeStep(
  snapshot: ActiveSessionSnapshot | null,
  sessionId: string | undefined,
  tasks: ResumeTaskView[],
): { showBanner: boolean; stepN: number } {
  if (!sessionId || !snapshot || snapshot.sessionId !== sessionId || tasks.length === 0) {
    return { showBanner: false, stepN: 0 };
  }
  const incomplete = [...tasks].sort((a, b) => a.taskOrder - b.taskOrder);
  const firstOpen = incomplete.find((x) => x.status === 'pending' || x.status === 'active');
  if (!firstOpen) return { showBanner: false, stepN: 0 };
  if (snapshot.taskOrder === null || snapshot.taskOrder === undefined) {
    // Legacy id-only snapshot: offer resume at the first open step.
    return { showBanner: true, stepN: firstOpen.taskOrder };
  }
  const saved = incomplete.find((x) => x.taskOrder === snapshot.taskOrder);
  if (saved && (saved.status === 'pending' || saved.status === 'active')) {
    return { showBanner: true, stepN: saved.taskOrder };
  }
  // Saved step already done/skipped (finished on another device) — point at
  // what's actually open now instead of a stale position.
  return { showBanner: true, stepN: firstOpen.taskOrder };
}

export function useResumeSnapshot(
  sessionId: string | undefined,
  tasks: ResumeTaskView[],
): ResumeState {
  const [snapshot, setSnapshot] = useState<ActiveSessionSnapshot | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    void getActiveSessionSnapshot().then((s) => {
      if (!cancelled) setSnapshot(s);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const dismiss = useCallback(() => setDismissed(true), []);

  const persist = useCallback(
    (taskOrder: number | null) => {
      if (!sessionId) return;
      void saveActiveSession(sessionId, { taskOrder });
    },
    [sessionId],
  );

  const resolved = useMemo(
    () => resolveResumeStep(snapshot, sessionId, tasks),
    [snapshot, sessionId, tasks],
  );

  return {
    showBanner: resolved.showBanner && !dismissed,
    stepN: resolved.stepN,
    dismiss,
    persist,
  };
}
