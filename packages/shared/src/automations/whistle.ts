// Pressure cooker whistle counter over 16 kHz mono PCM16.
//
// A whistle is loud, high-pitched and lasts a second or more; speech sits much
// lower and clinks are brief. Tested on synthetic tones only. It has not been
// checked against recordings of real cookers, and phone noise suppression may
// weaken the signal before it gets here.

const RATE = 16_000;
const WINDOW = RATE / 20; // 50 ms
const MIN_RMS = 1500;
const MIN_HZ = 1500;
const MIN_WINDOWS = 16; // 0.8 s of whistle
const GAP_WINDOWS = 3; // tolerated dropout inside one whistle
const REARM_WINDOWS = 30; // 1.5 s of silence before the next one

export function createWhistleDetector() {
  let buffer: number[] = [];
  let active = 0;
  let silent = REARM_WINDOWS;
  let counted = false;

  function judge(window: number[]): number {
    let energy = 0;
    let crossings = 0;
    for (let i = 0; i < window.length; i++) {
      const v = window[i]!;
      energy += v * v;
      if (i > 0 && (v >= 0) !== (window[i - 1]! >= 0)) crossings++;
    }
    const loud = Math.sqrt(energy / window.length) > MIN_RMS;
    const hz = (crossings * RATE) / (2 * window.length);
    if (loud && hz > MIN_HZ) {
      silent = 0;
      active++;
      if (!counted && active >= MIN_WINDOWS) {
        counted = true;
        return 1;
      }
      return 0;
    }
    silent++;
    if (silent > GAP_WINDOWS && !counted) active = 0;
    if (silent >= REARM_WINDOWS) {
      counted = false;
      active = 0;
    }
    return 0;
  }

  return {
    /** Feed any number of samples; returns how many new whistles completed. */
    push(samples: Int16Array): number {
      for (let i = 0; i < samples.length; i++) buffer.push(samples[i]!);
      let found = 0;
      while (buffer.length >= WINDOW) {
        found += judge(buffer.slice(0, WINDOW));
        buffer = buffer.slice(WINDOW);
      }
      return found;
    },
  };
}

/** What to tell the cook, using the whistle count the current step asks for. */
export function whistleMessage(count: number, stepText: string | null): string {
  const wanted = Number(stepText?.match(/(\d+)\s*whistle/i)?.[1] ?? 0);
  if (!wanted) return `Whistle ${count}.`;
  return count >= wanted ? `That is ${count} whistles. Turn the heat off.` : `Whistle ${count} of ${wanted}.`;
}
