// Which ink a monogram should use on a brand colour.
//
// Kept out of components/ProviderMark.tsx and free of React Native imports so a
// unit test can exercise it directly: importing the component would pull RN
// into vitest, which cannot parse it.
export const BRAND_INK_DARK = '#14100F';
export const BRAND_INK_LIGHT = '#FFFFFF';

/** WCAG relative luminance of a `#rrggbb` string; unknown colours read as dark. */
export function relativeLuminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1]!.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** Contrast ratio between two relative luminances. */
function ratio(a: number, b: number): number {
  const [hi, lo] = a >= b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Whichever ink actually contrasts more with the brand colour.
 *
 * A fixed luminance threshold is the obvious implementation and it is wrong:
 * Swiggy's orange (#FC8019) sits above the crossover, so a threshold hands it
 * white at 2.55:1 — under the 3:1 floor for a meaningful graphic — while the
 * ink it would have rejected measures 7.4:1. Picking the better of the two is
 * one line longer and cannot produce an illegible tile.
 */
export function inkOn(brandColor: string): string {
  const bg = relativeLuminance(brandColor);
  const dark = ratio(relativeLuminance(BRAND_INK_DARK), bg);
  const light = ratio(relativeLuminance(BRAND_INK_LIGHT), bg);
  return dark >= light ? BRAND_INK_DARK : BRAND_INK_LIGHT;
}
