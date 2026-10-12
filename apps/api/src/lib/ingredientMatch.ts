// FR-9.3 — link free-text ingredient names to the canonical ontology.
//
// `ingredients` + `ingredient_names` are seeded (~500 canonical ingredients ×
// 16 locales) and the pantry READ path already localizes display names. But
// nothing ever *wrote* to `ingredient_names` from the app, and no write path
// resolved `pantry_items.ingredient_id`, so every pantry row had a NULL
// ingredient_id and the localization table was only ever what the seed put
// there. FR-9.3 was effectively dead for user-added items.
//
// This module is the missing link: resolve a typed name to a canonical
// ingredient, and let a user's own wording become a localized alias.
import { and, ilike } from 'drizzle-orm';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';

/**
 * Normalise for matching: casefold, strip punctuation and collapse whitespace.
 *
 * Deliberately locale-agnostic — it is only used to compare two spellings of
 * the same word, never to display anything. Devanagari and Tamil have no case,
 * so lowercasing is a no-op there and must not be assumed to be meaningful.
 */
export function normalizeIngredientName(name: string): string {
  return (
    name
      // NFC, NOT NFKD. NFKD decomposes Devanagari conjuncts ("प्याज़" becomes
      // प + ् + य + ़), and the combining marks are \p{M} rather than \p{L},
      // so the character filter below would then turn "प्याज़" into "प य ज" and
      // no Hindi name would ever match its canonical ingredient.
      .normalize('NFC')
      .toLowerCase()
      // Keep letters, numbers AND combining marks; drop everything else.
      .replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * Resolve a free-text ingredient name to a canonical `ingredients.id`.
 *
 * Matches, in order of confidence:
 *   1. an exact `canonical_key` (the seed's stable slug)
 *   2. an exact `ingredient_names.name` in ANY locale — this is what lets a
 *      Hindi user who types "प्याज़" land on `onion`
 *   3. nothing
 *
 * Returns null when there is no confident match. We deliberately do NOT
 * fuzzy-match: attaching a "chicken" row to the canonical "chicken breast"
 * would make allergen data wrong, and allergens are a safety feature.
 */
export async function resolveIngredientId(
  db: DbClient,
  name: string,
): Promise<string | null> {
  const raw = name.trim();
  if (!raw) return null;
  const norm = normalizeIngredientName(raw);
  if (!norm) return null;

  // 1. canonical key, e.g. "green-chilli" typed as "green chilli".
  const byKey = await db.query.ingredients.findFirst({
    where: (i, { eq: eqCol }) => eqCol(i.canonicalKey, norm),
    columns: { id: true },
  });
  if (byKey) return byKey.id;

  const byKeyHyphen = await db.query.ingredients.findFirst({
    where: (i, { eq: eqCol }) => eqCol(i.canonicalKey, norm.replace(/\s+/g, '-')),
    columns: { id: true },
  });
  if (byKeyHyphen) return byKeyHyphen.id;

  // 2. any localized name, in any locale.
  const byName = await db.query.ingredientNames.findFirst({
    where: (n, { eq: eqCol }) => eqCol(n.name, raw),
    columns: { ingredientId: true },
  });
  if (byName) return byName.ingredientId;

  // Case-insensitive fallback against the English name. `ilike` with no
  // wildcard is a casefold compare, which is what we want — an exact match
  // that differs only in case.
  const byNameCi = await db.query.ingredientNames.findFirst({
    where: (n, { eq: eqCol }) => and(eqCol(n.locale, 'en'), ilike(n.name, raw)),
    columns: { ingredientId: true },
  });
  return byNameCi?.ingredientId ?? null;
}

/**
 * Record a user's own wording for an ingredient as a localized alias.
 *
 * This is the app-side write path into `ingredient_names` that FR-9.3 needs:
 * a user who renames a pantry item to "இரத்தமாங்காயம்" should see that name
 * back in every list, not just the one screen.
 *
 * Idempotent (ON CONFLICT DO NOTHING) and best-effort: a failed alias write
 * must never fail the pantry write that triggered it.
 */
export async function recordUserIngredientName(
  db: DbClient,
  ingredientId: string,
  name: string,
  locale: string,
  userId: string,
): Promise<boolean> {
  const value = name.trim();
  if (!value || value.length > 200) return false;
  try {
    await db
      .insert(s.ingredientNames)
      .values({ ingredientId, locale, name: value, isUserDefined: true, ownerId: userId })
      .onConflictDoNothing({
        target: [s.ingredientNames.ingredientId, s.ingredientNames.locale, s.ingredientNames.name],
      });
    return true;
  } catch {
    return false;
  }
}

/** The caller's UI locale, for alias writes. Falls back to English. */
export async function callerLocale(db: DbClient, userId: string): Promise<string> {
  const row = await db.query.userSettings.findFirst({
    where: (us, { eq: eqCol }) => eqCol(us.userId, userId),
    columns: { uiLocale: true },
  });
  return row?.uiLocale || 'en';
}

/**
 * Attach a canonical ingredient id to a pantry write when the name resolves.
 * Returns the id to store, or the caller's original (possibly null) value.
 */
export async function attachIngredientId(
  db: DbClient,
  providedId: string | null | undefined,
  name: string,
  userId: string,
): Promise<string | null> {
  if (providedId) return providedId;
  const resolved = await resolveIngredientId(db, name);
  if (!resolved) return null;
  // Best-effort alias: the user typed a name we recognise but that is not the
  // canonical English one (e.g. the Hindi name), so remember it for them.
  const locale = await callerLocale(db, userId);
  const canonical = await db.query.ingredients.findFirst({
    where: (i, { eq: eqCol }) => eqCol(i.id, resolved),
    columns: { id: true },
  });
  if (canonical) await recordUserIngredientName(db, resolved, name, locale, userId);
  return resolved;
}

