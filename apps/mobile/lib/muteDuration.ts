// How long a conversation can be muted: any whole number of minutes, hours,
// days or weeks (one minute at the least), or for ever.
export type MuteUnit = 'minutes' | 'hours' | 'days' | 'weeks';

const MINUTES: Record<MuteUnit, number> = { minutes: 1, hours: 60, days: 1440, weeks: 10_080 };

export const MUTE_UNITS = [
  { unit: 'minutes', label: 'community.unitMinutes' },
  { unit: 'hours', label: 'community.unitHours' },
  { unit: 'days', label: 'community.unitDays' },
  { unit: 'weeks', label: 'community.unitWeeks' },
] as const;

export const MUTE_PRESETS = [
  { count: 1, unit: 'minutes', label: 'community.muteMinutes' },
  { count: 15, unit: 'minutes', label: 'community.muteMinutes' },
  { count: 1, unit: 'hours', label: 'community.muteHours' },
  { count: 8, unit: 'hours', label: 'community.muteHours' },
  { count: 1, unit: 'weeks', label: 'community.muteWeeks' },
] as const;

/** The instant a mute ends, or null when the amount is not a duration. */
export function muteUntil(amount: number, unit: MuteUnit, now: number = Date.now()): string | null {
  if (!Number.isInteger(amount) || amount < 1) return null;
  return new Date(now + amount * MINUTES[unit] * 60_000).toISOString();
}
