// Recipe title sourcing — changes.md §8.
//
// The imported recipe's NAME is the source video's own title, as the creator
// wrote it. The model never gets to rename someone's dish. Only platform noise
// is stripped, and only the specific patterns below — aggressive cleanup would
// turn "Maa's Dal | Recipe by Nani" into something the creator never said.
//
// Everything here is pure so it can run in the worker (after yt-dlp/oEmbed
// metadata) and be unit-tested without network access.

export type TitleSource = 'video' | 'generated' | 'user';

export interface SourcedTitle {
  title: string;
  source: TitleSource;
}

/** Platform noise we strip, in order. Each is anchored narrowly on purpose. */
const NOISE_PATTERNS: Array<{ re: RegExp; replace: string }> = [
  // "FULL RECIPE IN COMMENTS", "RECIPE IN BIO", "full recipe below" — shouted
  // or not, usually at either end. "in" may or may not carry a "the".
  { re: /\b(full\s+)?recipe(\s+is)?\s+(in\s+(the\s+)?)?(comments?|description|bio|caption|below)\b!?/gi, replace: '' },
  // "| Recipe by X", "- Recipe by @x", "Recipe by @x"
  { re: /[|\-–—]?\s*recipe\s+by\s+@?[\w.\- ]+/gi, replace: '' },
  // Leading "How to make" / "How to cook" — the recipe itself IS the answer.
  { re: /^\s*how\s+to\s+(make|cook|prepare)\s+(a\s+|an\s+|the\s+)?/i, replace: '' },
  // Trailing hashtags (one or many).
  { re: /(\s*#[\wऀ-ॿ]+)+\s*$/g, replace: '' },
  // Trailing emoji runs. Built from ranges rather than \p{Emoji} because
  // Hermes/JSC support for Unicode property escapes varies by RN version.
  {
    re: /[←-⇿⌀-➿⬀-⯿️‍\uD83C-􏰀-\uDFFF]+$/g,
    replace: '',
  },
  // Collapse separators left dangling by the removals above — including the
  // empty "( )"/"[ ]" pairs a stripped parenthesised tag leaves behind.
  { re: /\(\s*\)\s*$/g, replace: '' },
  { re: /\[\s*\]\s*$/g, replace: '' },
  { re: /[\s|·–—-]+$/g, replace: '' },
  { re: /^[\s|·–—-]+/g, replace: '' },
];

/** Minimum usable length before we fall back to a generated title. */
export const MIN_SOURCE_TITLE_LENGTH = 3;

/**
 * Strip platform noise from a source video title. Returns '' when nothing
 * usable remains — the caller then falls back to the model's name and marks
 * it `generated` (changes.md §8).
 *
 * Deliberately conservative: it does not lowercase, does not remove words from
 * the middle, and does not truncate. If the creator wrote "Amma's 5-Minute
 * Rasam", that is what the library should say.
 */
export function stripTitleNoise(raw: string | null | undefined): string {
  if (!raw) return '';
  let out = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  // Apply noise rules twice: one pass can expose an earlier pattern (e.g. a
  // hashtag after "FULL RECIPE IN COMMENTS").
  for (let pass = 0; pass < 2; pass++) {
    for (const { re, replace } of NOISE_PATTERNS) out = out.replace(re, replace);
    out = out.replace(/\s+/g, ' ').trim();
  }
  return out;
}

/**
 * Pick the persisted title and record where it came from.
 *
 * - A source title that survives noise-stripping wins → `'video'`.
 * - Otherwise the model's name → `'generated'`.
 * - A blank model name and a blank source fall back to a stable placeholder so
 *   an import can never fail or produce an empty title.
 */
export function chooseTitle(sourceTitle: string | null | undefined, generatedTitle: string | null | undefined): SourcedTitle {
  const cleaned = stripTitleNoise(sourceTitle);
  if (cleaned.length >= MIN_SOURCE_TITLE_LENGTH) return { title: cleaned, source: 'video' };
  const generated = (generatedTitle ?? '').trim();
  if (generated.length >= MIN_SOURCE_TITLE_LENGTH) return { title: generated, source: 'generated' };
  return { title: 'Imported recipe', source: 'generated' };
}

/**
 * Whether an existing recipe's title may be replaced by a fresh import.
 * A user's own edit is final (changes.md §8 acceptance).
 */
export function mayOverwriteTitle(titleSource: string | null | undefined): boolean {
  return titleSource !== 'user';
}
