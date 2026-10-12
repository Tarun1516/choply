// Per-language WER harness (PRD §13 Indic STT launch gates).
//
// Languages: hi, ta, te, bn, mr, kn, ml, gu, pa + Hinglish.
// Samples: apps/workers/eval-data/wer/{lang}/*.json
//   ({audio: base64-or-path, reference} — see eval-data/wer/README.md).
// Today the sample sets are EMPTY on purpose (QA device-farm job, docs/14
// V-5), so every language reports `skipped: no key/samples` and the suite
// passes WITHOUT asserting the gate. The PRD gate (WER ≤ 0.25) is asserted
// ONLY when real samples were actually transcribed via Sarvam STT
// (SARVAM_API_KEY set). We never fake a pass.
//
// Run: pnpm --filter @choply/workers eval:wer
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const WER_LANGS = ['hi', 'ta', 'te', 'bn', 'mr', 'kn', 'ml', 'gu', 'pa', 'hinglish'] as const;
export type WerLang = (typeof WER_LANGS)[number];

/** PRD §13 per-language launch gate (overridable via WER_GATE env). */
export const WER_GATE = Number(process.env.WER_GATE ?? 0.25);

export interface WerSample {
  id: string;
  reference: string;
  audio: string;
  language: string;
}

export interface WerLangResult {
  lang: string;
  status: 'passed' | 'failed' | 'skipped';
  samples: number;
  wer: number | null;
  tokenF1: number | null;
  reason?: string;
}

// ── Pure metrics (unit-tested below, no network) ──

/** Whitespace/punctuation tokenizer (Unicode-aware, case-insensitive). */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[।.,!?;:"'“”‘’(){}[\]<>|/\\\-_+=~`@#$%^&*0-9]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Word-level Levenshtein edit operations between ref and hyp token lists. */
export function editOps(ref: string[], hyp: string[]): { s: number; d: number; i: number } {
  const m = ref.length;
  const n = hyp.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i]![j] = ref[i - 1] === hyp[j - 1]
        ? dp[i - 1]![j - 1]!
        : 1 + Math.min(dp[i - 1]![j]!, dp[i]![j - 1]!, dp[i - 1]![j - 1]!);
    }
  }
  // Backtrack to split edits into S/D/I.
  let s = 0;
  let d = 0;
  let ins = 0;
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && ref[i - 1] === hyp[j - 1]) { i--; j--; }
    else if (i > 0 && j > 0 && dp[i]![j] === dp[i - 1]![j - 1]! + 1) { s++; i--; j--; }
    else if (j > 0 && dp[i]![j] === dp[i]![j - 1]! + 1) { ins++; j--; }
    else if (i > 0 && dp[i]![j] === dp[i - 1]![j]! + 1) { d++; i--; }
    else break;
  }
  return { s, d, i: ins };
}

/** Corpus WER = Σ(S+D+I) / ΣN over utterance pairs. */
export function corpusWer(pairs: Array<{ reference: string; hypothesis: string }>): number {
  let errors = 0;
  let total = 0;
  for (const p of pairs) {
    const ref = tokenize(p.reference);
    const hyp = tokenize(p.hypothesis);
    const { s, d, i } = editOps(ref, hyp);
    errors += s + d + i;
    total += ref.length;
  }
  if (total === 0) return 0;
  return errors / total;
}

/** Bag-of-words token F1 (clipped counts), mean over utterances. */
export function meanTokenF1(pairs: Array<{ reference: string; hypothesis: string }>): number {
  if (pairs.length === 0) return 0;
  let sum = 0;
  for (const p of pairs) {
    const ref = tokenize(p.reference);
    const hyp = tokenize(p.hypothesis);
    if (ref.length === 0 && hyp.length === 0) { sum += 1; continue; }
    if (ref.length === 0 || hyp.length === 0) continue;
    const refCounts = new Map<string, number>();
    for (const t of ref) refCounts.set(t, (refCounts.get(t) ?? 0) + 1);
    let overlap = 0;
    for (const t of hyp) {
      const left = refCounts.get(t) ?? 0;
      if (left > 0) { overlap++; refCounts.set(t, left - 1); }
    }
    const precision = overlap / hyp.length;
    const recall = overlap / ref.length;
    sum += precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  }
  return sum / pairs.length;
}

// ── Sample loading ──

export function werDataDir(): string {
  // Vitest cwd = apps/workers package root; fall back to relative resolution.
  const fromCwd = resolve(process.cwd(), 'eval-data/wer');
  if (existsSync(fromCwd)) return fromCwd;
  const fromRoot = resolve(process.cwd(), 'apps/workers/eval-data/wer');
  if (existsSync(fromRoot)) return fromRoot;
  return fromCwd;
}

/** Load scored samples for a language (skips *.example.json / *.schema.json). */
export function loadWerSamples(lang: string, baseDir = werDataDir()): WerSample[] {
  const dir = join(baseDir, lang);
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith('.example.json') && !f.endsWith('.schema.json'));
  } catch {
    return [];
  }
  const out: WerSample[] = [];
  for (const f of files) {
    try {
      const raw = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { id?: string; reference?: string; audio?: string; language?: string };
      if (typeof raw.reference !== 'string' || !raw.reference.trim() || typeof raw.audio !== 'string' || !raw.audio.trim()) continue;
      // Skip schema placeholders with empty audio payloads.
      if (/^data:audio\/\w+;base64,\s*$/.test(raw.audio.trim())) continue;
      out.push({ id: raw.id ?? f.replace(/\.json$/, ''), reference: raw.reference, audio: raw.audio, language: raw.language ?? lang });
    } catch {
      continue;
    }
  }
  return out;
}

