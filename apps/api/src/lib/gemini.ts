// Gemini REST client for the API worker (F2 Discovery brain). Fetch-only —
// no SDK — so it runs on Cloudflare Workers. Two surfaces:
//   • streamChat()      — grounded streaming chat (google_search tool); yields
//                         text deltas and the grounding sources for citations.
//   • generateJson()    — constrained JSON generation (recipe proposals).
// The extraction/embedding client lives in apps/workers/src/lib/gemini.ts;
// keep them separate — different runtimes, different concerns.
// Model ids resolve through the config-driven routing table (docs/09 §1) so a
// deprecation or price change is a table edit / env override, not a release.
import { routeModel, routeModelChain } from '@choply/ai';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
/** Resolved from the config-driven routing table (docs/09 §1) instead of a
 *  hardcoded literal, so a deprecation is a table edit + env override. */
export const DISCOVERY_MODEL = routeModel('discovery_chat');
/** Free tier routes to the cheaper model (docs/09 §9.3 COGS guardrail). */
export const DISCOVERY_MODEL_FREE = routeModel('discovery_free_tier');

export class ProviderNotConfiguredError extends Error {
  constructor() {
    super('GEMINI_API_KEY not set');
    this.name = 'ProviderNotConfiguredError';
  }
}

/**
 * A provider failure with a message that is safe to show a cook.
 *
 * The route layer streams `message` to the client, so it must never contain a
 * key, a URL or a raw SDK stack — `detail` (the provider's own text) is for the
 * log only. `status` lets callers tell "model retired" (404) from "out of
 * quota" (429) without parsing prose.
 */
export class GeminiProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly model?: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'GeminiProviderError';
  }
}

