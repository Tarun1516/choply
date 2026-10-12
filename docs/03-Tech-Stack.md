# Choply — Complete Tech Stack

> Every choice has: decision · rationale · alternatives considered · cost · sources. Research current as of July 2026. Read this before writing any code.

---

## 0. Stack-at-a-glance

| Layer | Choice |
|---|---|
| Mobile app | **React Native + Expo SDK 57+ (managed, dev builds) · TypeScript strict** |
| App framework | Expo Router (file-based), React Native New Architecture |
| Local data / offline | **PowerSync** (Postgres→SQLite sync) + TanStack Query |
| Share-into-app | **expo-share-intent** (prod-proven) / `expo-sharing` when stable |
| Live AI (Cooking Partner) | **Gemini Live API** (native audio + 1 FPS video) — primary; **OpenAI Realtime API** — fallback |
| Live transport | **LiveKit** (RN SDK + LiveKit Agents server) |
| Backend API | **Hono** (TypeScript, edge-first) behind Supabase |
| Database / Auth / Realtime / Storage | **Supabase Pro** (Postgres 16, RLS, Realtime, Auth, Storage) |
| Vector memory | **pgvector** inside Supabase (HNSW) |
| Background jobs | **Trigger.dev** (long AI pipelines) + **BullMQ + Upstash Redis** (fan-out, notifications) |
| Agent orchestration | **Mastra** (TS agent framework) + Vercel AI SDK primitives; tools exposed as **MCP servers** |
| Structuring/extraction LLM | **Gemini 2.5/3.x Flash** (video understanding direct → schema.org/Recipe) |
| STT (async) | **Sarvam Saarika** (Indic), Deepgram Nova-3 / gpt-4o-transcribe (English) |
| TTS (async/premium) | **Sarvam Bulbul v3** (Indic), ElevenLabs v3 (premium voice pack) |
| Media storage | **Cloudflare R2** (zero egress) |
| Push | Expo Push (FCM/APNs) + local scheduled notifications |
| Subscriptions | **RevenueCat** (stores) + **Razorpay** (UPI/cards/web, Team/Enterprise invoicing) |
| E2E encryption | **libsodium** via react-native-libsodium (XChaCha20-Poly1305 envelope + Curve25519 sharing boxes) |
| Observability | Sentry, PostHog (product analytics), OpenTelemetry on workers |
| Monorepo | **Turborepo + pnpm** |
| CI/CD | GitHub Actions + EAS Build/Submit/Update |

---

## 1. Mobile Framework

**Decision: React Native + Expo (SDK 57+), TypeScript strict, Expo Router.**

