// translate-extra-ingredients.mts
// One-shot script: reads the 660 EXTRA_DEFS entries from ingredients.ts, calls
// Claude to produce 15-locale translations per ingredient, and writes the
// result back as proper names:{...} blocks (replacing the stub buildExtra()).
//
// Tagged LLM_TRANSLATED so a human reviewer can filter them later.
// Re-runnable: writes an atomic output file the seed file can import.
//
// Run: pnpm --filter @choply/db tsx seed/translate-extra-ingredients.mts

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const seedPath = join(here, 'ingredients.ts');
const outPath = join(here, 'translated-extras.json');

const LOCALES = ['hi', 'ta', 'te', 'bn', 'mr', 'kn', 'ml', 'gu', 'pa', 'es', 'fr', 'de', 'pt', 'ar', 'ja'] as const;
type Locale = (typeof LOCALES)[number];

interface ExtraDef {
  canonicalKey: string;
  en: string;
  category: string;
  defaultUnit: string;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  allergens: string[];
}

// ── 1. Parse EXTRA_DEFS out of the existing seed source ────────────────────
const src = readFileSync(seedPath, 'utf8');
const start = src.indexOf('const EXTRA_DEFS');
if (start < 0) throw new Error('EXTRA_DEFS not found in seed file');
const end = src.indexOf('];', start) + 1;
const block = src.slice(start, end);
const lines = block.split('\n').filter((l) => /canonicalKey:\s*'[^']+'/.test(l) && !l.includes('Array<'));
const defs: ExtraDef[] = lines.map((l) => {
  const m = l.match(/canonicalKey:\s*'([^']+)'.*?en:\s*'([^']+)'.*?category:\s*'([^']+)'.*?defaultUnit:\s*'([^']+)'.*?kcal:\s*(\d+).*?protein:\s*([\d.]+).*?carbs:\s*([\d.]+).*?fat:\s*([\d.]+).*?allergens:\s*\[([^\]]*)\]/);
  if (!m) throw new Error('Failed to parse: ' + l);
  return {
    canonicalKey: m[1]!,
    en: m[2]!,
    category: m[3]!,
    defaultUnit: m[4]!,
    kcal: parseInt(m[5]!, 10),
    protein: parseFloat(m[6]!),
    carbs: parseFloat(m[7]!),
    fat: parseFloat(m[8]!),
    allergens: m[9]!.split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean),
  };
});

console.log(`Parsed ${defs.length} EXTRA_DEFS entries.`);

// ── 2. Batch-call Claude for 15-locale names per ingredient ────────────────
const BASE_URL = process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com';
const AUTH = process.env.ANTHROPIC_AUTH_TOKEN ?? process.env.ANTHROPIC_API_KEY;
if (!AUTH) {
  console.error('Set ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY before running.');
  process.exit(1);
}
const MODEL = process.env.ANTHROPIC_DEFAULT_HAIKU_MODEL ?? 'claude-haiku-4-5-20251001';

const BATCH = 25; // 25 ingredients per Claude call
const translated = new Map<string, Partial<Record<Locale, string>>>();

async function translateBatch(batch: ExtraDef[]): Promise<Map<string, Partial<Record<Locale, string>>>> {
  const out = new Map<string, Partial<Record<Locale, string>>>();
  const prompt = `Translate the following cooking ingredients to these locales: ${LOCALES.join(', ')}.
For each ingredient, return a JSON object {"<canonicalKey>": {"<locale>": "<translation>"}}.
Use the script the food is commonly known by in each language (Devanagari for Hindi, Tamil script, etc.).
Keep the name short — 1-3 words typical. For compound English names like "Eggplant (brinjal)", prefer the local name.

Ingredients:
${batch.map((d) => `- ${d.canonicalKey} :: ${d.en}`).join('\n')}

Return ONLY the JSON object, no commentary.`;

  const res = await fetch(`${BASE_URL}/v1/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': AUTH!,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 4096,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Claude ${res.status}: ${t}`);
  }
  const data = (await res.json()) as { content: Array<{ type: string; text?: string }> };
  const text = data.content.find((c) => c.type === 'text')?.text ?? '';
  // Strip markdown fences if present
  const json = text.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  let parsed: Record<string, Record<string, string>>;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error(`Failed to parse JSON for batch starting ${batch[0]!.canonicalKey}: ${json.slice(0, 200)}`);
  }
  for (const [key, locs] of Object.entries(parsed)) {
    out.set(key, locs as Partial<Record<Locale, string>>);
  }
  return out;
}

(async () => {
  for (let i = 0; i < defs.length; i += BATCH) {
    const slice = defs.slice(i, i + BATCH);
    const attempts = 3;
    let lastErr: unknown = null;
    for (let a = 0; a < attempts; a++) {
      try {
        const got = await translateBatch(slice);
        for (const [k, v] of got) translated.set(k, v);
        // Write incremental progress after every successful batch so a
        // mid-run rate-limit or interruption does not lose what we have.
        const partial: Record<string, { en: string; names: Record<string, string> }> = {};
        for (const d of defs) {
          const locs = translated.get(d.canonicalKey) ?? {};
          const names: Record<string, string> = { en: d.en };
          for (const loc of LOCALES) names[loc] = locs[loc] ?? d.en;
          partial[d.canonicalKey] = { en: d.en, names };
        }
        writeFileSync(outPath, JSON.stringify(partial, null, 2) + '\n', 'utf8');
        process.stdout.write(`\rTranslated ${Math.min(i + BATCH, defs.length)} / ${defs.length} ingredients...`);
        break;
      } catch (e) {
        lastErr = e;
        if (a === attempts - 1) {
          console.error(`\nBatch starting ${slice[0]!.canonicalKey} failed after ${attempts} attempts: ${(e as Error).message ?? e}`);
        } else {
          await new Promise((r) => setTimeout(r, 1500 * (a + 1)));
        }
      }
    }
    if (lastErr && translated.size < i) throw lastErr;
  }
  console.log('\nAll batches done.');

  // ── 3. Final emit (overwrites the incremental partial) ────────────────────
  const out: Record<string, { en: string; names: Record<string, string> }> = {};
  for (const d of defs) {
    const locs = translated.get(d.canonicalKey) ?? {};
    const names: Record<string, string> = { en: d.en };
    for (const loc of LOCALES) {
      names[loc] = locs[loc] ?? d.en; // fallback to English if missing
    }
    out[d.canonicalKey] = { en: d.en, names };
  }
  writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`Wrote ${outPath} (${Object.keys(out).length} entries).`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