/** Map a provider HTTP failure onto human copy. Never echo `detail` here. */
function providerFailure(status: number, detail: string, model: string): GeminiProviderError {
  if (status === 404) {
    return new GeminiProviderError(
      `Choply's AI model (${model}) is no longer available — the deployment's model route needs updating.`,
      status, model, detail,
    );
  }
  if (status === 429) {
    return new GeminiProviderError(
      "Choply has hit the AI service's usage limit. Please try again in a minute.",
      status, model, detail,
    );
  }
  if (status === 400 || status === 401 || status === 403) {
    return new GeminiProviderError(
      "Choply's AI service rejected this deployment's credentials — the API key needs checking.",
      status, model, detail,
    );
  }
  if (status >= 500) {
    return new GeminiProviderError(
      'The AI service is having trouble right now. Please try again in a moment.',
      status, model, detail,
    );
  }
  return new GeminiProviderError(
    `The AI service returned an unexpected error (${status}). Please try again.`,
    status, model, detail,
  );
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface GroundedSource {
  title: string;
  site: string;
  url: string;
}

/** FR-2.1 food-scope: refuse off-topic in ONE turn, redirect to cooking. */
export const DISCOVERY_SYSTEM_PROMPT = `You are Choply, a cooking and food assistant. You help users discover recipes, plan meals, understand techniques, ingredients, nutrition and kitchen shopping.

Rules:
- Stay strictly on food/cooking/kitchen topics. If a request is unrelated (code, taxes, poems, general trivia), reply in one short turn refusing politely and offer a food-related suggestion instead. Do not use tools for such refusals.
- Prefer concrete, cookable answers. When you suggest a dish, list ingredients with quantities and numbered steps.
- When you use web results, keep facts attributable; the app attaches source cards automatically from your search grounding.
- Reply in the user's language (English and Hindi at minimum).`;

/**
 * FR-2.1 off-topic gate: a cheap lexical pre-classifier so obvious non-food
 * asks never spend a tool call or model turn beyond the refusal itself.
 * Deliberately coarse — false positives fall through to the grounded model,
 * which still refuses per its system prompt.
 */
const NONFOOD_RE =
  /\b(code|program|debug|javascript|python|tax(es)?|stocks?|crypto|bitcoin|loan|homework|essay|poem|poetry|song lyrics|movie|netflix|football|cricket score|weather forecast|directions|flight|hotel booking)\b/i;

export function isLikelyOffTopic(text: string): boolean {
  // A recipe-shaped ask always passes even if it contains a trigger word.
  if (/\b(recipe|cook|bake|ingredient|dish|meal|dinner|lunch|breakfast|kitchen)\b/i.test(text)) return false;
  return NONFOOD_RE.test(text);
}

/** The single-turn refusal copy (FR-2.1 redirect). */
export const OFF_TOPIC_REFUSAL =
  "I'm your cooking partner — ask me anything about food! Try \"something spicy with paneer under 30 minutes\".";

/**
 * FR-2.1 second-stage scope check: ONE cheap model turn with NO tools.
 * The keyword gate catches the obvious cases for free; anything ambiguous
 * gets a single Flash classification (≤8 output tokens) so off-topic asks
 * still cost zero tool spend and at most one LLM turn (PRD F2 acceptance).
 * Fail-open (food) on provider errors — never block a hungry user on a 5xx.
 */
export async function classifyFoodScope(apiKey: string, text: string): Promise<'food' | 'offtopic'> {
  try {
    const res = await fetch(`${BASE}/models/${DISCOVERY_MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: 'Is the user request about food, recipes, cooking, nutrition, groceries, or meal planning? Reply with exactly one word: FOOD or OFFTOPIC.' }],
        },
        contents: [{ role: 'user', parts: [{ text: text.slice(0, 1000) }] }],
        generationConfig: { maxOutputTokens: 8, temperature: 0 },
      }),
    });
    if (!res.ok) return 'food';
    const j = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const word = (j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '').trim().toUpperCase();
    return word.startsWith('OFFTOPIC') ? 'offtopic' : 'food';
  } catch {
    return 'food';
  }
}

interface StreamChatOptions {
  apiKey: string;
  model?: string;
  systemPrompt?: string;
  /** Appended to the system prompt (personalization + memory context). */
  systemPromptSuffix?: string;
  contents: ChatTurn[];
}

type StreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'sources'; sources: GroundedSource[] };

/** The provider's own error text, for logs only — never shown to a cook. */
async function providerDetail(res: Response): Promise<string> {
  try {
    const text = await res.text();
    try {
      const body = JSON.parse(text) as { error?: { message?: string } };
      return (body.error?.message ?? text).slice(0, 500);
    } catch {
      return text.slice(0, 500);
    }
  } catch {
    return '';
  }
}

/** Consume one Gemini SSE body: yield text deltas, then at most one `sources`. */
async function* readGroundingStream(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const sources: GroundedSource[] = [];

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const json = line.slice(5).trim();
      if (!json || json === '[DONE]') continue;
      let chunk: {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
          groundingMetadata?: { groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> };
          finishReason?: string;
        }>;
      };
      try {
        chunk = JSON.parse(json);
      } catch {
        continue;
      }
      const cand = chunk.candidates?.[0];
      for (const part of cand?.content?.parts ?? []) {
        if (part.text) {
          yield { type: 'text', delta: part.text };
        }
      }
      // Sources typically arrive once near stream end.
      if (cand?.groundingMetadata && sources.length === 0) {
        for (const g of cand.groundingMetadata.groundingChunks ?? []) {
          if (g.web?.uri) {
            sources.push({
              title: g.web.title ?? hostOf(g.web.uri),
              site: hostOf(g.web.uri),
              url: g.web.uri,
            });
          }
        }
      }
    }
  }

  if (sources.length > 0) yield { type: 'sources', sources: dedupe(sources).slice(0, 6) };
}

/**
 * Stream a grounded assistant turn. Yields text deltas, then one `sources`.
 *
 * Three provider failure modes have to be survived here, because Discovery chat
 * is the feature a cook judges the whole product by:
 *
 *  1. the routed model id is retired — Google answers 404 "no longer available
 *     to new users" for keys minted after the retirement, which is what made
 *     every chat turn dead. Walk the configured fallback chain instead.
 *  2. Google Search grounding is not enabled for the key — the provider answers
 *     429/400 for a tool-bearing request while plain generation succeeds.
 *     Retry the SAME model ungrounded so the cook still gets an answer, just
 *     without citation cards.
 *  3. the provider is genuinely down — throw a GeminiProviderError whose
 *     message is safe to render in the chat bubble.
 *
 * Retries only happen before the first delta is emitted, so an answer is never
 * restarted or duplicated mid-stream.
 */
export async function* streamChat(opts: StreamChatOptions): AsyncGenerator<StreamEvent> {
  const models = opts.model ? [opts.model] : routeModelChain('discovery_chat');
  const systemPrompt = opts.systemPromptSuffix
    ? `${opts.systemPrompt ?? DISCOVERY_SYSTEM_PROMPT}\n\n${opts.systemPromptSuffix}`
    : opts.systemPrompt ?? DISCOVERY_SYSTEM_PROMPT;
  const requestBody = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: opts.contents.map((t) => ({ role: t.role, parts: [{ text: t.content }] })),
  };
  let lastError: GeminiProviderError | null = null;

  for (const model of models) {
    // Grounded first (citations are part of the contract), then plain.
    for (const grounded of [true, false]) {
      let res: Response;
      try {
        res = await fetch(`${BASE}/models/${model}:streamGenerateContent?alt=sse`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
          body: JSON.stringify(grounded ? { ...requestBody, tools: [{ google_search: {} }] } : requestBody),
        });
      } catch (e) {
        // A transport failure is not per-model: say so once instead of
        // re-timing-out down the whole chain.
        throw new GeminiProviderError(
          "Choply couldn't reach the AI service. Check your connection and try again.",
          undefined,
          model,
          e instanceof Error ? e.message : String(e),
        );
      }

      if (!res.ok || !res.body) {
        const detail = await providerDetail(res);
        lastError = providerFailure(res.status, detail, model);
        if (res.status === 404) break; // retired model: a plain retry won't help
        if (res.status === 401 || res.status === 403) break; // bad key: ditto
        continue; // try the same model without the search tool
      }

      let sawText = false;
      let sawSources = false;
      for await (const evt of readGroundingStream(res.body)) {
        if (evt.type === 'text') sawText = true;
        else if (evt.type === 'sources') sawSources = true;
        yield evt;
      }
      if (sawText || sawSources) return;
      lastError = new GeminiProviderError(
        'Choply got an empty answer from the AI service. Please try that again.',
        200,
        model,
      );
    }
  }

  throw lastError ?? new GeminiProviderError('The AI service is unavailable right now. Please try again.');
}

export interface RecipeProposalDraft {
  title: string;
  summary?: string;
  servings?: number;
  ingredients: Array<{ name: string; quantity?: number; unit?: string }>;
  steps: Array<{ position: number; text: string }>;
}

/** Constrained JSON call used to materialise a Proposal after a grounded answer. */

/**
 * Run a JSON-mode generation across the routed model chain (docs/09 §1):
 * primary first, then the configured fallbacks on provider-level failures
 * (429/5xx/network). Each entry is a full request — no mid-stream switching.
 * Returns the first successful parsed body; throws the LAST error when the
 * whole chain fails so callers keep their existing error handling.
 */
export async function generateJsonAcrossChain(
  apiKey: string,
  body: Record<string, unknown>,
  task: Parameters<typeof routeModelChain>[0],
): Promise<unknown> {
  const chain = routeModelChain(task);
  let lastError: unknown = new Error('empty model chain');
  for (const model of chain) {
    try {
      const res = await fetch(`${BASE}/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`gemini ${model} ${res.status}`);
      return await res.json();
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

export async function generateRecipeProposal(apiKey: string, userAsk: string): Promise<RecipeProposalDraft> {
  const out = (await generateJsonAcrossChain(apiKey, {
      systemInstruction: {
        parts: [{
          text: 'Convert the conversation into ONE concrete, cookable recipe. Respond ONLY with JSON matching: {"title":string,"summary":string,"servings":number,"ingredients":[{"name":string,"quantity":number|null,"unit":string|null}],"steps":[{"position":number,"text":string}]}. Quantities numeric where possible.',
        }],
      },
      contents: [{ role: 'user', parts: [{ text: userAsk.slice(0, 4000) }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
  }, 'discovery_chat')) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = out.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('empty proposal response');
  return JSON.parse(text) as RecipeProposalDraft;
}

/**
 * Faithful extraction from a pasted recipe — no invention.
 *
 * The discovery proposal above is allowed to be creative (it is answering an
 * idea). When the cook pastes a recipe they already have, the only useful
 * behaviour is transcription: every ingredient and quantity that is written
 * down, and nothing that is not. Inventing a missing quantity here would put
 * a wrong number into a recipe the cook is about to cook.
 */
export async function extractRecipeFromText(apiKey: string, text: string): Promise<RecipeProposalDraft> {
  const out = (await generateJsonAcrossChain(apiKey, {
    systemInstruction: {
      parts: [{
        text: `Extract the recipe that is written in the user's text. Respond ONLY with JSON matching: {"title":string,"summary":string,"servings":number|null,"ingredients":[{"name":string,"quantity":number|null,"unit":string|null}],"steps":[{"position":number,"text":string}]}.
Rules:
- Copy the ingredient names and quantities EXACTLY as written. Never invent, convert or complete an ingredient.
- If no quantity is written for an ingredient, use null.
- Keep the cook's own units (tsp, tbsp, cup, katori, grams) — do not convert.
- Steps are the written instructions in order. If the text has no steps, return an empty steps array.
- Title: use the written title, or the first line if it names the dish. Never embellish it.
- The text may be in any language; keep the original wording.`,
      }],
    },
    contents: [{ role: 'user', parts: [{ text: text.slice(0, 6000) }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
  }, 'discovery_chat')) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const body = out.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!body) throw new Error('empty extraction response');
  return JSON.parse(body) as RecipeProposalDraft;
}


/** FR-1.6 — structure a voice-note transcript into an editable recipe DRAFT.
 *  Deliberately returns a draft rather than persisting: the PRD requires the
 *  cook to review and correct before the recipe is filed, and the previous
 *  flow enqueued extraction blind and told the user "queued". */
export async function structureTranscript(
  apiKey: string,
  transcript: string,
  opts: { language?: string } = {},
): Promise<RecipeProposalDraft & { prepMinutes?: number | null; cookMinutes?: number | null; cuisine?: string | null }> {
  const res = await fetch(`${BASE}/models/${DISCOVERY_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{
          text: `You convert a spoken recipe dictated in ${opts.language || 'English'} (which may be code-mixed, e.g. Hinglish) into ONE structured recipe.
Rules:
- Extract ONLY what was actually dictated. Never invent ingredients, quantities or steps that were not spoken.
- If a quantity was genuinely not stated, use null rather than guessing.
- Preserve the cook's own units and words (katori, tbsp, "medium flame") — do not convert.
- Steps must be cookable instructions in the order spoken, numbered from 1.
- If the transcript is not a recipe at all, return {"isRecipe":false,"title":"","ingredients":[],"steps":[]}.
Respond ONLY with JSON matching:
{"isRecipe":boolean,"title":string,"summary":string,"servings":number|null,"prepMinutes":number|null,"cookMinutes":number|null,"cuisine":string|null,"ingredients":[{"name":string,"quantity":number|null,"unit":string|null}],"steps":[{"position":number,"text":string}]}`,
        }],
      },
      contents: [{ role: 'user', parts: [{ text: transcript.slice(0, 8000) }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
    }),
  });
  if (!res.ok) throw new Error(`gemini structure ${res.status}`);
  const out = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = out.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('empty structuring response');
  return JSON.parse(text) as RecipeProposalDraft & { prepMinutes?: number | null; cookMinutes?: number | null; cuisine?: string | null };
}

/** CONTEXT §Discovery Chat variants: rewrite a proposal draft under the
 *  user's instruction ("make it vegan", "halve it") in one constrained pass. */
export async function generateVariantDraft(
  apiKey: string,
  instruction: string,
  parentDraft: Record<string, unknown>,
): Promise<RecipeProposalDraft> {
  const res = await fetch(`${BASE}/models/${DISCOVERY_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{
          text: 'Apply the requested variation to this recipe. Respond ONLY with JSON matching: {"title":string,"summary":string,"servings":number,"ingredients":[{"name":string,"quantity":number|null,"unit":string|null}],"steps":[{"position":number,"text":string}]}. Keep the recipe cookable; never invent unavailable ingredients.',
        }],
      },
      contents: [
        { role: 'user', parts: [{ text: `RECIPE:\n${JSON.stringify(parentDraft).slice(0, 6000)}` }] },
        { role: 'user', parts: [{ text: `VARIATION: ${instruction.slice(0, 500)}` }] },
      ],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
    }),
  });
  if (!res.ok) throw new Error(`gemini variant ${res.status}`);
  const out = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = out.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('empty variant response');
  return JSON.parse(text) as RecipeProposalDraft;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url.slice(0, 40);
  }
}

function dedupe(list: GroundedSource[]): GroundedSource[] {
  const seen = new Set<string>();
  return list.filter((s) => (seen.has(s.url) ? false : (seen.add(s.url), true)));
}

/** One-shot text generation — Cooking Partner type-instead-of-speak loop. */
export async function generatePartnerReply(
  apiKey: string,
  opts: { history: Array<{ role: 'user' | 'assistant'; text: string }>; userText: string; taskContext: string; language: string },
): Promise<string> {
  const res = await fetch(`${BASE}/models/${DISCOVERY_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{
          text:
            'You are Choply, a Cooking Partner guiding a recipe in real time. ONE instruction at a time, at most two short sentences, numbers spoken, no markdown or lists — output is shown as live subtitles. Match the user language (' +
            opts.language +
            '), including Hinglish. Current task state:\n' +
            opts.taskContext,
        }],
      },
      contents: [
        ...opts.history.slice(-8).map((t) => ({ role: t.role, parts: [{ text: t.text.slice(0, 500) }] })),
        { role: 'user', parts: [{ text: opts.userText.slice(0, 1000) }] },
      ],
      generationConfig: { temperature: 0.4, maxOutputTokens: 120 },
    }),
  });
  if (!res.ok) throw new Error(`gemini partner reply ${res.status}`);
  const out = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = out.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('empty partner reply');
  return text.trim();
}

export interface FrameVerdict {
  onPath: boolean;
  confidence: number;
  observation: string;
}

export interface NextStepGuess {
  guess: string;
  confidence: number;
  reasoning: string;
  /** True when the model wants explicit confirmation before guiding. */
  askFirst: boolean;
}

/**
 * FR-3.6 own-recipe next-step intelligence: when cooking a user-authored or
 * freeform recipe, infer what the cook should do next from the ingredients
 * present and what they've already done. Low confidence ⇒ ask-first.
 */
export async function inferNextStep(
  apiKey: string,
  opts: { ingredients: string[]; completedSteps: string[]; userNote?: string; language: string },
): Promise<NextStepGuess> {
  const res = await fetch(`${BASE}/models/${DISCOVERY_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{
          text:
            'You are Choply\'s culinary inference engine for freeform home cooking. Given the ingredients present and the steps already done, predict the single most likely next action. Respond ONLY with JSON: {"guess":string,"confidence":number,"reasoning":string,"askFirst":boolean}. guess = one short imperative instruction (≤2 sentences, spoken style). confidence 0-1; set askFirst=true below ~0.6 so the partner confirms before guiding. Never invent ingredients that are not listed.',
        }],
      },
      contents: [{
        role: 'user',
        parts: [{
          text: `INGREDIENTS PRESENT:\n${opts.ingredients.slice(0, 60).join('\n') || '(none listed)'}\n\nALREADY DONE:\n${opts.completedSteps.slice(-12).join('\n') || '(nothing yet)'}\n${opts.userNote ? `\nCOOK SAYS: ${opts.userNote}` : ''}\n\nLANGUAGE: ${opts.language}`,
        }],
      }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
    }),
  });
  if (!res.ok) throw new Error(`gemini next-step ${res.status}`);
  const out = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = out.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('empty next-step guess');
  const parsed = JSON.parse(text) as Partial<NextStepGuess>;
  return {
    guess: String(parsed.guess ?? '').slice(0, 300),
    confidence: Number.isFinite(parsed.confidence) ? Math.min(1, Math.max(0, Number(parsed.confidence))) : 0.5,
    reasoning: String(parsed.reasoning ?? '').slice(0, 300),
    askFirst: Boolean(parsed.askFirst),
  };
}