- **Why:** AI-heavy consumer app — RN has the densest AI SDK ecosystem (Vercel AI SDK RN support, LiveKit/Stream RN SDKs), the best AI-codegen output quality (Cursor/Claude Code train heavily on RN+TS), OTA updates via EAS Update (critical for fast iteration on AI prompts/logic without store review), and one codebase for iOS+Android. [CasaInnov comparison](https://casainnov.com/blog/evaluating-react-native-vs-flutter-vs-native-for-ai-mobile-2026)
- **Alternatives:** Flutter (better raw UI fidelity, but Dart AI SDKs are community-maintained at the edges); native (2× cost, rejected for a startup scope).
- **Key Expo capabilities relied upon:**
  - **Share-into-app (F1):** `expo-sharing` config plugin (SDK 57, experimental) adds the iOS Share Extension target + Android `ACTION_SEND` filters, handled via `+native-intent.ts` and `useIncomingShare()`. Because it's experimental, default to the battle-tested [`achorein/expo-share-intent`](https://github.com/achorein/expo-share-intent/). Instagram shares arrive as **URLs (text/plain)** — `supportsWebUrl` covers them. [Expo docs](https://docs.expo.dev/versions/latest/sdk/sharing/)
  - **Camera frames (F3):** `expo-camera` `takePictureAsync` on a 1 FPS interval; upgrade path = VisionCamera frame processors via dev build.
  - **Audio:** LiveKit RN SDK for the realtime loop (PCM/WebRTC handled natively); `expo-audio` for voice-note recording.
  - **Background:** `expo-background-task`, `expo-notifications` (local scheduled meal reminders + push), `expo-keep-awake` during Partner sessions, iOS background audio mode + Android foreground-service notification for locked-screen cooking (FR-3.12).
  - **EAS pricing:** Starter free; Production $45/mo build credits; usage-based beyond. [expo.dev/pricing](https://expo.dev/pricing)
- **react-native-webrtc** is maintained (v124.0.8, July 2026) if raw WebRTC is ever needed; LiveKit RN SDK is the simpler path. [releases](https://github.com/react-native-webrtc/react-native-webrtc/releases/tag/124.0.8)

---

## 2. Live AI — Cooking Partner engine (the core bet)

**Decision: Gemini Live API primary, OpenAI Realtime API fallback, transported over LiveKit.**

### 2.1 Gemini Live API (primary)
- Native speech-to-speech (no ASR→LLM→TTS pipeline), PCM 16kHz in / 24kHz out; **native camera input — JPEG frames up to 1 FPS inside the same session** (the key differentiator); barge-in; function calling + Google Search grounding in-session; proactive audio; 70 languages incl. Hindi/Tamil/Telugu. [docs](https://ai.google.dev/gemini-api/docs/live-api)
- **Critical limits:** without context-window compression, audio-only sessions cap ~15 min, audio+video ~2 min; each WebSocket ~10 min. **Engineering requirements (non-negotiable, FR-3.10):** sliding-window context compression + session-resumption tokens (valid 2h) + `GoAway` handling + ephemeral tokens for mobile clients. [session management](https://ai.google.dev/gemini-api/docs/live-api/session-management)
- **Pricing:** 2.5 Flash Native Audio: text-in $0.50/1M, **audio/video-in $3.00/1M**, text-out $2.00/1M, **audio-out $12.00/1M** ≈ **$0.005/min heard, $0.018/min spoken**. [pricing](https://ai.google.dev/gemini-api/docs/pricing), [Ry Walker research](https://rywalker.com/research/gemini-live-api)

### 2.2 OpenAI Realtime API (fallback / alternate voice persona)
- gpt-realtime-2.1: native speech-to-speech, barge-in, function calling, MCP support, SIP telephony; **no continuous camera streaming** (frames injected manually as images). Audio-in $32/1M, audio-out $64/1M (mini: $10/$20) ≈ **$0.019/min heard, $0.077/min spoken** — 3–4× Gemini. [OpenAI](https://openai.com/index/introducing-gpt-realtime), [pricing guide](https://www.layer3labs.io/guides/openai-realtime-api-pricing)

### 2.3 Cost model per 10-min Partner session (10 min user audio in, 4 min AI speech out)

| Config | Cost |
|---|---|
| Gemini Live audio-only | **~$0.12–0.14** |
| + camera @1 FPS (600 frames × 258 tok) | +$0.16–0.47 |
| OpenAI realtime (audio only) | ~$0.50 (mini ~$0.16) |
| Async vision diff passes (Gemini 2.5 Flash, 20 passes) | +~$0.14 |

→ **Budget $0.30–0.75 per vision session, $0.12–0.15 audio-only.** At ₹699/mo AI Pro+ (1,000 min), gross margin holds even at heavy usage; enforce plan minute caps + per-session ceilings. Video understanding is *not* the cost driver — the audio stream is. [token math](https://ai.google.dev/gemini-api/docs/video-understanding)

### 2.4 Transport & orchestration
- **LiveKit Agents** (server, Python or Node) + LiveKit RN SDK (client): production-proven WebRTC transport, plugins for Gemini Live & OpenAI Realtime, scales to millions of concurrent sessions. [LiveKit Agents](https://github.com/livekit/agents/pull/3420), [production guide](https://www.agentlist.top/en/articles/voice-agent-production-guide/)
- Alternative: Pipecat (Daily) — best docs for Gemini Live; acceptable swap. Vocode is dormant — do not use.

---

## 3. STT / TTS (async paths + Indic)

| Use | Choice | Why / cost |
|---|---|---|
| Voice notes → recipe (F1), Indic STT | **Sarvam Saarika** — ₹30/hr (~$0.35), 11 Indian languages, code-mixed Hinglish strength | Purpose-built for Indic; ~8× cheaper than ElevenLabs-class equivalents. [sarvam.ai/api-pricing](https://www.sarvam.ai/api-pricing) |
| English-heavy async STT (video transcription fallback) | Deepgram Nova-3 $0.0048/min streaming or OpenAI gpt-4o-mini-transcribe ~$0.003/min | [Deepgram](https://dirr.ai/deepgram-pricing), [OpenAI](https://developers.openai.com/api/docs/models/gpt-4o-transcribe) |
| Indic TTS (subtitles readback, offline packs) | **Sarvam Bulbul v3** — ₹30/10K chars | 11 Indian languages |
| Premium voice pack add-on (₹79/mo) | ElevenLabs Multilingual v3 ($0.10/1K chars) / Cartesia Sonic-3.5 | Top-tier quality, 70+ langs. [ElevenLabs pricing](https://developer.puter.com/tutorials/elevenlabs-api-pricing/), [Cartesia](https://www.cartesia.ai/pricing) |
| Live loop | Gemini Live **native audio** (no separate STT/TTS) | §2 |

---

## 4. Recipe Extraction Pipeline (F1/F2)

**Decision: share-URL → fetch → Gemini video understanding direct → schema.org/Recipe JSON.**

1. **Fetch:** yt-dlp (YouTube/TikTok where possible) + Apify actors for Instagram (Reel scraper $0.49–$4.00/1K results; single-post ~$0.005) as fallback; oEmbed (TikTok/IG) for metadata/thumbnails. [Apify Instagram](https://apify.com/apify/instagram-scraper?fpr=wh5f6), [Mealie PR #6764 reference](https://github.com/mealie-recipes/mealie/pull/6764)
2. **Structure:** pass MP4 (or YouTube URL — free in preview) straight to Gemini 2.5/3.x Flash with a structured-output Recipe schema — **collapses the classic Whisper+keyframes+LLM 3-stage pipeline** (audio + 1 FPS frames + on-screen text handled natively). [video understanding](https://ai.google.dev/gemini-api/docs/video-understanding)
3. **Fallbacks:** audio-only → Whisper-class STT → LLM structuring; screenshot/image → vision OCR; text post → LLM structuring. Failure modes documented (hallucinated/missed steps) — mitigated by schema-constrained output + review UI (FR-1.3). [teardown of how recipe apps do this](https://outofofficeoutdoors.com/blog/how-recipe-apps-extract-from-social-media)
4. **ToS posture:** user-initiated "access on behalf of," no full-video storage, creator attribution, respect robots/login walls; screenshot import as the zero-risk path.

---

## 5. Backend & Data

| Component | Decision | Rationale / cost | Sources |
|---|---|---|---|
| BaaS | **Supabase Pro $25/mo** | Postgres + Auth + RLS + Realtime + Storage + Edge Functions + pgvector in one; 30–50% cheaper than Firebase at mid-scale; MAU 100K incl. | [supabase.com/pricing](https://supabase.com/pricing), [comparison](https://toolradar.com/blog/supabase-pricing-2026) |
| API layer | **Hono** (TS) | ~70–80K req/s, edge-native, Zod validation, tiny; Mastra mounts as Hono routes | [encore.dev comparison](https://encore.dev/articles/nestjs-vs-fastify-vs-hono) |
| Offline sync | **PowerSync** (Pro from $49/mo) | Postgres→SQLite sync rules, production-tested RN support, pairs natively with Supabase; conflicts via our API | [comparison](https://trybuildpilot.com/648-electric-sql-vs-powersync-vs-zero-2026) (Zero is web-only — disqualified; ElectricSQL maturing) |
| Jobs — long AI pipelines | **Trigger.dev** | No timeouts, generous free tier; recipe-extraction + agent runs | [cost analysis](https://hassanjaved.work/blog/background-jobs-nodejs-2026-bullmq-trigger-inngest) |
| Jobs — fan-out/notifications | **BullMQ + Upstash Redis** | Proven standard, $20–50/mo at 10K jobs/day | same |
| Media storage | **Cloudflare R2** | $0.015/GB/mo + **zero egress** vs S3 $0.023 + $0.09/GB — saves ~$891/mo per 10TB served | [R2 vs S3](https://apiscout.dev/guides/aws-s3-vs-cloudflare-r2-api-2026) |
| Vector store | **pgvector (in Supabase)** | $0 incremental; HNSW handles millions of vectors; per-user memory = thousands of vectors — migrate to Qdrant only past ~10M | [comparison](https://gemilab.net/en/articles/gemini-api/gemini-api-vector-database-complete-comparison) |
| Embeddings | OpenAI text-embedding-3-large $0.13/1M (memory/recall) · Google gemini-embedding $0.15/1M | [pricing](https://ai.google.dev/gemini-api/docs/pricing) |

**MVP infra burn: ≈ $100–150/mo** (Supabase Pro $25 + PowerSync $49 + Upstash ~$10 + Trigger.dev free tier + R2 pennies + EAS Production $45 usage-based).

---

## 6. Agent Orchestration (F4)

**Decision: Mastra (Apache 2.0; used by Replit/Sanity/WorkOS) as the agent service; Vercel AI SDK primitives for UI streaming; all Choply tools (recipe search, pantry, cart, calendar, memory) exposed as MCP servers so Live API function-calling and backend agents share one tool layer.**

- Mastra: agents, workflows with suspend-resume (for confirm-before-act), memory, evals, MCP authoring; deploys as Hono routes. LangGraph.js only if durable auditable graphs become a hard Enterprise requirement. [comparison](https://dreaming.press/posts/mastra-vs-vercel-ai-sdk-vs-langgraph-js.html), [TS agent stack 2026](https://www.developersdigest.tech/blog/typescript-ai-agent-stack-2026)
- Model routing: Gemini Flash for structuring/extraction (cheap, fast), a frontier model (GPT-4.1/Claude-class) only for high-stakes reasoning (Event Planning, Recipe Improvement) — cost guardrails per PRD §10.

---

## 7. Grocery Commerce Rails (F4 Shopping Agent)

Phased per research (`02-Market-Research.md` §5):
1. **v1:** cart-draft + **deep links** into Blinkit/Zepto/Instamart/BigBasket apps with location-aware availability; price data via third-party quick-commerce data APIs (scrape-based, data-only).
2. **v1.5:** **ONDC buyer-side** integration (Beckn protocol; BigBasket + kirana sellers on-network). [ONDC SDK](https://github.com/ONDC-Official/ondc-sdk)
3. **v2:** auto-buy where rails permit; **Razorpay UPI Autopay** mandates (₹15,000/txn cap without AFA; RBI 24–48h pre-debit notice). [Razorpay Subscriptions](https://razorpay.com/docs/payments/subscriptions/), [UPI Autopay](https://razorpay.com/docs/payments/payment-gateway/s2s-integration/recurring-payments/upi/)
4. Never: agentic browser automation of consumer apps (fragile, ToS-hostile — demo-grade only).

---

## 8. E2E Encryption (F6 Vault)

**Decision: libsodium envelope encryption — skip Signal protocol/MLS (they solve group *messaging*, which Choply doesn't need).**

- Per-recipe-collection random DEK, **XChaCha20-Poly1305**; DEK wrapped by KEK derived from user secret (**Argon2id**); sharing = asymmetric **Curve25519 box** re-encrypting the DEK to the recipient's public key.
- Client: `react-native-libsodium` (or `react-native-quick-crypto`). libsignal-client has **no official RN support** (community Expo module exists but immature for our scope). [react-native-libsignal-client](https://github.com/p-num/react-native-libsignal-client)
- **Key backup:** WhatsApp-encrypted-backup model — 64-digit recovery phrase / password-derived key stored server-side as opaque blob. Full design: `10-Security-RBAC-E2E.md`.

---

## 9. Payments

- **RevenueCat** for iOS/Android IAP subscriptions: free ≤$2,500 MTR, then 1% of MTR; unified entitlements + webhooks. [pricing](https://www.revenuecat.com/pricing)
- **Razorpay** for web-direct, UPI, Team/Enterprise invoicing (GST invoices, PO): ~2% txn fee. India store rules: iOS still requires Apple IAP for digital goods; Google Play offers user-choice/alternative billing in India (~4% fee reduction) — re-audit policies at launch. Store commissions 15–30% (Small Business 15%).

---

## 10. Localization (F9)

- `i18next` + `react-i18next` (or `lingui`) with ICU plurals; RTL via `I18nManager`; Expo localization for device locale.
- **Ingredient localization:** canonical `ingredients` table keyed language-independently + `ingredient_names` (ingredient_id, locale, name) — recipes/pantry/shopping render localized names; custom user names allowed (FR-9.3).
- AI speech locales: Gemini Live native-audio languages first, Sarvam fallback per language; per-language launch gates (PRD §13).

---

## 11. App-side Libraries (selected)

| Need | Library |
|---|---|
| Navigation | Expo Router (file-based) |
| Server state | TanStack Query |
| Local DB | PowerSync SQLite |
| Forms/validation | react-hook-form + Zod (shared schemas in `packages/shared`) |
| UI primitives | Tamagui **or** NativeWind + custom themed components (design tokens from `11-Design-System.md`) — pick one at scaffold, default **NativeWind** (AI-codegen friendlier) |
| Animations | react-native-reanimated, moti |
| Charts (nutrition/budget) | victory-native |
| Calendar UI | react-native-calendars (themed) |
| Media | expo-image, expo-video (thumbnails), expo-av legacy avoided |
| Crypto | react-native-libsodium |
| Notifications | expo-notifications |
| Sharing in | expo-share-intent |
| Sharing out | expo-sharing (links), Branch/Expo universal links for `choply.app/r/{token}` |

---

## 12. Decision Register (locked)

| # | Decision | Locked because |
|---|---|---|
| D1 | Expo RN, not Flutter/native | §1 — AI ecosystem + OTA + one codebase |
| D2 | Gemini Live primary | §2 — only native camera frames, 3–4× cheaper, Indic languages |
| D3 | Session compression+resumption from day 1 | §2.1 — 2-min video cap otherwise kills F3 |
| D4 | Supabase + PowerSync | §5 — offline-first pantry/recipes with least custom sync code |
| D5 | Hono + Mastra + MCP tools | §5/§6 — one TS tool layer shared by Live + agents |
| D6 | Direct Gemini video understanding for extraction | §4 — collapses pipeline, higher accuracy on captioned-less reels |
| D7 | Sarvam for Indic STT/TTS | §3 — order-of-magnitude cheaper, purpose-built |
| D8 | libsodium envelope E2E, not Signal/MLS | §8 — right-sized for content vaults |
| D9 | RevenueCat + Razorpay dual rails | §9 — store compliance + India UPI |
| D10 | pgvector now, Qdrant later | §5 — $0 at our scale |
| D11 | Grocery: deep links → ONDC → auto-buy | §7 — only compliant path that exists |
| D12 | R2 not S3 | §5 — egress economics |
