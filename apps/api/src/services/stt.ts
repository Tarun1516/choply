// Speech-to-text for voice-note ingestion (FR-1.6). Sarvam Saarika handles the
// Indic + code-mixed Hinglish path; Deepgram slots in as the EN fallback
// provider behind the same interface (docs/09 §1 STT chain). Lives in the API
// worker because MEDIA_BUCKET (audio retention) binds there.
const SARVAM_BASE = 'https://api.sarvam.ai';
const DEEPGRAM_BASE = 'https://api.deepgram.com/v1/listen';

export interface TranscribeResult {
  transcript: string;
  language: string;
}

export async function transcribeAudio(
  audio: Uint8Array,
  apiKey: string,
  opts?: { deepgramKey?: string; mimeType?: string },
): Promise<TranscribeResult> {
  try {
    return await transcribeWithSarvam(audio, apiKey, opts?.mimeType);
  } catch (e) {
    // Fallback rung (docs/09 §1): English audio retries on Deepgram when a
    // key is configured. Sarvam outages or empty transcripts must not kill a
    // voice note that Deepgram can read. Without a Deepgram key the original
    // error propagates — fail closed, never fabricate a transcript.
    const deepgramKey = opts?.deepgramKey;
    if (!deepgramKey) throw e;
    console.warn('[stt] sarvam failed, falling back to deepgram:', e instanceof Error ? e.message : e);
    return transcribeWithDeepgram(audio, deepgramKey, opts?.mimeType);
  }
}

async function transcribeWithSarvam(audio: Uint8Array, apiKey: string, mimeType?: string): Promise<TranscribeResult> {
  const form = new FormData();
  form.append('file', new Blob([audio.buffer as ArrayBuffer], { type: mimeType ?? 'audio/webm' }), 'voice.webm');
  form.append('model', 'saarika:v1');

  const res = await fetch(`${SARVAM_BASE}/v1/speech-to-text`, {
    method: 'POST',
    headers: { 'api-subscription-key': apiKey },
    body: form,
  });
  if (!res.ok) throw new Error(`sarvam stt ${res.status}`);
  const data = (await res.json()) as { transcript?: string; language_code?: string };
  const transcript = data.transcript?.trim() ?? '';
  if (!transcript) throw new Error('empty transcript');
  return { transcript, language: data.language_code ?? 'unknown' };
}

/** English fallback rung: Deepgram Nova-3, language pinned to en. */
async function transcribeWithDeepgram(audio: Uint8Array, apiKey: string, mimeType?: string): Promise<TranscribeResult> {
  const params = new URLSearchParams({ model: 'nova-3', language: 'en', smart_format: 'true' });
  const res = await fetch(`${DEEPGRAM_BASE}?${params.toString()}`, {
    method: 'POST',
    headers: {
      Authorization: `Token ${apiKey}`,
      'Content-Type': mimeType ?? 'audio/webm',
    },
    body: new Uint8Array(audio),
  });
  if (!res.ok) throw new Error(`deepgram stt ${res.status}`);
  const data = (await res.json()) as {
    results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> };
  };
  const transcript = data.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? '';
  if (!transcript) throw new Error('empty transcript');
  return { transcript, language: 'en' };
}
