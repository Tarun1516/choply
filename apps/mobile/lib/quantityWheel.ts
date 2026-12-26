// The quantity dialog's arithmetic: three wheels (hundreds, tens, ones) and a
// typed field that stay in step. The typed text is the value; the wheels only
// ever write whole numbers into it, and follow the whole part of what is typed
// so "2 1/2" or "0.5" is never overwritten by scrolling into place.

export type Digits = [hundreds: number, tens: number, ones: number];

export const MAX_WHEEL_VALUE = 999;

/** Wheel positions for a typed amount: its whole part, capped at 999. */
export function digitsFromText(text: string): Digits {
  const trimmed = text.trim();
  // "1/2" has no whole part; "1 1/2" and "2.5" do.
  const whole = /^\d+\s*\//.test(trimmed) ? 0 : Number(trimmed.match(/^\d+/)?.[0] ?? 0);
  const n = Math.min(MAX_WHEEL_VALUE, whole);
  return [Math.floor(n / 100), Math.floor(n / 10) % 10, n % 10];
}

/** The text for a wheel setting; all zeros means "no amount". */
export function textFromDigits([h, t, o]: Digits): string {
  const n = h * 100 + t * 10 + o;
  return n === 0 ? '' : String(n);
}
