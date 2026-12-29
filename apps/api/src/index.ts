// Hono app — middleware chain order per docs/06-API-Specification.md §5.1:
// requestId → rateLimit → authn → workspaceRole → entitlement → idempotency
// → validate → handler. Do not reorder.
import { Hono } from 'hono';
import type { Context } from 'hono';
import { logger } from 'hono/logger';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { bodyLimit } from 'hono/body-limit';
import type { Env } from './env';
import { captureServerError } from './lib/sentry';
import { getDb } from './db';
import { requestId } from './middleware/requestId';
import { rateLimit } from './middleware/rateLimit';
import { auth } from './middleware/auth';
import { workspaceRole } from './middleware/workspaceRole';
import { entitlement } from './middleware/entitlement';
import { sendError, ApiError, err } from './middleware/errors';
import { meRoutes } from './routes/me';
import { recipeRoutes } from './routes/recipes';
import { importRoutes } from './routes/imports';
import { billingRoutes, billingPublicRoutes } from './routes/billing';
import { discoveryRoutes } from './routes/discovery';
import { partnerRoutes } from './routes/partner';
import { agentRoutes } from './routes/agents';
import { kitchenAgentRoutes } from './routes/kitchenAgents';
import { automationRoutes } from './routes/automations';
import { shoppingRoutes } from './routes/shopping';
import { connectionsRoutes } from './routes/connections';
import { pantryRoutes } from './routes/pantry';
import { calendarRoutes } from './routes/calendar';
import { sharingRoutes, publicRoutes } from './routes/sharing';
import { workspaceRoutes } from './routes/workspaces';
import { teamTaskRoutes } from './routes/teamTasks';
import { inboxRoutes } from './routes/inbox';
import { memoryRoutes } from './routes/memory';
import { communityRoutes } from './routes/community';
import { communitySpaceRoutes } from './routes/communitySpaces';
import { communityRolesRoutes } from './routes/communityRoles';
import { e2eRoutes } from './routes/e2e';
import { moderationRoutes } from './routes/moderation';
import { subscriptionRoutes } from './routes/subscriptions';
import { learningRoutes } from './routes/learning';
import { linkPreviewRoutes } from './routes/linkPreview';
import { ondcRoutes } from './routes/ondc';
import { samlRoutes } from './routes/saml';
import { scimRoutes } from './routes/scim';
import { mcpServer } from './mcp/server';
import { adminRoutes } from './routes/admin';
import { auditRoutes } from './routes/audit';
import { usageRoutes } from './routes/usage';
import { profileRoutes } from './routes/profile';
import { voiceRoutes, voicePublicRoutes } from './routes/voiceNotes';
import { savingsRoutes } from './routes/savings';
import { dietaryRoutes } from './routes/dietary';
import { substitutionRoutes } from './routes/substitutions';
import { heirloomRoutes, heirloomPublicRoutes } from './routes/heirlooms';
import { creatorRoutes } from './routes/creator';
import { opsRoutes } from './routes/ops';
import { cookingIqRoutes } from './routes/cookingIq';

const app = new Hono<{ Bindings: Env }>();
// Security headers apply to JSON API responses too (Nuclei baseline found none
// in the local stack). CSP is deliberately off: this origin serves JSON, not
// HTML. CORP stays cross-origin because the mobile/web clients are separate
// origins; HSTS is harmless on HTTP locally and correct at the edge.
app.use('*', secureHeaders({
  crossOriginEmbedderPolicy: 'require-corp',
  crossOriginResourcePolicy: 'cross-origin',
  contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"] },
  permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [], usb: [] },
  referrerPolicy: 'no-referrer',
  strictTransportSecurity: 'max-age=31536000; includeSubDomains',
  xFrameOptions: 'DENY',
  xContentTypeOptions: 'nosniff',
}));

// Global CORS (browser clients only). Native apps send no Origin and are
// unaffected. Local Expo web is the only allowed browser origin until a real
// site is deployed; anything else gets no CORS headers and the browser blocks it.
app.use('*', cors({
  origin: (origin) => {
    if (!origin) return origin; // non-browser caller — no Origin header
    try {
      const { hostname } = new URL(origin);
      if (hostname === 'localhost' || hostname === '127.0.0.1') return origin;
    } catch {
      /* fall through to block */
    }
    return null; // not an allowed origin — no CORS headers
  },
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  // Lets the web app read the id it tags its crash reports with.
  exposeHeaders: ['X-Request-Id'],
  maxAge: 86400,
}));

