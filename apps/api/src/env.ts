// Typed Cloudflare Workers bindings — single access point for env vars.
// Secrets: DATABASE_URL (Neon Postgres pooled connection, service-role only in workers),
// CLERK_SECRET_KEY (Clerk Backend SDK). Auth: Clerk (CLERK_ISSUER / CLERK_JWKS_URL).
// Everything else comes from wrangler.toml [vars].

export interface Env {
  DATABASE_URL?: string;
  /** Separate runtime login (role app_user_privileged) for the few requests
   *  that may read profiles.email: SCIM, the admin console and billing
   *  webhooks/invoices. Unset → those requests keep the ordinary connection
   *  and only lose email access. Never a role the ordinary connection can
   *  assume (see db.ts getPrivilegedDb). */
  DATABASE_URL_PRIVILEGED?: string;
  /** Transactional email (FR-7.3 workspace invites). Resend HTTP API; when
   *  unset the invite still exists in-app and the route reports emailSent:false. */
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  /** Public web/app origin used in transactional links. */
  APP_BASE_URL?: string;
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
  /** AES-256-GCM key (64 hex chars) sealing linked grocery credentials.
   *  Runtime secrets arrive on c.env on Workers, never process.env; unset →
   *  linking fails closed rather than storing plaintext. */
  LINKED_ACCOUNT_KEK?: string;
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
  /** Giphy key for the community GIF picker (Phase 7). Unset → the picker
   *  reports it is unavailable instead of silently doing nothing. */
  GIPHY_API_KEY?: string;
  /** Overrides the Giphy REST base. Only tests set it (to a stand-in). */
  GIPHY_API_BASE?: string;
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
  /** ONDC Beckn callback signing secret (HMAC-SHA256 over the raw body).
   *  Unset → /webhooks/ondc answers NACK; it never trusts an unsigned call. */
  ONDC_WEBHOOK_SECRET?: string;
  /** Razorpay REST (orders + payment verification, §2.14/§5). */
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  /** Overrides https://api.razorpay.com. Only tests and the local stack set
      it (to a stand-in gateway); production leaves it unset. */
  RAZORPAY_API_BASE?: string;
  /** Paid-channel platform fee in basis points. Default 1000 = the agreed 10%
   *  (@choply/shared DEFAULT_PLATFORM_FEE_BPS); separate from the 15% on
   *  creator_profiles.fee_bps, which prices one-off products. */
  SUBSCRIPTION_FEE_BPS?: string;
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
  /** Enterprise SSO shared secret — SAML callback HMAC only. SCIM has its
   *  own tenant-bound bearer secret (`SCIM_TOKEN`). */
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
  /** Comma-separated platform-admin identities for /v1/admin. A paid Team /
   *  Enterprise subscription is a customer entitlement, not platform staff. */
  PLATFORM_ADMIN_USER_IDS?: string;
  PLATFORM_ADMIN_EMAILS?: string;
  /** SCIM is disabled unless this is exactly "true". Provisioning mutates
   *  tenant membership, so it is opt-in per deployment. */
  SCIM_ENABLED?: string;
  /** The single workspace this SCIM deployment is allowed to manage. SCIM
   *  tokens are tenant-bound, not global: all reads/writes are forced to this
   *  workspace, and cross-workspace ids are rejected. */
  SCIM_WORKSPACE_ID?: string;
  /** SCIM bearer token (separate from SAML's SSO_SECRET). Rotate per tenant. */
  SCIM_TOKEN?: string;
  /** Optional IP allowlist (comma-separated) for the SCIM surface. */
  SCIM_ALLOWED_IPS?: string;
  RATE_LIMIT_KV: KVNamespace;
  /** Cloudflare native Rate Limiting binding (atomic, edge-enforced). Optional;
   *  when present it is the hard per-key ceiling and KV remains the per-plan
   *  counter. See wrangler.toml. */
  RATE_LIMITER?: {
    limit(options: { key: string }): Promise<{ success: boolean }>;
  };
  IDEMPOTENCY_KV: KVNamespace;
  MEDIA_BUCKET: R2Bucket;
}
