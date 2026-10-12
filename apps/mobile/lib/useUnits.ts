// FR-9.4 — measurement units must follow the user's setting.
//
// `user_settings.units` (metric | imperial) is written by
// settings/language.tsx and returned by /me/settings, but no screen read it:
// every quantity was rendered in whatever unit the recipe happened to be
// authored in. This hook exposes the setting plus a display formatter so a
// recipe authored in grams reads as ounces for an imperial user and vice versa.

import { useCallback, useEffect, useState } from 'react';
import { api } from './client';

export type UnitSystem = 'metric' | 'imperial';

const METRIC: Record<string, string> = { g: 'g', kg: 'kg', ml: 'ml', l: 'l' };
const IMPERIAL: Record<string, string> = { g: 'oz', kg: 'lb', ml: 'fl oz', l: 'pt' };

/** Grams per unit — the only mass units the app authors in. */
const TO_G: Record<string, number> = {
  g: 1,
  kg: 1000,
  oz: 28.349523125,
  lb: 453.59237,
};

/** Millilitres per volume unit. */
const TO_ML: Record<string, number> = {
  ml: 1,
  l: 1000,
  'fl oz': 29.5735295625,
  pt: 473.176473,
};

export interface DisplayUnit {
  /** Converted value, rounded to something a cook would write down. */
  value: number;
  /** Unit label in the user's system. */
  unit: string;
}

export function useUnits() {
  const [system, setSystem] = useState<UnitSystem>('metric');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const me = await api.get<{ settings?: { units?: UnitSystem } | null }>('/me');
        const u = me?.settings?.units;
        if (!cancelled && (u === 'metric' || u === 'imperial')) setSystem(u);
      } catch {
        /* signed out or offline: keep the metric default */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * Convert a recipe quantity into the user's system.
   *
   * Returns the input unchanged when the unit is not one we can convert
   * (katori, piece, pinch, …) — a wrong number is worse than the author's
   * original unit.
   */
  const display = useCallback(
    (value: number | null | undefined, unit: string | null | undefined): DisplayUnit => {
      const raw = (unit ?? '').trim();
      if (value == null || !raw) return { value: value ?? 0, unit: raw };
      const key = raw.toLowerCase();

      if (TO_G[key] !== undefined) {
        const grams = value * TO_G[key];
        // Imperial: switch to lb once the ounce value would be >= 1 lb (16 oz),
        // so 500 g reads "1.1 lb", not "17.6 oz".
        const target = system === 'imperial' ? (grams >= (TO_G.oz ?? 28.35) * 16 ? 'lb' : 'oz') : grams >= 1000 ? 'kg' : 'g';
        const out = grams / (TO_G[target] ?? 1);
        return { value: round(out), unit: target };
      }
      if (TO_ML[key] !== undefined) {
        const ml = value * TO_ML[key];
        // Imperial: switch to pints once the fl-oz value would be >= 1 pt (16 fl oz).
        const target = system === 'imperial' ? (ml >= (TO_ML['fl oz'] ?? 29.57) * 16 ? 'pt' : 'fl oz') : ml >= 1000 ? 'l' : 'ml';
        const out = ml / (TO_ML[target] ?? 1);
        return { value: round(out), unit: target };
      }
      return { value, unit: raw };
    },
    [system],
  );

  return { system, display, setSystem };
}

/** Cook-friendly rounding: no trailing .0, at most 1 decimal below 10. */
function round(n: number): number {
  if (!Number.isFinite(n)) return 0;
  if (n >= 10) return Math.round(n);
  return Math.round(n * 10) / 10;
}

export const UNIT_LABELS = { metric: METRIC, imperial: IMPERIAL };