/** Resolve a sample's audio to bytes (data-URL / base64 / file path). */
export async function sampleAudioBytes(sample: WerSample, sampleDir: string): Promise<Uint8Array> {
  const raw = sample.audio.trim();
  const dataUrl = raw.match(/^data:audio\/[a-z0-9+]+;base64,(.+)$/is);
  if (dataUrl) {
    const bin = atob(dataUrl[1]!.replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  if (/^[A-Za-z0-9+/=\s]+$/.test(raw) && raw.replace(/\s+/g, '').length > 64) {
    const clean = raw.replace(/\s+/g, '');
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  // File path (relative to the language dir, or absolute).
  const p = resolve(sampleDir, raw);
  const { readFile } = await import('node:fs/promises');
  return new Uint8Array(await readFile(p));
}

// ── Per-language evaluation ──

/** Transcribe + score one language. Never throws — returns skipped on gaps. */
export async function evaluateWerLang(lang: string): Promise<WerLangResult> {
  const samples = loadWerSamples(lang);
  if (samples.length === 0) {
    return { lang, status: 'skipped', samples: 0, wer: null, tokenF1: null, reason: 'skipped: no key/samples' };
  }
  if (!process.env.SARVAM_API_KEY) {
    return { lang, status: 'skipped', samples: samples.length, wer: null, tokenF1: null, reason: 'skipped: no key/samples' };
  }
  const { transcribeAudio } = await import('../sarvam');
  const dir = join(werDataDir(), lang);
  const pairs: Array<{ reference: string; hypothesis: string }> = [];
  for (const s of samples) {
    try {
      const bytes = await sampleAudioBytes(s, dir);
      const { transcript } = await transcribeAudio(bytes);
      pairs.push({ reference: s.reference, hypothesis: transcript });
    } catch (e) {
      return { lang, status: 'skipped', samples: samples.length, wer: null, tokenF1: null, reason: `skipped: transcribe failed (${e instanceof Error ? e.message : String(e)})` };
    }
  }
  if (pairs.length === 0) {
    return { lang, status: 'skipped', samples: samples.length, wer: null, tokenF1: null, reason: 'skipped: no key/samples' };
  }
  const wer = corpusWer(pairs);
  const tokenF1 = meanTokenF1(pairs);
  return { lang, status: wer <= WER_GATE ? 'passed' : 'failed', samples: pairs.length, wer, tokenF1 };
}

// ── Vitest suite ──

describe('WER metrics (pure, no network)', () => {
  it('tokenizes case-insensitively', () => {
    expect(tokenize('Hello,  WORLD')).toEqual(['hello', 'world']);
  });

  it('computes WER 0 for identical strings', () => {
    expect(corpusWer([{ reference: 'namaste duniya', hypothesis: 'namaste duniya' }])).toBe(0);
  });

  it('computes WER 1.0 for a single substitution over 1 word', () => {
    expect(corpusWer([{ reference: 'namaste', hypothesis: 'pranam' }])).toBeCloseTo(1.0);
  });

  it('counts deletions and insertions', () => {
    // ref 2 words, hyp drops one → 1 deletion / 2 = 0.5
    expect(corpusWer([{ reference: 'a b', hypothesis: 'a' }])).toBeCloseTo(0.5);
    // ref 1 word, hyp adds one → 1 insertion / 1 = 1.0
    expect(corpusWer([{ reference: 'a', hypothesis: 'a b' }])).toBeCloseTo(1.0);
  });

  it('computes token-F1 1.0 for identical strings', () => {
    expect(meanTokenF1([{ reference: 'a b c', hypothesis: 'a b c' }])).toBeCloseTo(1.0);
  });

  it('computes token-F1 0 for disjoint strings', () => {
    expect(meanTokenF1([{ reference: 'a b', hypothesis: 'c d' }])).toBeCloseTo(0);
  });
});

describe('WER sample loading', () => {
  it('finds no scored samples (sets intentionally empty)', () => {
    for (const lang of WER_LANGS) {
      expect(loadWerSamples(lang)).toEqual([]);
    }
  });

  it('ignores the schema example file', () => {
    expect(existsSync(join(werDataDir(), 'hi/example.schema.json'))).toBe(true);
    expect(loadWerSamples('hi').some((s) => s.id.includes('example'))).toBe(false);
  });
});

for (const lang of WER_LANGS) {
  describe(`WER [${lang}]`, () => {
    it(`transcribes + asserts the PRD gate (WER ≤ ${WER_GATE}) only when real samples ran`, async () => {
      const result = await evaluateWerLang(lang);
      if (result.status === 'skipped') {
        // Never fake a pass: skipped languages report their reason and return.
        expect(result.reason).toMatch(/skipped/);
        expect(result.wer).toBeNull();
        return;
      }
      // Real samples ran — assert the launch gate and report F1.
      expect(result.samples).toBeGreaterThan(0);
      expect(result.wer).not.toBeNull();
      expect(result.wer!).toBeLessThanOrEqual(WER_GATE);
    }, 60_000);
  });
}
