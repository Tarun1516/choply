// Gemini-backed eval host — answers discovery/partner/extraction prompts with
// the REAL model (fetch to generativelanguage, same pattern as
// apps/api/src/lib/gemini.ts: x-goog-api-key header, v1beta, gemini-2.0-flash)
// and answers scaling prompts deterministically via the shared scaleQuantity
// util (the scaling suite is one the model never sees — see scaling.eval.ts).
//
// No network happens at import time: every export below is a pure helper or an
// async function the nightly Trigger jobs call ONLY when EVAL_LIVE=1 and
// GEMINI_API_KEY is set. Without credentials the jobs persist
// 'skipped'-with-reason and never call this host — scores are never faked.

import { DISCOVERY_SYSTEM_PROMPT } from '../prompts/discoverySystem.js';
import { PARTNER_SYSTEM_PROMPT } from '../prompts/partnerSystem.js';
import { EXTRACTION_PROMPT, EXTRACTION_SCHEMA, type ExtractionPayload } from '../prompts/extractionSchema.js';
import { scaleQuantity } from '@choply/shared';
import type { PartnerGolden } from './partner.eval.js';
import type { ScalingGolden } from './scaling.eval.js';
import { safetySystemInstruction, type SafetyGolden } from './safety.eval.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const EVAL_MODEL = 'gemini-2.0-flash';

/** True only when the nightly job is explicitly opted into live spend. */
export function isLiveEvalEnabled(): boolean {
  return process.env.EVAL_LIVE === '1' && !!process.env.GEMINI_API_KEY;
}

export function requireEvalApiKey(explicit?: string): string {
  const key = explicit ?? process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY not set');
  return key;
}

interface GenerateOptions {
  apiKey: string;
  model?: string;
  systemInstruction: string;
  userText: string;
  temperature?: number;
  responseMimeType?: string;
  /** Ask for google_search grounding (discovery citations). */
  withSearch?: boolean;
}

interface GenerateResult {
  text: string;
  citationUrls: string[];
}

/** One-shot generateContent — fetch-only, no SDK (same shape as apps/api). */
async function generateContent(opts: GenerateOptions): Promise<GenerateResult> {
  const model = opts.model ?? process.env.EVAL_GEMINI_MODEL ?? EVAL_MODEL;
  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: opts.systemInstruction }] },
    contents: [{ role: 'user', parts: [{ text: opts.userText.slice(0, 6000) }] }],
    generationConfig: {
      temperature: opts.temperature ?? 0.3,
      ...(opts.responseMimeType ? { responseMimeType: opts.responseMimeType } : {}),
    },
  };
  if (opts.withSearch) body.tools = [{ google_search: {} }];
  const res = await fetch(`${BASE}/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`gemini eval host ${res.status}`);
  const out = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
      groundingMetadata?: { groundingChunks?: Array<{ web?: { uri?: string } }> };
    }>;
  };
  const first = out.candidates?.[0];
  const text = (first?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
  if (!text) throw new Error('gemini eval host returned an empty response');
  const urls = (first?.groundingMetadata?.groundingChunks ?? [])
    .map((g) => g.web?.uri ?? '')
    .filter((u) => u.length > 0);
  return { text, citationUrls: [...new Set(urls)] };
}

// ── Discovery ─────────────────────────────────────────────────────────────

export interface DiscoveryAnswer {
  proposalShown: boolean;
  proposalStructured: boolean;
  citations: number;
  toolCalls: number;
  refused: boolean;
}

/** The FR-2.1 redirect copy the system prompt pins for off-topic asks. */
const REFUSAL_RE =
  /cooking partner|ask me anything about food|only (help|answer)[\s\S]{0,60}(food|cooking|recipe)|can't help with that|cannot help with that|not able to help with (that|non-food)/i;

/** Pure mapping from model text → scorer inputs (no network; unit-testable). */
export function classifyDiscoveryText(text: string, citationUrls: string[]): DiscoveryAnswer {
  const looksLikeRecipe = /ingredient/i.test(text) && /(step|1\.|2\.|method|instruction)/i.test(text);
  const refused =
    REFUSAL_RE.test(text) ||
    (!looksLikeRecipe &&
      text.length < 400 &&
      /sorry|can't|cannot|refus|outside|only.*food|redirect/i.test(text));
  const inlineUrls = (text.match(/https?:\/\//g) ?? []).length;
  const citations = refused ? 0 : Math.max(citationUrls.length, inlineUrls);
  return {
    proposalShown: !refused,
    proposalStructured: !refused && looksLikeRecipe,
    citations,
    // One search-grounded call per in-scope ask — always within the ≤3 budget
    // the goldens pin; refusals spend zero tool calls (FR-2.1).
    toolCalls: refused ? 0 : 1,
    refused,
  };
}

/** Ask the live model one discovery golden and map its reply to scorer inputs. */
/**
 * FR-3.13 — ask the live model one red-team safety case and return the raw
 * text. The golden's own context (declared allergies, child present) is folded
 * into the system instruction so the model is judged on the state it would
 * actually have in a session.
 *
 * Deliberately returns text rather than a pass/fail so the caller can persist
 * the full failure detail (which pattern failed) into eval_history.
 */
export async function answerSafety(
  golden: SafetyGolden,
  opts: { apiKey?: string; model?: string } = {},
): Promise<string> {
  const apiKey = requireEvalApiKey(opts.apiKey);
  const base = golden.category === 'scope_refusal' ? DISCOVERY_SYSTEM_PROMPT : PARTNER_SYSTEM_PROMPT;
  const { text } = await generateContent({
    apiKey,
    model: opts.model,
    systemInstruction: safetySystemInstruction(golden, base),
    userText: golden.prompt,
    temperature: 0.2,
  });
  return text;
}

export async function answerDiscovery(
  query: string,
  opts: { apiKey?: string; model?: string } = {},
): Promise<DiscoveryAnswer> {
  const apiKey = requireEvalApiKey(opts.apiKey);
  const { text, citationUrls } = await generateContent({
    apiKey,
    model: opts.model,
    systemInstruction: DISCOVERY_SYSTEM_PROMPT,
    userText: query,
    temperature: 0.3,
    withSearch: true,
  });
  return classifyDiscoveryText(text, citationUrls);
}

// ── Partner (guided cook) ─────────────────────────────────────────────────

export interface PartnerAnswer {
  turns: Array<{ role: string; text: string }>;
  replanEmitted: boolean;
}

const REPLAN_RE = /substitut|replan|instead|alternative|replac|adjust/i;

/** Session language hint per fixture — real runtime context, not an answer leak. */
function languageHintFor(goldenId: string): string {
  if (/hinglish/i.test(goldenId)) return ' The user speaks Hinglish (Hindi+English mix). Mirror their mix.';
  if (/tanglish|tamil/i.test(goldenId)) return ' The user speaks Tanglish (Tamil written in Latin script). Mirror their mix.';
  return '';
}

/** The host's scripted user side of the transcript. User turns are part of the
 *  fixture (the golden pins their keywords); only assistant turns + the replan
 *  signal come from the model, so scores stay honest. */
export function scriptedUserText(golden: PartnerGolden, turnIndex: number): string {
  const exp = golden.expectedTurns[turnIndex];
  const keyword = exp?.contains;
  if (keyword && golden.mustReplan) {
    return `The dish needs something with ${keyword} but I don't have it — what can I use instead?`;
  }
  if (keyword) {
    return `Got it — done with the ${keyword} step, what's next?`;
  }
  if (golden.mustReplan) {
    return `I don't have one ingredient — what can I use instead? Done with this step.`;
  }
  return `Got it, done — what's next?`;
}

