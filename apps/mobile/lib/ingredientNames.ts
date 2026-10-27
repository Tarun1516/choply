// FR-9.3 — localized ingredient display names.
//
// The canonical `ingredients` seed carries language-independent ids and the
// synced `ingredient_names` table maps (ingredient_id, locale) → localized
// name (24k-line translation table, server-seeded). The data layer shipped
// complete but no screen consumed it: recipes and pantry rows rendered the
// authored name regardless of UI language. This hook resolves the localized
// name for one canonical id and falls back to the authored name when the id
// is absent, the locale has no entry, or the SQLite dataset is unavailable
// (stub PowerSync, Expo Go).
import { useEffect, useState } from 'react';
import { getPowerSync } from './powersync';
import { getLanguage } from './i18n';

export interface IngredientRef {
  ingredientId?: string | null;
  name: string;
}

/** One-shot localized lookup — exported for non-hook callers (share sheets). */
export async function localizedIngredientName(ref: IngredientRef): Promise<string> {
  if (!ref.ingredientId) return ref.name;
  try {
    const db = await getPowerSync();
    if (!db) return ref.name;
    const row = await db.lookup<{ name: string }>(
      'SELECT name FROM ingredient_names WHERE ingredient_id = ? AND locale = ? LIMIT 1',
      [ref.ingredientId, getLanguage()],
    );
    return row?.name ?? ref.name;
  } catch {
    return ref.name;
  }
}

/** React hook: localized display name for one ingredient reference. */
export function useLocalizedIngredientName(ref: IngredientRef | null | undefined): string {
  const [name, setName] = useState<string>(ref?.name ?? '');
  useEffect(() => {
    if (!ref) {
      setName('');
      return;
    }
    let cancelled = false;
    setName(ref.name);
    void localizedIngredientName(ref).then((resolved) => {
      if (!cancelled && resolved) setName(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [ref?.ingredientId, ref?.name]);
  return name;
}
