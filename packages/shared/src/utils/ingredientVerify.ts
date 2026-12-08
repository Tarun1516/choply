// Self-critique pass for extracted ingredient lists (NF18).
//
// Before a drafted recipe is shown, each ingredient line is checked back
// against the text it came from. Deterministic on purpose: a second model call
// to audit the first one is just another hallucination to trust. A line is
// "grounded" when the source names it, and "inferred quantity" when the source
// names the ingredient but never states an amount. The draft UI shows exactly
// which lines were inferred so an invented "2 tsp" cannot pass as the source's
// own words.
//
// Lives in @choply/shared because both the import worker and the API draft
// endpoint must run the identical check.

export interface VerifyLine {
  name: string;
  quantity: number | null;
  unit: string | null;
  /** The source names this ingredient. */
  grounded: boolean;
  /** The source names it but never gives this amount. */
  inferredQuantity: boolean;
  note?: string;
}

export interface VerifyResult {
  lines: VerifyLine[];
  /** Lines fully backed by the source. */
  grounded: number;
  /** Lines the model added or padded — shown to the cook as inferred. */
  inferred: number;
}

/**
 * Normalise for comparison only: casefold, strip punctuation, collapse
 * whitespace. NFC (not NFKD) so Devanagari conjuncts survive.
 */
export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** Check a drafted ingredient list back against the text it came from. */
export function verifyIngredientList(
  ingredients: Array<{ name: string; quantity?: number | null; unit?: string | null }>,
  source: string,
): VerifyResult {
  const sourceNorm = ' ' + normalizeForMatch(source) + ' ';
  const lines = ingredients.map<VerifyLine>((ing) => {
    const nameNorm = normalizeForMatch(ing.name);
    const grounded = nameNorm.length > 0 && sourceNorm.includes(' ' + nameNorm + ' ');
    const quantityInSource = ing.quantity != null && sourceNorm.includes(' ' + formatNumber(ing.quantity));
    const inferredQuantity = ing.quantity != null && !quantityInSource;
    const notes: string[] = [];
    if (!grounded) notes.push('Not found in the source text');
    if (inferredQuantity) notes.push('Amount not stated in the source text');
    return {
      name: ing.name,
      quantity: ing.quantity ?? null,
      unit: ing.unit ?? null,
      grounded,
      inferredQuantity,
      ...(notes.length > 0 ? { note: notes.join('. ') } : {}),
    };
  });
  const grounded = lines.filter((l) => l.grounded && !l.inferredQuantity).length;
  return { lines, grounded, inferred: lines.length - grounded };
}
