// Motion tokens — the numbers every animation in the app uses.
//
// Two rules, both learned from shipping motion that stutters:
//
//   1. Everything here runs on the UI thread (Reanimated worklets). A press
//      scale driven by React state re-renders the tree once per frame; a
//      `useAnimatedStyle` re-renders nothing at all.
//   2. These are the only durations and curves in the codebase. A screen that
//      invents its own easing is how an app ends up feeling like five
//      different products stitched together.
//
// The curves are the strong ones (same family the web motion libraries in
// this app's references use): ease-out for anything entering, ease-in-out for
// anything travelling. CSS's defaults are too weak to read as intentional.
import { Easing } from 'react-native-reanimated';

/** Milliseconds. Mobile UI stays under 300ms; the platform owns navigation. */
export const duration = {
  /** Press-in feedback. Waiting for the tap to complete feels dead. */
  press: 120,
  /** Chip, toggle, segmented control, favourite heart — a small state flip. */
  state: 180,
  /** A section or list row arriving. */
  enter: 260,
  /** Number tickers and chart draw-in. Long enough to read, short enough to wait for. */
  count: 900,
  /** Celebration only — first-time and rare moments. */
  celebrate: 600,
} as const;

export const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
export const EASE_IN_OUT = Easing.bezier(0.77, 0, 0.175, 1);
export const EASE_SHEET = Easing.bezier(0.32, 0.72, 0, 1);
/** Constant motion — progress bars, marquees, shimmer. Never decelerating. */
export const EASE_LINEAR = Easing.linear;

/**
 * Springs, in Apple's designer parameters rather than mass/stiffness/damping.
 * A finger is on the element, so these carry velocity through an interruption;
 * timing curves would restart from zero.
 */
export const spring = {
  /** Default settle, no overshoot. */
  settle: { duration: 400, dampingRatio: 1 },
  /** Snap back after a drag or a press release.
   *
   *  400ms was the value this shipped with, and on a finger it reads as
   *  sticky: the element is still relaxing a third of a second after you lifted
   *  off. Apple's own press feedback resolves in ~200ms, so this is 220 with the
   *  same slight overshoot. */
  snap: { duration: 220, dampingRatio: 0.8 },
  /** Sheets and drawers. */
  sheet: { duration: 300, dampingRatio: 0.8 },
} as const;

/** Press feedback scale. 0.97 reads as physical; smaller reads as broken. */
export const PRESS_SCALE = 0.97;

/** Delay between consecutive rows of a list entering, in ms. */
export const STAGGER = 40;

/** A list longer than this enters as one block — past ~8 rows the stagger is a wait. */
export const STAGGER_MAX = 8;
