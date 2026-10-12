// Partner talkback (FR-3.2 + FR-9.2): speak every subtitle aloud in the
// session language so the cook hears Choply from the phone speaker.
//
import { storageGet, storageSet } from './storage';
//
// Design:
//   - Client-side OS TTS (expo-speech) is the GUARANTEED talkback path. It
//     works in degraded REST mode, offline, without server keys, and covers
//     all 16 launch locales via the BCP-47 map below. Gemini Live native
//     audio (when the LiveKit room is live) is a progressive enhancement —
//     this module is what makes "talkback for all languages" actually true.
//   - Guarded dynamic import (`as string` trick, same as expo-camera/livekit)
//     so Expo Go, web, and vitest never crash when the native module is
//     absent — speech just becomes a no-op and subtitles remain.
//   - Barge-in semantics: each new line stops the previous one so guidance
//     never queues up behind a stale instruction.
export const TTS_LANG_MAP: Record<string, string> = {
  en: 'en-US',
  hi: 'hi-IN',
  ta: 'ta-IN',
  te: 'te-IN',
  bn: 'bn-IN',
  mr: 'mr-IN',
  kn: 'kn-IN',
  ml: 'ml-IN',
  gu: 'gu-IN',
  pa: 'pa-IN',
  ur: 'ur-PK',
  or: 'or-IN',
  sa: 'sa-IN',
  as: 'as-IN',
  doi: 'doi-IN',
  ks: 'ks-IN',
  kok: 'kok-IN',
  mai: 'mai-IN',
  mni: 'mni-IN',
  ne: 'ne-NP',
  sat: 'sat-IN',
  sd: 'sd-PK',
  brx: 'brx-IN',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  pt: 'pt-BR',
  ar: 'ar-SA',
  ja: 'ja-JP',
  zh: 'zh-CN',
  ru: 'ru-RU',
  ko: 'ko-KR',
  id: 'id-ID',
  tr: 'tr-TR',
  vi: 'vi-VN',
  it: 'it-IT',
};

/** Map any BCP-47-ish session language (`ta`, `ta-IN`, `ta_IN`) → OS TTS tag. */
export function ttsLangTag(language: string): string {
  const base = (language || 'en').split(/[-_]/)[0]!.toLowerCase();
  return TTS_LANG_MAP[base] ?? 'en-US';
}

/** Strip subtitle chrome (markdown, excess whitespace) before speaking. */
export function sanitizeForSpeech(text: string): string {
  return text
    .replace(/[*_#>`~|]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

interface ExpoSpeechModule {
  speak?: (text: string, opts?: Record<string, unknown>) => void;
  stop?: () => void;
  isSpeakingAsync?: () => Promise<boolean>;
}

async function loadSpeech(): Promise<ExpoSpeechModule | null> {
  try {
    const mod = (await import('expo-speech' as string).catch(() => null)) as unknown as ExpoSpeechModule | null;
    if (!mod || typeof mod.speak !== 'function') return null;
    return mod;
  } catch {
    return null;
  }
}

/**
 * Speak one partner line aloud in the session language. No-op when
 * expo-speech is absent (Expo Go/web/tests) — subtitles remain the fallback.
 * Stops any in-flight utterance first (barge-in).
 */
export async function speakPartnerLine(text: string, language: string): Promise<boolean> {
  const clean = sanitizeForSpeech(text);
  if (!clean) return false;
  const mod = await loadSpeech();
  if (!mod) return false;
  const speak = mod.speak;
  if (typeof speak !== 'function') return false;
  try {
    try { await mod.stop?.(); } catch { /* nothing speaking — fine */ }
    speak.call(mod, clean, { language: ttsLangTag(language), rate: 1.0, pitch: 1.0 });
    return true;
  } catch {
    return false;
  }
}

/** Silence the partner immediately (session end, unmount, user mute). */
export async function stopPartnerVoice(): Promise<void> {
  try {
    const mod = await loadSpeech();
    await mod?.stop?.();
  } catch {
    /* no-op */
  }
}

// Voice-enabled preference — on by default, persisted per device.
const VOICE_STORE_KEY = 'choply.voiceEnabled';
let voiceEnabledCache: boolean | null = null;

export function getVoiceEnabledCached(): boolean {
  return voiceEnabledCache ?? true;
}

export async function getVoiceEnabled(): Promise<boolean> {
  if (voiceEnabledCache !== null) return voiceEnabledCache;
  const raw = await storageGet(VOICE_STORE_KEY).catch(() => null);
  voiceEnabledCache = raw === null || raw === undefined ? true : raw !== '0';
  return voiceEnabledCache;
}

export async function setVoiceEnabled(on: boolean): Promise<void> {
  voiceEnabledCache = on;
  await storageSet(VOICE_STORE_KEY, on ? '1' : '0').catch(() => undefined);
  if (!on) void stopPartnerVoice();
}