// Global: request-id + body-size guards (§1.1/§1.4). Raw audio/image
// uploads use dedicated routes with their own 10/25 MB caps; everything else
// is JSON, and a 8 MB JSON ceiling stops an oversized body from reaching Zod
// (the zod 3.x constrained-collection advisory is otherwise reachable).
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const tooLarge = (c: Context) =>
  c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large', requestId: c.get('requestId') ?? 'unknown' } }, 413);
app.use('*', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: tooLarge }));
app.use('*', async (c, next) => {
  const ct = c.req.header('content-type') ?? '';
  const len = Number(c.req.header('content-length') ?? 0);
  if (ct.includes('application/json') && Number.isFinite(len) && len > MAX_JSON_BYTES) {
    return tooLarge(c);
  }
  await next();
});
// Never log query strings: public media URLs carry a signed `?token=` that is
// the whole authorisation for the route. A log drain / APM breadcrumb would
// otherwise be a working 15-minute audio credential.
const redactLog = (line: string) => console.log(line.replace(/\?[^\s]*/g, ''));
app.use('*', requestId, logger(redactLog));
app.use('*', async (c, next) => {
  const db = getDb(c.env);
  c.set('db', db);
  await next();
});

// ── Public routes (no auth) ──
// Every public mount gets its own IP bucket. These routes previously had no
// limiter at all, so webhook/SAML/share/media endpoints were free DoS targets
// (the authenticated tree has pre+post buckets).
app.use('/v1/billing/*', rateLimit({ bucket: 'billing-public', perPlanRpm: { free: 120 } }));
app.use('/v1/public/*', rateLimit({ bucket: 'public-media', perPlanRpm: { free: 600 } }));
app.use('/v1/webhooks/*', rateLimit({ bucket: 'webhooks', perPlanRpm: { free: 120 } }));
app.use('/v1/sso/*', rateLimit({ bucket: 'sso', perPlanRpm: { free: 30 } }));
app.use('/v1/scim/*', rateLimit({ bucket: 'scim', perPlanRpm: { free: 120 } }));
app.use('/v1/mcp/*', rateLimit({ bucket: 'mcp-public', perPlanRpm: { free: 60 } }));
app.route('/v1/billing', billingPublicRoutes);
app.route('/v1/public', publicRoutes);
app.route('/v1/public', voicePublicRoutes);
app.route('/v1/public', heirloomPublicRoutes);
app.route('/v1/webhooks', ondcRoutes);
app.route('/v1/sso', samlRoutes);
app.route('/v1/scim', scimRoutes);
app.route('/v1/mcp', mcpServer);
app.get('/v1/health', (c) => c.json({ ok: true }));
// B3 (new_features.md): dependency posture for status-page/SLA monitoring.
// Booleans only — never secret values, never key material.
app.get('/v1/status', (c) => c.json({
  ok: true,
  time: new Date().toISOString(),
  dependencies: {
    database: Boolean(c.env.DATABASE_URL),
    mediaBucket: Boolean(c.env.MEDIA_BUCKET),
    livekit: Boolean(c.env.LIVEKIT_URL && c.env.LIVEKIT_API_KEY),
    geminiLive: Boolean(c.env.GEMINI_EPHEMERAL_URL || c.env.GEMINI_API_KEY),
    stt: Boolean(c.env.SARVAM_API_KEY),
    payments: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
    jobQueue: Boolean(c.env.TRIGGER_SECRET_KEY),
  },
}));

