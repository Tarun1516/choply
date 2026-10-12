// Typed Cloudflare Workers bindings — single access point for env vars.
// Secrets: DATABASE_URL (Neon Postgres pooled connection, service-role only in workers),
// SERVICE_ROLE_KEY. Auth: Clerk (CLERK_ISSUER / CLERK_JWKS_URL). Everything else comes
// from wrangler.toml [vars].

export interface Env {
  DATABASE_URL?: string;
  SERVICE_ROLE_KEY?: string;
  /** Clerk JWT issuer (e.g. https://<your-clerk-domain>). Missing → CLERK_NOT_CONFIGURED (fail-closed). */
  CLERK_ISSUER?: string;
  /** Clerk JWKS URL override. Defaults to `${CLERK_ISSUER}/.well-known/jwks.json` when unset. */
  CLERK_JWKS_URL?: string;
  /** Optional Clerk JWT audience — enforced as `aud` when set. */
  CLERK_AUDIENCE?: string;
  /** Test-only gate: accept HS256 tokens signed with this secret (unit tests).
   *  Mirrors the ALLOW_UNSIGNED_SAML_FOR_TESTS precedent. Must never be set
   *  in production — the prod path is JWKS-only. */
  CLERK_TEST_HS_SECRET?: string;
  /** @deprecated Supabase Auth legacy — retained as optional for rollback only.
   *  The Supabase JWT verify path is removed (Clerk-only). */
  SUPABASE_URL?: string;
  /** @deprecated Supabase legacy — retained as optional for rollback only. */
  SUPABASE_ANON_KEY?: string;
  /** @deprecated Supabase JWT secret — removed. Clerk JWKS verify is the only prod path. */
  SUPABASE_JWT_SECRET?: string;
  R2_PUBLIC_BASE: string;
  /** HMAC key for short-lived voice-playback tokens (FR-1.6, lib/mediaSign).
   *  Unset → POST /voice-notes/:id/playback returns PROVIDER_ERROR; audio is
   *  never served unsigned. Tokens are ≤15 min, so rotation is safe. */
  MEDIA_SIGNING_SECRET?: string;
  SENTRY_DSN?: string;
  /** Optional AI secrets — routes degrade with PROVIDER_ERROR when absent. */
  SARVAM_API_KEY?: string;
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

  RATE_LIMIT_KV: KVNamespace;
  IDEMPOTENCY_KV: KVNamespace;
  MEDIA_BUCKET: R2Bucket;
}
