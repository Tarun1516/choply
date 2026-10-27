// Recovery-phrase setup helpers (changes.md §9.1).
//
// Kept out of the screen module so the §11 test matrix can exercise the
// selection logic without pulling react-native into a node test run.
//
// The user re-enters 3 RANDOMLY chosen groups of the phrase. Fixed indices
// would let muscle memory pass the gate without the phrase actually being
// written down. Distinct indices, per generated phrase; sorted so the prompts
// read in phrase order.

/** The 64-digit phrase is 8 groups of 8 digits. */
export const PHRASE_GROUPS = 8;

/** How many groups the setup gate asks back — exactly 3, no skip. */
export const CONFIRM_GROUP_COUNT = 3;

export function pickConfirmIndices(): number[] {
  const pool = Array.from({ length: PHRASE_GROUPS }, (_v, i) => i);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }
  return pool.slice(0, CONFIRM_GROUP_COUNT).sort((a, b) => a - b);
}