// ── Authenticated v1 ──
// Middleware order (docs/06-API-Specification.md §5.1; fixed by PRD):
//   requestId → rateLimit → auth → workspaceRole → entitlement → idempotency → validate → handler.
// requestId is global above; rate limit runs in two stages: 'pre' (anonymous
// flood protection, before auth) and 'post' (per-plan budget, after
// entitlement resolves the tier — X1 fix: a single pre-auth bucket always
// saw tier 'free').
// idempotency/validate are per-route (spec §1.5), not global.
const api = new Hono<{ Bindings: Env }>();
api.use('*', rateLimit({ stage: 'pre' }));
api.use('*', auth);
api.use('*', workspaceRole());
api.use('*', entitlement());
api.use('*', rateLimit({ stage: 'post' }));
// Expensive / high-blast-radius authenticated surfaces get their own tighter
// per-plan buckets in addition to the global post-auth bucket. Without these,
// a single paid account could drive AI/voice/import workloads at the general
// 600-1200 rpm ceiling and exhaust provider quota or storage.
api.use('/v1/ai/*', rateLimit({ bucket: 'ai', stage: 'post', perPlanRpm: { free: 30, pro: 60, ai_pro_plus: 120, team: 120, enterprise: 120 } }));
api.use('/v1/partner/*', rateLimit({ bucket: 'partner', stage: 'post', perPlanRpm: { free: 30, pro: 60, ai_pro_plus: 120, team: 120, enterprise: 120 } }));
api.use('/v1/automations/*', rateLimit({ bucket: 'automations', stage: 'post', perPlanRpm: { free: 60, pro: 120, ai_pro_plus: 120, team: 120, enterprise: 120 } }));
api.use('/v1/agents/*', rateLimit({ bucket: 'agents', stage: 'post', perPlanRpm: { free: 20, pro: 40, ai_pro_plus: 80, team: 80, enterprise: 80 } }));
api.use('/v1/voice-notes/*', rateLimit({ bucket: 'voice', stage: 'post', perPlanRpm: { free: 30, pro: 60, ai_pro_plus: 120, team: 120, enterprise: 120 } }));
api.use('/v1/imports/*', rateLimit({ bucket: 'imports', stage: 'post', perPlanRpm: { free: 10, pro: 20, ai_pro_plus: 40, team: 40, enterprise: 40 } }));
api.use('/v1/admin/*', rateLimit({ bucket: 'admin', stage: 'post', perPlanRpm: { free: 30, pro: 30, ai_pro_plus: 30, team: 30, enterprise: 30 } }));
api.use('/v1/ops/*', rateLimit({ bucket: 'ops', stage: 'post', perPlanRpm: { free: 60, pro: 60, ai_pro_plus: 60, team: 60, enterprise: 60 } }));
api.use('/v1/billing/*', rateLimit({ bucket: 'billing-auth', stage: 'post', perPlanRpm: { free: 30, pro: 30, ai_pro_plus: 30, team: 30, enterprise: 30 } }));

api.route('/me', meRoutes);
api.route('/profile', profileRoutes);
api.route('/recipes', recipeRoutes);
api.route('/voice-notes', voiceRoutes);
api.route('/imports', importRoutes);
api.route('/ai', discoveryRoutes);
api.route('/partner', partnerRoutes);
// Kitchen agents (NF9–NF20) mount first: their literal paths (/pantry-reconcile,
// /meal-plan, /plans/…) must not be swallowed by the /:type route family.
api.route('/agents', kitchenAgentRoutes);
api.route('/agents', agentRoutes);
api.route('/shopping', shoppingRoutes);
// Agent routines: approve-first cards with undo.
api.route('/automations', automationRoutes);
// Consent-gated delivery provider connections (Zepto/Blinkit/Instamart/Swiggy/
// Zomato). Mounted at '/connections' because its route paths are '/providers',
// '/', '/:provider/authorize' — matching the mobile client's '/connections' base.
api.route('/connections', connectionsRoutes);
api.route('/pantry', pantryRoutes);
api.route('/calendar', calendarRoutes);
api.route('/', sharingRoutes);
api.route('/workspaces', workspaceRoutes);
api.route('/', teamTaskRoutes);
api.route('/inbox', inboxRoutes);
api.route('/memories', memoryRoutes);
// Community is mounted at the ROOT, not under /channels: its route paths
// already carry their own prefixes (`/channels`, `/creators`, `/posts`,
// `/comments`, `/reports`, `/users/:id/block`, …). Mounting it at '/channels'
// produced '/v1/channels/channels', '/v1/channels/reports' and so on, so the
// entire F12 community surface — channel list, feed, posts, likes, comments,
// reports, blocks, moderation — 404'd for every real client. The route-contract
// tests missed it because they mount the router directly, without the prefix.
// The mobile client calls '/channels', '/reports', '/users/:id/block', which is
// what this mount now serves.
api.route('/', communityRoutes);
// Community spaces (Discord/Slack-shaped): communities, groups and DMs.
// Mounted before the generic root mount so its explicit paths are unambiguous.
api.route('/', communitySpaceRoutes);
// Community roles, settings, removal requests and per-channel invite links.
// Mounted after the spaces router: its literal paths (/channels/:id,
// /channels/join/:token) must not shadow the spaces router's /channels/dm and
// /channels/group literals.
api.route('/', communityRolesRoutes);
// Community E2E key exchange (device public keys + sealed conversation keys).
api.route('/', e2eRoutes);
// Moderation queue, sanctions, rules and audit (Phase 4).
api.route('/moderation', moderationRoutes);
// Creator subscriptions: paid channels, checkout and the creator dashboard.
api.route('/', subscriptionRoutes);
// Learning layer (Phase 6): courses, lessons, progress, events, leaderboard,
// member directory. Its literal paths (/courses, /lessons, /events) sit under
// the same root mount as community, so they are declared before any generic
// `/:id` family would swallow them.
api.route('/', learningRoutes);
// Link previews for E2E messages: the device sends only the URL it found in
// text it decrypted; the server fetches public OG metadata through the SSRF
// guards and never sees the message.
api.route('/', linkPreviewRoutes);
api.route('/billing', billingRoutes);
api.route('/usage', usageRoutes);
api.route('/audit', auditRoutes);
api.route('/admin', adminRoutes);
// §9.8 (new_features.md): NF3 savings, NF7 guardian, NF5 graph, NF2 heirlooms,
// NF6 creator storefront, B1/B2 ops dashboards. `/creator` (singular) avoids
// colliding with community's `/creators/:id/follow` mounted at root.
api.route('/savings', savingsRoutes);
api.route('/dietary', dietaryRoutes);
api.route('/substitutions', substitutionRoutes);
api.route('/heirlooms', heirloomRoutes);
api.route('/creator', creatorRoutes);
api.route('/ops', opsRoutes);
api.route('/cooking-iq', cookingIqRoutes);

