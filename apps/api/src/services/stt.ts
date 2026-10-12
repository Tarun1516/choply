// Speech-to-text for voice-note ingestion (FR-1.6). Sarvam Saarika handles the
// Indic + code-mixed Hinglish path; Deepgram slots in as the EN fallback
// provider behind the same interface when SARVAM_API_KEY quality gates demand.
// Lives in the API worker because MEDIA_BUCKET (audio retention) binds there.
const SARVAM_BASE = 'https://api.sarvam.ai';

export interface TranscribeResult {
  transcript: string;
  language: string;
}

export async function transcribeAudio(audio: Uint8Array, apiKey: string): Promise<TranscribeResult> {
  const form = new FormData();
  form.append('file', new Blob([audio.buffer as ArrayBuffer], { type: 'audio/webm' }), 'voice.webm');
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
