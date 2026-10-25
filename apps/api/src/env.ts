// Typed Cloudflare Workers bindings — single access point for env vars.
// Secrets: DATABASE_URL (Neon Postgres pooled connection, service-role only in workers),
// CLERK_SECRET_KEY (Clerk Backend SDK). Auth: Clerk (CLERK_ISSUER / CLERK_JWKS_URL).
// Everything else comes from wrangler.toml [vars].

export interface Env {
  DATABASE_URL?: string;
  /** Clerk secret key for Backend SDK (re-auth gates, account purge). */
  CLERK_SECRET_KEY?: string;
  /** Clerk JWT issuer (e.g. https://<your-clerk-domain>). Missing → CLERK_NOT_CONFIGURED (fail-closed). */
  CLERK_ISSUER?: string;
  /** Clerk JWKS URL override. Defaults to `${CLERK_ISSUER}/.well-known/jwks.json` when unset. */
  CLERK_JWKS_URL?: string;
  /** Optional Clerk JWT audience — enforced as `aud` when set. */
  CLERK_AUDIENCE?: string;
  R2_PUBLIC_BASE: string;
  /** HMAC key for short-lived voice-playback tokens (FR-1.6, lib/mediaSign).
   *  Unset → POST /voice-notes/:id/playback returns PROVIDER_ERROR; audio is
   *  never served unsigned. Tokens are ≤15 min, so rotation is safe. */
  MEDIA_SIGNING_SECRET?: string;
  SENTRY_DSN?: string;
  /** Server-side analytics (PRD §11): with host + server key set, trackEvent
   *  POSTs to PostHog /capture/; without them it emits structured log lines. */
  POSTHOG_HOST?: string;
  POSTHOG_SERVER_KEY?: string;
  /** Optional AI secrets — routes degrade with PROVIDER_ERROR when absent. */
  SARVAM_API_KEY?: string;
  /** Deepgram Nova-3 — English fallback rung for the FR-1.6 STT chain
   *  (docs/09 §1). Sarvam failures retry here when set; absent → fail closed. */
  DEEPGRAM_API_KEY?: string;
  /** ElevenLabs Multilingual v3 — premium voice-pack TTS (docs/03 §3). Used
   *  only when the caller holds an ACTIVE priority_voice add-on; otherwise the
   *  TTS route stays on Sarvam Bulbul. Missing key → premium path is skipped,
   *  never an error. */
  ELEVENLABS_API_KEY?: string;
  GEMINI_API_KEY?: string;
  /** B11.1 — pgvector SQL path for memory recall. When set, the
   *  /memories/recall route issues a SQL `<=>` query and ranks in Postgres;
   *  when unset, the route falls back to in-app JS cosine. */
  PGVECTOR_ENABLED?: boolean;
  /** Optional Gemini Live ephemeral-token mint endpoint (docs/06 §2.4). */
  GEMINI_EPHEMERAL_URL?: string;
  /** LiveKit room transport (F3) — tokens mint via lib/livekit when set. */
  LIVEKIT_URL?: string;
  LIVEKIT_API_KEY?: string;
  LIVEKIT_API_SECRET?: string;
  /** Webhook auth (§4): money paths fail closed when unset. */
  REVENUECAT_WEBHOOK_AUTH?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
  /** Razorpay REST (orders + payment verification, §2.14/§5). */
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  /** Optional pre-created Razorpay plan IDs (reusable resources). When unset
   *  the API lazily creates and caches a plan per tier/term/price. */
  RAZORPAY_PLAN_PRO_MONTHLY?: string;
  RAZORPAY_PLAN_PRO_YEARLY?: string;
  RAZORPAY_PLAN_AI_PRO_PLUS_MONTHLY?: string;
  RAZORPAY_PLAN_AI_PRO_PLUS_YEARLY?: string;
  RAZORPAY_PLAN_TEAM_MONTHLY?: string;
  RAZORPAY_PLAN_TEAM_YEARLY?: string;
  /** Server-side RevenueCat REST key for add-on receipt verification.
   *  Runtime config on Workers arrives on `c.env`, never `process.env`. */
  REVENUECAT_API_KEY?: string;
  /** Trigger.dev bearer secret — background job enqueue (services/jobQueue). */
  TRIGGER_SECRET_KEY?: string;
  /** Trust & safety console secret (moderation queue access, FR-12.4). */
  MODERATION_API_KEY?: string;
  /** Enterprise SSO shared secret — used by SAML callback HMAC + SCIM
   *  bearer-token check. When unset, both surfaces fail closed. */
  SSO_SECRET?: string;
  /** M6 SAML — IdP signing cert (PEM) for assertion trust. When unset, the
   *  callback fails closed with `SAML_NOT_CONFIGURED`. Never hardcoded. */
  SAML_IDP_CERT?: string;
  SAML_IDP_CERTIFICATE?: string;
  /** M6 SAML — IdP single-sign-on URL for SP-initiated flows. */
  SAML_IDP_SSO_URL?: string;
  /** M6 SAML — this SP's entity id (audience). Enforced when set. */
  SAML_SP_ENTITY_ID?: string;
  /** Test-only gate: accept unsigned SAML assertions (unit tests). Must
   *  never be set in production. */
  ALLOW_UNSIGNED_SAML_FOR_TESTS?: string;
  /** M6 invoicing — seller GSTIN (never hardcoded; missing → GSTIN_NOT_CONFIGURED). */
  CHOPLY_GSTIN?: string;
  /** M6 invoicing — seller state code for CGST/SGST vs IGST (default 29/Karnataka). */
  CHOPLY_SELLER_STATE?: string;
  /** Comma-separated SPKI pin allowlist for the X-Cert-Pin header check
   *  (docs/CERT_PINS.md). Unset in dev → soft-log only (never blocks).
   *  Set + production → mismatch/missing fails closed with CERT_PIN_FAILED. */
  CERT_PIN_ALLOWLIST?: string;
  /** Optional IP allowlist (comma-separated) for the SCIM surface. */
  SCIM_ALLOWED_IPS?: string;
  /** Supabase project URL for direct client creation (admin console, workspace invites). */
  SUPABASE_URL?: string;
  /** Supabase anon key for client-side operations. */
  SUPABASE_ANON_KEY?: string;

  RATE_LIMIT_KV: KVNamespace;
  IDEMPOTENCY_KV: KVNamespace;
  MEDIA_BUCKET: R2Bucket;
}