/**
 * FR-3.4 vision path-check (degraded client-driven mode): compare one camera
 * frame against the current step's expectedState. The frame is sent to Gemini
 * for THIS call only and never persisted (FR-3.13 process-only).
 */
export async function checkFrame(
  apiKey: string,
  opts: { frameBase64: string; stepLabel: string; expectedState: string | null; referenceTimestampS?: number | null; sourceUrl?: string | null },
): Promise<FrameVerdict> {
  // Build the reference-video comparison hint (plain-requirement #3). When
  // a recipe was imported from a video we have the second in the source
  // video where this step starts. We pass that as context to the model so
  // the comparison becomes "user's frame vs. expected state vs. what the
  // source video looked like at this step". The model does not fetch the
  // video — it uses this as a temporal anchor for reasoning.
  const refHint = (opts.referenceTimestampS != null && Number.isFinite(opts.referenceTimestampS))
    ? `\nReference video context: this step starts at ${opts.referenceTimestampS.toFixed(0)}s in the source video${opts.sourceUrl ? ` (${opts.sourceUrl})` : ''}. The cook's frame should resemble what the source looked like around that time.`
    : '';

  const res = await fetch(`${BASE}/models/${DISCOVERY_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{
          text:
            'You are Choply\'s vision path-checker. Compare the cooktop frame against the expected state of the current cooking step. Respond ONLY with JSON: {"onPath":boolean,"confidence":number,"observation":string}. observation ≤ 12 words, kind and specific ("onions browning too fast"). If lighting is too poor to judge, set onPath=true with confidence 0.3 and say so.',
        }],
      },
      contents: [{
        role: 'user',
        parts: [
          { text: `Current step: ${opts.stepLabel}\nExpected state: ${opts.expectedState ?? '(not specified — judge plausibility)'}${refHint}` },
          { inlineData: { mimeType: 'image/jpeg', data: opts.frameBase64 } },
        ],
      }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
    }),
  });
  if (!res.ok) throw new Error(`gemini frame check ${res.status}`);
  const out = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = out.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('empty frame verdict');
  const parsed = JSON.parse(text) as FrameVerdict;
  return {
    onPath: Boolean(parsed.onPath),
    confidence: Number.isFinite(parsed.confidence) ? Math.min(1, Math.max(0, parsed.confidence)) : 0.5,
    observation: String(parsed.observation ?? '').slice(0, 200),
  };
}
