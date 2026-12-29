// Automatic safety check for plaintext community posts. "Could not check" is
// its own answer, so an outage never passes a post through unscreened.
import { routeModelChain } from '@uneats/ai';

export type Screening = 'safe' | 'unsafe' | 'unchecked';

const RULES = 'You are a content moderator for a cooking community. Respond ONLY with JSON {"unsafe": boolean}. Unsafe = sexual, hateful, dangerous, or spam content.';

export async function screenText(apiKey: string, text: string, fetcher: typeof fetch = fetch): Promise<Screening> {
  if (!text.trim()) return 'safe';
  for (const model of routeModelChain('moderation')) {
    try {
      const res = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: RULES }] },
          contents: [{ role: 'user', parts: [{ text: text.slice(0, 2000) }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0 },
        }),
      });
      if (!res.ok) continue;
      const out = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const unsafe = (JSON.parse(out.candidates?.[0]?.content?.parts?.[0]?.text ?? 'null') as { unsafe?: unknown } | null)?.unsafe;
      if (typeof unsafe === 'boolean') return unsafe ? 'unsafe' : 'safe';
    } catch {
      /* try the next model */
    }
  }
  return 'unchecked';
}
