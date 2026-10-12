// Talkback unit tests — pure mapping/sanitization only, no native module.
// speakPartnerLine itself degrades to false when expo-speech is absent, which
// is exactly what this environment asserts (no native TTS here).
import { describe, it, expect } from 'vitest';
import { ttsLangTag, sanitizeForSpeech, speakPartnerLine, TTS_LANG_MAP } from '../lib/speech';

describe('talkback TTS language map (FR-9.2 — all 36 locales)', () => {
  it('covers every launch locale', () => {
    for (const code of ['en','hi','ta','te','bn','mr','kn','ml','gu','pa','ur','or','sa','as','doi','ks','kok','mai','mni','ne','sat','sd','brx','es','fr','de','pt','ar','ja','zh','ru','ko','id','tr','vi','it']) {
      expect(TTS_LANG_MAP[code]).toBeTruthy();
    }
  });

  it('maps bare codes and BCP-47 tags to OS voices', () => {
    expect(ttsLangTag('ta')).toBe('ta-IN');
    expect(ttsLangTag('ta-IN')).toBe('ta-IN');
    expect(ttsLangTag('ta_IN')).toBe('ta-IN');
    expect(ttsLangTag('hi')).toBe('hi-IN');
    expect(ttsLangTag('pt')).toBe('pt-BR');
    expect(ttsLangTag('ar')).toBe('ar-SA');
    expect(ttsLangTag('ja')).toBe('ja-JP');
    expect(ttsLangTag('ur')).toBe('ur-PK');
    expect(ttsLangTag('zh')).toBe('zh-CN');
    expect(ttsLangTag('ru')).toBe('ru-RU');
    expect(ttsLangTag('ko')).toBe('ko-KR');
  });

  it('falls back to en-US for unknown locales (never crashes)', () => {
    expect(ttsLangTag('xx')).toBe('en-US');
    expect(ttsLangTag('')).toBe('en-US');
  });
});

describe('sanitizeForSpeech', () => {
  it('strips markdown and collapses whitespace', () => {
    expect(sanitizeForSpeech('**Step 1:** add *salt*  #yum')).toBe('Step 1: add salt yum');
  });

  it('returns empty for blank input', () => {
    expect(sanitizeForSpeech('   ')).toBe('');
  });
});

describe('speakPartnerLine without native module', () => {
  it('resolves false (graceful no-op) and never throws', async () => {
    await expect(speakPartnerLine('Vanakkam!', 'ta')).resolves.toBe(false);
    await expect(speakPartnerLine('   ', 'ta')).resolves.toBe(false);
  });
});
