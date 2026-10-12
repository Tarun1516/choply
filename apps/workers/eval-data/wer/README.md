# WER eval data (per-language Indic STT launch gates, PRD §13)

Samples live here: `eval-data/wer/{lang}/*.json` (one utterance per file).

## Languages

`hi` `ta` `te` `bn` `mr` `kn` `ml` `gu` `pa` `hinglish`

## Sample schema (`*.json` per utterance)

```json
{
  "id": "hi-001",
  "language": "hi",
  "reference": "दो कप बासमती चावल आधे घंटे के लिए भिगो दें",
  "audio": "data:audio/webm;base64,GkXfo59ChoEBQ...",
  "durationS": 8.5,
  "source": "device-farm batch 2026-09-01"
}
```

| field | required | meaning |
|---|---|---|
| `reference` | yes | Gold transcript (what was actually said). |
| `audio` | yes | One of: `data:audio/...;base64,...` data-URL, raw base64 blob, **or** a relative path to an audio file next to the JSON (e.g. `"audio": "./hi-001.webm"`). Paths resolve relative to the sample file. |
| `id` | no | Stable utterance id (defaults to filename). |
| `language` | no | BCP-47 / short code (defaults to the directory name). |
| `durationS` | no | Clip length in seconds (metadata only). |
| `source` | no | Batch / provenance note. |

## Worked example

See [`hi/example.schema.json`](./hi/example.schema.json) — it documents the
schema with an **empty audio placeholder** and is **excluded from scoring**
(files named `*.example.json` / `*.schema.json` never count as samples).

## Current state

**Sample sets are EMPTY on purpose** (no committed audio yet — 100 Indic STT
samples per language are a QA device-farm job, docs/14 V-5). With no samples
(or no `SARVAM_API_KEY`), the harness marks every language
`skipped: no key/samples` and **never fakes a pass**. The PRD WER gate
(`WER ≤ 0.25`) is asserted only when real samples were actually transcribed.

## Running

```sh
# Full suite (skips cleanly without key/samples):
pnpm --filter @choply/workers test -- src/lib/__tests__/wer.eval.ts

# Dedicated entry:
pnpm --filter @choply/workers eval:wer

# Live run (needs key + samples):
SARVAM_API_KEY=... pnpm --filter @choply/workers eval:wer
```
