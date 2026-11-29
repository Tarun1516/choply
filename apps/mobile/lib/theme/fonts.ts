// Font family policy — system face only (The Cook's Ledger, DESIGN.md).
// iOS: San Francisco via `System`. Android: the platform system face.
import { Platform } from 'react-native';

export const SYSTEM_FONT: string | undefined = Platform.OS === 'ios' ? 'System' : undefined;

/** Every weight uses the system face; hierarchy comes from size and color. */
export function fontFamilyForWeight(_weight?: number | string): string | undefined {
  return SYSTEM_FONT;
}
