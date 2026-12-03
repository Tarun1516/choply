// Responsive layout facts, derived from the viewport at render time.
//
// The app was designed against one screen (390×844) and shipped with its
// numbers baked into every screen, which is why it looked "off" everywhere
// else: a 320pt iPhone SE got the same 16pt gutters and the same 340pt dock as
// a 430pt Pro Max, and an iPad got 1,000pt-wide rows of text.
//
// Three rules replace the fixed numbers, and nothing else in the app should
// read `Dimensions` directly:
//
//   1. **Gutters breathe.** 16 on a phone, 20 from 400pt, 24 on a tablet.
//   2. **Content has a ceiling.** Panels stop growing at `contentMax` and
//      centre, so a tablet reads as a document rather than a stretched phone.
//   3. **Type never shrinks.** Readability beats fit; long words wrap instead.
//
// Everything here is in dp and pure — `useLayout()` is the only hook.
import { useWindowDimensions } from 'react-native';
import { spacing } from './tokens';

export type Layout = {
  width: number;
  height: number;
  /** Narrowest phones still in the field (iPhone SE 1st gen, 320pt). */
  isCompact: boolean;
  /** Large phones: Pro Max, XL Androids, foldables unfolded (≥414pt). */
  isWide: boolean;
  /** Tablet-sized viewports (≥600pt) where a phone layout reads as stretched. */
  isTablet: boolean;
  /** Horizontal page gutter. */
  gutter: number;
  /** Ceiling for page content, so tablets do not stretch to 1,000pt. */
  contentMax: number;
  /** The dock pill: the artwork's 340pt, never wider than the viewport allows. */
  dockWidth: number;
};

export function layoutFor(width: number, height: number): Layout {
  const isCompact = width < 360;
  const isWide = width >= 414;
  const isTablet = width >= 600;
  const gutter = isTablet ? spacing[6] : isWide ? spacing[5] : spacing[4];
  // 560 keeps two-column content readable; the dock keeps its own ceiling so
  // the artwork's proportions survive on a tablet.
  const contentMax = isTablet ? 600 : 9999;
  return {
    width,
    height,
    isCompact,
    isWide,
    isTablet,
    gutter,
    contentMax,
    dockWidth: Math.min(340, width - spacing[4] * 2),
  };
}

export function useLayout(): Layout {
  const { width, height } = useWindowDimensions();
  return layoutFor(width, height);
}
