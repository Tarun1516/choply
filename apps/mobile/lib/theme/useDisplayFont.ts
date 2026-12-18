// Loads the app face (Inter) before the first screen paints.
//
// The app is set entirely in Inter, which is the closest open face to SF Pro —
// the iOS system font the product is meant to read like. Inter's tall x-height
// and closed apertures hold up at 13pt in a kitchen, where the system Android
// face (Roboto) does not.
//
// The files are vendored in assets/fonts rather than pulled from a font
// package at runtime, so the app never waits on a network round-trip for its
// own typography. Two weights are bundled: Regular (400) and SemiBold (600).
// Every other weight in the type scale maps onto one of those two, because a
// custom family does not synthesise intermediate weights reliably on both
// platforms — asking for 500 on `Inter_400Regular` renders it as 400 anyway,
// just less predictably.
//
// Failure is silent and non-blocking: if the font manager is unavailable
// (web prerender, a stripped native build), every style falls through to the
// platform face via the fallback chain in type.ts.
import { useEffect, useState } from 'react';
import { useFonts } from 'expo-font';
import { markDisplayReady } from './type';

export const INTER_REGULAR = 'Inter_400Regular';
export const INTER_SEMIBOLD = 'Inter_600SemiBold';
// Tamizh body face. The previous file, named "ELCOT Vellore", shipped NO Tamil
// glyphs at all (its cmap is Latin-only), so every Tamil character rendered as
// a missing-glyph box. Noto Sans Tamil covers the Tamil block and carries the
// GSUB shaping Tamil needs (contextual substitutions, reordering marks).
export const TAMIL_REGULAR = 'NotoSansTamil_400Regular';

export function useDisplayFont(): { ready: boolean } {
  const [loaded, error] = useFonts({
    [INTER_REGULAR]: require('../../assets/fonts/Inter-Regular.otf'),
    [INTER_SEMIBOLD]: require('../../assets/fonts/Inter-SemiBold.otf'),
    [TAMIL_REGULAR]: require('../../assets/fonts/NotoSansTamil-Regular.ttf'),
  });
  const [forced, setForced] = useState(false);

  useEffect(() => {
    if (loaded) {
      markDisplayReady(true);
      return;
    }
    // A missing glyph file must not hold the first paint hostage.
    if (error) {
      markDisplayReady(false);
      setForced(true);
    }
  }, [loaded, error]);

  return { ready: loaded || forced };
}
