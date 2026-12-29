import { fontNames } from '@uneats/config/theme';

export const SYSTEM_FONT: string = fontNames.regular;

export function fontFamilyForWeight(weight?: number | string): string {
  const n = Number(weight ?? 400);
  return n >= 700 ? fontNames.bold : n >= 500 ? fontNames.semibold : fontNames.regular;
}
