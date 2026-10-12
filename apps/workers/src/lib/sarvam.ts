// Sarvam AI clients — Saarika STT (Indic, code-mixed Hinglish) + Bulbul TTS.
// Thin fetch wrappers; enabled when SARVAM_API_KEY is set.
const API_BASE = 'https://api.sarvam.ai';

export interface SarvamTranscribeResult {
  transcript: string;
  language: string;
}

export async function transcribeAudio(audioBytes: Uint8Array): Promise<SarvamTranscribeResult> {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new Error('SARVAM_API_KEY not set');
  const form = new FormData();
  form.append('file', new Blob([audioBytes], { type: 'audio/webm' }), 'voice.webm');
  const res = await fetch(`${API_BASE}/v1/speech-to-text`, {
    method: 'POST',
    headers: { 'api-subscription-key': key },
    body: form,
  });
  if (!res.ok) throw new Error(`Sarvam STT ${res.status}`);
  const data = (await res.json()) as { transcript: string; language: string };
  return { transcript: data.transcript, language: data.language };
}

export async function synthesizeSpeech(text: string, language = 'hi-IN'): Promise<Uint8Array> {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new Error('SARVAM_API_KEY not set');
  const res = await fetch(`${API_BASE}/v1/text-to-speech`, {
    method: 'POST',
    headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, language, model: 'bulbul:v1' }),
  });
  if (!res.ok) throw new Error(`Sarvam TTS ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
