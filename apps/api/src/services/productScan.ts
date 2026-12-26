// One product, several photos → one pantry row. Gemini reads what is printed;
// everything it returns is checked here before anything is written, and the
// expiry arithmetic ("best before 9 months from manufacture") is done in code.
import { generateJsonAcrossChain } from '../lib/gemini';

export interface ScannedProduct {
  name: string;
  brand: string | null;
  quantity: number;
  unit: string;
  mfgDate: string | null;
  expiryDate: string | null;
  /** True when the date was worked out from a "best before" period. */
  expiryEstimated: boolean;
  location: 'fridge' | 'pantry' | 'freezer';
  priceInr: number | null;
  barcode: string | null;
}

const PROMPT = `You read photos of ONE grocery product for a kitchen inventory. All the photos show the same product from different sides: front, back, label, date stamp. Combine what you can read across all of them.
Respond ONLY with JSON:
{"found":boolean,"name":string,"brand":string|null,"quantity":number|null,"unit":"g"|"kg"|"ml"|"l"|"pcs"|"dozen"|"packet"|"can"|"bunch"|null,"mfgDate":string|null,"expiryDate":string|null,"bestBeforeMonths":number|null,"location":"fridge"|"pantry"|"freezer","priceInr":number|null,"barcode":string|null}
Rules:
- "name" is what a cook would call it ("Toor dal", "Full cream milk"), without the brand or pack size.
- "quantity" and "unit" are the net contents printed on the pack. For loose produce, count the pieces.
- Dates are YYYY-MM-DD. Indian packs print day/month/year. A month and year alone means the last day of that month for an expiry, the first day for a manufacture date.
- Put a date in "expiryDate" only if the pack prints an expiry, use-by or best-before DATE. If it prints a period instead ("best before 9 months from manufacture"), put the number of months in "bestBeforeMonths".
- Never guess a date, price or barcode you cannot read: use null.
- "location" is where it is normally stored once bought.
- If no grocery or food product is visible, return {"found":false}.`;

/** A real calendar day in a plausible range, or null. */
export function isoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  const real = d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
  return real && year >= 2000 && year <= 2100 ? d.toISOString().slice(0, 10) : null;
}

/** `months` after `from`, clamped to the end of the month (31 Jan + 1 → 28 Feb). */
export function addMonths(from: string, months: number): string {
  const [y, m, d] = from.split('-').map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

const UNITS = new Set(['g', 'kg', 'ml', 'l', 'pcs', 'dozen', 'packet', 'can', 'bunch']);

/** The model's answer → a row we are willing to write, or null. */
export function normalizeProduct(raw: unknown): ScannedProduct | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const name = text(r.name, 120);
  if (r.found === false || !name) return null;

  const rawUnit = text(r.unit, 10)?.toLowerCase() ?? '';
  const unit = UNITS.has(rawUnit) ? rawUnit : 'packet';
  const rawQty = Number(r.quantity);
  // A quantity without a unit we know would be a made-up amount: count one pack.
  const quantity = UNITS.has(rawUnit) && Number.isFinite(rawQty) && rawQty > 0 && rawQty <= 100_000 ? rawQty : 1;

  const mfgDate = isoDate(r.mfgDate);
  let expiryDate = isoDate(r.expiryDate);
  let expiryEstimated = false;
  const months = Number(r.bestBeforeMonths);
  if (!expiryDate && mfgDate && Number.isInteger(months) && months > 0 && months <= 120) {
    expiryDate = addMonths(mfgDate, months);
    expiryEstimated = true;
  }

  const location = r.location === 'fridge' || r.location === 'freezer' ? r.location : 'pantry';
  const price = Number(r.priceInr);
  const barcode = text(r.barcode, 32)?.replace(/\s+/g, '') ?? null;

  return {
    name,
    brand: text(r.brand, 80),
    quantity,
    unit,
    mfgDate,
    expiryDate,
    expiryEstimated,
    location,
    priceInr: Number.isFinite(price) && price > 0 && price < 1_000_000 ? price : null,
    barcode: barcode && /^\d{6,14}$/.test(barcode) ? barcode : null,
  };
}

/** How fresh a new row is, going by its expiry. `today` is the cook's own day. */
export function qualityFor(expiryDate: string | null, today: string): 'fresh' | 'good' | 'use_soon' | 'poor' {
  if (!expiryDate) return 'good';
  const days = Math.round((Date.parse(expiryDate) - Date.parse(today)) / 86_400_000);
  if (days < 0) return 'poor';
  return days <= 3 ? 'use_soon' : 'fresh';
}

export async function readProduct(
  apiKey: string,
  images: Array<{ mimeType: string; data: string }>,
): Promise<ScannedProduct | null> {
  const out = (await generateJsonAcrossChain(apiKey, {
    systemInstruction: { parts: [{ text: PROMPT }] },
    contents: [{
      role: 'user',
      parts: [
        { text: `${images.length} photo(s) of one product.` },
        ...images.map((i) => ({ inlineData: i })),
      ],
    }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
  }, 'extraction_image')) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const body = out.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!body) throw new Error('empty scan response');
  return normalizeProduct(JSON.parse(body));
}
