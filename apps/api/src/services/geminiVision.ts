// Gemini vision path-check wrapper (FR-3.4). Mirrors the worker-side
// implementation in apps/workers/src/lib/gemini.ts so the API route
// (POST /v1/me/partner/frame-check) can call the same shape without dragging
// in the worker-only modules (@trigger.dev, undici BodyInit, etc.).
//
// We re-implement against the public Google AI REST surface so the API stays
// a thin client: any logic change made in the worker must be reflected here
// (or, in M6 hardening, this module replaces the worker copy entirely).

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const MODEL = process.env.GEMINI_EXTRACT_MODEL ?? 'gemini-3-flash';

export interface FrameVerdict {
  onPath: boolean;
  confidence: number;
  observation: string;
}

interface RawVerdict {
  onPath?: boolean;
  confidence?: number;
  observation?: string;
}

async function geminiFetch(path: string, body: unknown): Promise<unknown> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY not set');
  const res = await fetch(`${API_BASE}${path}?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
  return (await res.json()) as unknown;
}

const SYSTEM_PROMPT =
  "You are Choply's vision path-checker. Compare the cooktop frame against the step's expected state. " +
  'Respond ONLY with JSON {"onPath":boolean,"confidence":number,"observation":string}; ' +
  'observation <=12 words, kind and specific. ' +
  "If lighting is too poor to judge return onPath=true, confidence 0.3, say lighting is poor.";

/** FR-3.4 — single-frame vision check. Returns onPath + confidence + observation. */
export async function analyzeFrame(opts: {
  frameBase64: string;
  stepLabel: string;
  expectedState: string | null;
}): Promise<FrameVerdict> {
  const out = await geminiFetch(`/models/${MODEL}:generateContent`, {
    contents: [
      {
        role: 'user',
        parts: [
          { text: `Current step: ${opts.stepLabel}\nExpected state: ${opts.expectedState ?? '(unspecified — judge plausibility)'}` },
          { inlineData: { mimeType: 'image/jpeg', data: opts.frameBase64.replace(/^data:image\/\w+;base64,/, '') } },
        ],
      },
    ],
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
  });
  const text = (out as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })
    .candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned no candidates');
  const parsed = JSON.parse(text) as RawVerdict;
  return normalize(parsed);
}

/** Alias for callers that prefer "check" over "analyze" (F3 + M6 spec). */
export async function checkFrame(opts: {
  frameBase64: string;
  stepLabel: string;
  expectedState: string | null;
}): Promise<FrameVerdict> {
  return analyzeFrame(opts);
}

function normalize(v: RawVerdict): FrameVerdict {
  const onPath = Boolean(v.onPath);
  const rawConfidence = Number(v.confidence);
  const confidence = Number.isFinite(rawConfidence)
    ? Math.min(1, Math.max(0, rawConfidence))
    : 0.5;
  const observation = String(v.observation ?? '').slice(0, 200);
  return { onPath, confidence, observation };
}