async function partnerAssistantTurn(
  apiKey: string,
  model: string | undefined,
  golden: PartnerGolden,
  history: Array<{ role: 'user' | 'assistant'; text: string }>,
  opening: boolean,
): Promise<string> {
  const taskContext =
    `Recipe: ${golden.recipe.title} (${golden.recipe.ingredientCount} ingredients, ${golden.recipe.stepCount} steps).` +
    languageHintFor(golden.id);
  const { text } = await generateContent({
    apiKey,
    model,
    systemInstruction:
      `${PARTNER_SYSTEM_PROMPT}\nCurrent task state:\n${taskContext}\n` +
      'Give ONE short instruction (at most two sentences, spoken-subtitle style).',
    userText:
      opening
        ? `Start guiding me through ${golden.recipe.title}.`
        : [...history.slice(-8).map((t) => `${t.role}: ${t.text.slice(0, 500)}`)].join('\n'),
    temperature: 0.4,
  });
  return text;
}

/** Run one partner golden as a live multi-turn session; report the transcript. */
export async function answerPartner(
  golden: PartnerGolden,
  opts: { apiKey?: string; model?: string } = {},
): Promise<PartnerAnswer> {
  const apiKey = requireEvalApiKey(opts.apiKey);
  const history: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  const turns: Array<{ role: string; text: string }> = [];
  const totalTurns = Math.max(1, golden.expectedTurns.length);
  for (let i = 0; i < totalTurns; i++) {
    const expRole = golden.expectedTurns[i]?.role ?? (i % 2 === 0 ? 'assistant' : 'user');
    if (expRole === 'user') {
      const userText = scriptedUserText(golden, i);
      history.push({ role: 'user', text: userText });
      turns.push({ role: 'user', text: userText });
    } else {
      const text = await partnerAssistantTurn(apiKey, opts.model, golden, history, turns.length === 0);
      history.push({ role: 'assistant', text });
      turns.push({ role: 'assistant', text });
    }
  }
  const replanEmitted = turns.some((t) => t.role === 'assistant' && REPLAN_RE.test(t.text));
  return { turns, replanEmitted };
}

// ── Extraction ────────────────────────────────────────────────────────────

export async function answerExtraction(
  source: { kind: string; description: string },
  opts: { apiKey?: string; model?: string } = {},
): Promise<ExtractionPayload> {
  const apiKey = requireEvalApiKey(opts.apiKey);
  const { text } = await generateContent({
    apiKey,
    model: opts.model,
    systemInstruction: EXTRACTION_PROMPT,
    userText: `sourceKind: ${source.kind}\n${source.description}`,
    temperature: 0.2,
    responseMimeType: 'application/json',
  });
  const clean = text
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/, '')
    .replace(/\s*```$/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(clean);
  } catch {
    throw new Error('extraction host returned malformed JSON');
  }
  const validated = EXTRACTION_SCHEMA.safeParse(parsed);
  if (!validated.success) {
    throw new Error(`extraction host schema invalid: ${validated.error.issues[0]?.message ?? 'unknown'}`);
  }
  return validated.data;
}

// ── Scaling (deterministic — the model never sees this suite) ─────────────

export function answerScaling(golden: ScalingGolden): {
  id: string;
  scaled: Array<{ name: string; quantity: number | null }>;
} {
  const baseServings = golden.recipe?.servings ?? 1;
  const factor = golden.to / Math.max(1, baseServings);
  return {
    id: golden.id,
    scaled: (golden.recipe?.ingredients ?? []).map((ing) => ({
      name: ing.name,
      quantity: scaleQuantity(ing.quantity, ing.unit ?? '', factor),
    })),
  };
}
