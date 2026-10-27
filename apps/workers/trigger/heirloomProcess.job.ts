// NF2 "Grandma mode" pipeline (new_features.md): transcribe the recorded
// family cooking session (Sarvam STT) → structure it into a real recipe draft
// in the SPEAKER'S language (Flash-Lite) → park it 'ready' for the user to
// edit + confirm. The workers runtime has no R2 binding, so the audio bytes
// are fetched through the API's token-authenticated public streamer (the
// HMAC token travels in the payload; POST /heirlooms/:id/reprocess re-runs
// after an expired token — the durable row is never lost).
import { task } from '@trigger.dev/sdk/v3';
import { eq } from 'drizzle-orm';
import { heirloomRecordings } from '@choply/db';
import { db } from './_db';
import { generateJson, usageCostUsd, type TokenUsage } from '../src/lib/gemini';
import { transcribeAudio } from '../src/lib/sarvam';

const SYSTEM = `You are Choply, a food-only recipe structurer. The transcript is a home cook
describing a family recipe in their own words (possibly with handfuls, approximations and
side comments). Convert it into a REAL recipe draft. Preserve the speaker's own words for
ingredient and step names, in THEIR language — never translate. Keep their timings and
quantities, writing "approx." where they were vague. Respond ONLY with compact JSON:
{"title": string, "description": string, "servings": number|null,
 "ingredients": [{"name": string, "quantity": number|null, "unit": string|null}],
 "steps": [{"text": string, "timerSeconds": number|null}]}`;

interface HeirloomDraft {
  title: string;
  description: string;
  servings: number | null;
  ingredients: Array<{ name: string; quantity: number | null; unit: string | null }>;
  steps: Array<{ text: string; timerSeconds: number | null }>;
}

export const heirloomProcess = task({
  id: 'heirloom-process',
  machine: 'small-1x',
  retry: { maxAttempts: 2, minTimeoutInMs: 5_000, factor: 2 },
  run: async (payload: { recordingId: string; audioPath: string; token: string }) => {
    const d = db();
    const [row] = await d.select().from(heirloomRecordings).where(eq(heirloomRecordings.id, payload.recordingId));
    if (!row) throw new Error(`recording ${payload.recordingId} not found`);
    if (row.recipeId) return { skipped: 'already confirmed' as const };

    let costUsd = 0;
    try {
      // 1) Fetch the audio via the API's token-authenticated streamer.
      const base = process.env.API_BASE_URL ?? 'http://localhost:8787';
      const res = await fetch(`${base}${payload.audioPath}?token=${encodeURIComponent(payload.token)}`);
      if (!res.ok) throw new Error(`audio fetch failed ${res.status} (token expired? reprocess)`);
      const bytes = new Uint8Array(await res.arrayBuffer());

      // 2) Transcribe (Sarvam — 11 Indic languages).
      await d.update(heirloomRecordings).set({ status: 'transcribing', updatedAt: new Date() })
        .where(eq(heirloomRecordings.id, row.id));
      const stt = await transcribeAudio(bytes);
      if (!stt.transcript || stt.transcript.trim().length === 0) {
        throw new Error('empty transcript');
      }

      // 3) Structure into a recipe draft in the speaker's language.
      await d.update(heirloomRecordings).set({ status: 'structuring', updatedAt: new Date() })
        .where(eq(heirloomRecordings.id, row.id));
      const draft = await generateJson<HeirloomDraft>({
        prompt: `TRANSCRIPT (${row.language}):\n${stt.transcript.slice(0, 12_000)}\n\nStructure this into the recipe draft JSON.`,
        systemInstruction: SYSTEM,
        onUsage: (u: TokenUsage) => { costUsd += usageCostUsd(u); },
      });
      if (!draft?.ingredients || !draft?.steps) throw new Error('malformed draft');

      await d.update(heirloomRecordings).set({
        status: 'ready',
        transcript: stt.transcript,
        draft: draft as never,
        title: draft.title || row.title,
        errorMessage: null,
        updatedAt: new Date(),
      }).where(eq(heirloomRecordings.id, row.id));
      return { ok: true, costUsd: Number(costUsd.toFixed(6)), language: row.language };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await d.update(heirloomRecordings).set({
        status: 'failed',
        errorMessage: message.slice(0, 500),
        updatedAt: new Date(),
      }).where(eq(heirloomRecordings.id, row.id));
      throw e;
    }
  },
});
