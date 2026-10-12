// ElevenLabs Multilingual v3 — premium voice-pack TTS (docs/03 §3, PRD §8
// "Priority voice pack / premium TTS ₹79/mo"). Used only when the caller holds
// an ACTIVE `priority_voice` add-on purchase (billingService ledger) AND
// ELEVENLABS_API_KEY is configured; everything else stays on Sarvam Bulbul.
//
// API: POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}
//      ?output_format=mp3_44100_128   body { text, model_id, voice_settings }
const API_BASE = 'https://api.elevenlabs.io';
const MODEL_ID = 'eleven_multilingual_v3';
// Choply house voice for the premium pack. Overridable per deployment via
// ELEVENLABS_VOICE_ID so the dashboard voice can rotate without a code change.
const DEFAULT_VOICE_ID = '9BWtsMINqrJLrR2Cq0Oq'; // "Rachel" — ElevenLabs default sample voice

export interface ElevenLabsTtsResult {
  bytes: ArrayBuffer;
  contentType: string;
}

/** True when a premium synthesis is available on this request's context. */
export function elevenLabsConfigured(env: { ELEVENLABS_API_KEY?: string }): boolean {
  return Boolean(env.ELEVENLABS_API_KEY?.trim());
}

/**
 * Synthesize `text` with ElevenLabs v3. The caller MUST have already checked
 * entitlement (active priority_voice purchase) — this function only checks the
 * key. Throws on any provider error so the route can fall back / surface
 * PROVIDER_ERROR.
 */
export async function elevenLabsTts(
  apiKey: string,
  text: string,
  language = 'en',
): Promise<ElevenLabsTtsResult> {
  const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim() || DEFAULT_VOICE_ID;
  const res = await fetch(
    `${API_BASE}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    {
      method: 'POST',
      headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', 'Accept': 'audio/mpeg' },
      // `language` is accepted for signature parity with Sarvam; v3 is
      // multilingual and auto-detects, but we pass the hint where supported.
      body: JSON.stringify({
        text,
        model_id: MODEL_ID,
        language_code: language.split(/[-_]/)[0]?.toLowerCase(),
        voice_settings: { stability: 0.35, similarity_boost: 0.75 },
      }),
    },
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`elevenlabs tts ${res.status} ${detail.slice(0, 200)}`);
  }
  const ct = res.headers.get('Content-Type') ?? 'audio/mpeg';
  return { bytes: await res.arrayBuffer(), contentType: ct.includes('json') ? 'audio/mpeg' : ct };
}
