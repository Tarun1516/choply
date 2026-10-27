// Recovery-phrase nag state (changes.md §9.2).
//
// The nag prompts once on each of days 1, 3 and 7 after the vault is enabled,
// asking the user to confirm the phrase is stored somewhere safe. State is
// keyed to the ACCOUNT (like the partner-mode sheet) so a reinstall on the
// same account does not re-harass: a user who confirmed is never asked again,
// and "Remind me later" suppresses the prompt for the rest of that day only.
// After day 7 the day filter alone retires the nag permanently.
// Nothing sensitive is stored here — day numbers and a boolean.
import { storageGet, storageSet } from './storage';

export interface VaultNagState {
  /** Day number (days since enablement) the user last dismissed for the day. */
  lastShownDay: number | null;
  /** User confirmed the phrase is stored safely — never prompt again. */
  confirmed: boolean;
}

const NAG_DAYS = [1, 3, 7];

const key = (userId: string) => `choply.vaultNag.${userId}`;

export async function getVaultNagState(userId: string): Promise<VaultNagState> {
  try {
    const raw = await storageGet(key(userId));
    if (!raw) return { lastShownDay: null, confirmed: false };
    const parsed = JSON.parse(raw) as Partial<VaultNagState>;
    return {
      lastShownDay: typeof parsed.lastShownDay === 'number' ? parsed.lastShownDay : null,
      confirmed: parsed.confirmed === true,
    };
  } catch {
    return { lastShownDay: null, confirmed: false };
  }
}

export async function setVaultNagState(userId: string, state: VaultNagState): Promise<void> {
  await storageSet(key(userId), JSON.stringify(state)).catch(() => undefined);
}

/** Whether the nag should be visible on this day: days 1/3/7, once per day. */
export function shouldShowVaultNag(state: VaultNagState, daysSinceEnabled: number): boolean {
  if (state.confirmed) return false;
  if (!NAG_DAYS.includes(daysSinceEnabled)) return false;
  return state.lastShownDay !== daysSinceEnabled;
}