app.route('/v1', api);

// ── Error envelope (RFC 9457, §1.9) ──
// SQLSTATE codes for integrity violations. A duplicate slug / already-taken
// handle is a caller-correctable conflict (409), not a server fault (500), and
// leaking the constraint name to the client would disclose schema internals —
// so the constraint is logged server-side only.
const PG_UNIQUE_VIOLATION = '23505';
const PG_FK_VIOLATION = '23503';
const PG_CHECK_VIOLATION = '23514';
const PG_NOT_NULL_VIOLATION = '23502';
/** A business-rule refusal raised by a definer function (e.g. "nothing
 *  pending to pay out"): the request was well-formed, the state says no. */
const PG_RAISE_EXCEPTION = 'P0001';

/** Drizzle wraps driver errors (DrizzleQueryError) with the PostgresError as
 *  `cause`; the SQLSTATE we branch on lives there, not on the wrapper. */
function pgError(error: unknown): { code?: unknown; constraint?: unknown; message?: unknown } {
  const seen = new Set<unknown>();
  let cur: any = error;
  while (cur && typeof cur === 'object' && !seen.has(cur)) {
    seen.add(cur);
    if (typeof cur.code === 'string') return cur;
    cur = cur.cause;
  }
  return (error ?? {}) as { code?: unknown; constraint?: unknown; message?: unknown };
}

app.onError((error, c) => {
  if (error instanceof ApiError) return sendError(c, error);

  const pg = pgError(error);
  if (typeof pg.code === 'string') {
    switch (pg.code) {
      case PG_UNIQUE_VIOLATION:
        console.error('PG unique violation', String(pg.constraint), error);
        return sendError(c, err.conflict('Resource already exists'));
      case PG_FK_VIOLATION:
        console.error('PG FK violation', String(pg.constraint), error);
        return sendError(c, err.validation('Referenced resource does not exist'));
      case PG_CHECK_VIOLATION:
      case PG_NOT_NULL_VIOLATION:
        console.error('PG constraint violation', String(pg.constraint), error);
        return sendError(c, err.validation('Request failed a database constraint'));
      case PG_RAISE_EXCEPTION:
        // The definer's own message is safe business text, not a driver dump.
        return sendError(c, err.conflict(String(pg.message ?? 'Request conflicts with the current state')));
      default:
        break;
    }
  }

  console.error('Unhandled error', error);
  // Unhandled = a real defect, so it also goes to Sentry when a DSN is set,
  // tagged with the request id the client saw in the error envelope.
  const requestId = (c.get('requestId') as string | undefined) ?? undefined;
  captureServerError(error, { requestId, code: 'INTERNAL', route: `${c.req.method} ${c.req.path}` });
  return sendError(c, new ApiError('INTERNAL', 'Internal error'));
});

app.notFound((c) =>
  sendError(c, new ApiError('NOT_FOUND', `No route matches ${c.req.path}`)),
);

export default app;