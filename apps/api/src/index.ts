// Hono app — middleware chain order per docs/06-API-Specification.md §5.1:
// requestId → rateLimit → authn → workspaceRole → entitlement → idempotency
// → validate → handler. Do not reorder.
import { Hono } from 'hono';
import { logger } from 'hono/logger';
import { cors } from 'hono/cors';
import type { Env } from './env';
import { getDb } from './db';
import { requestId } from './middleware/requestId';
import { rateLimit } from './middleware/rateLimit';
import { certPin } from './middleware/certPin';
import { auth } from './middleware/auth';
import { workspaceRole } from './middleware/workspaceRole';
import { entitlement } from './middleware/entitlement';
import { sendError, ApiError, err } from './middleware/errors';
import { authRoutes } from './routes/auth';
import { meRoutes } from './routes/me';
import { recipeRoutes } from './routes/recipes';
import { importRoutes } from './routes/imports';
import { billingRoutes, billingPublicRoutes } from './routes/billing';
import { discoveryRoutes } from './routes/discovery';
import { partnerRoutes } from './routes/partner';
import { agentRoutes } from './routes/agents';
import { shoppingRoutes } from './routes/shopping';
import { pantryRoutes } from './routes/pantry';
import { calendarRoutes } from './routes/calendar';
import { sharingRoutes, publicRoutes } from './routes/sharing';
import { workspaceRoutes } from './routes/workspaces';
import { teamTaskRoutes } from './routes/teamTasks';
import { inboxRoutes } from './routes/inbox';
import { memoryRoutes } from './routes/memory';
import { communityRoutes } from './routes/community';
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

// Global CORS (browser clients only). Native apps send no Origin and are
// unaffected. Web (Expo web at http://localhost:PORT, and the packaged
// choply.app site) needs allowlisted origins or the browser blocks every
// request with "Failed to fetch". Anything else gets no CORS headers → the
// browser blocks it.
app.use('*', cors({
  origin: (origin) => {
    if (!origin) return origin; // non-browser caller — no Origin header
    try {
      const { hostname } = new URL(origin);
      if (hostname === 'localhost' || hostname === '127.0.0.1') return origin;
      if (hostname === 'choply.app' || hostname.endsWith('.choply.app')) return origin;
    } catch {
      /* fall through to block */
    }
    return null; // not an allowed origin — no CORS headers
  },
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  maxAge: 86400,
}));

// Global: request-id + JSON body size guard (§1.1/§1.4)
app.use('*', requestId, logger(), certPin());
app.use('*', async (c, next) => {
  const db = getDb(c.env);
  c.set('db', db);
  await next();
});

// ── Public routes (no auth) ──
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

api.route('/me', meRoutes);
api.route('/profile', profileRoutes);
api.route('/recipes', recipeRoutes);
api.route('/voice-notes', voiceRoutes);
api.route('/imports', importRoutes);
api.route('/ai', discoveryRoutes);
api.route('/partner', partnerRoutes);
api.route('/agents', agentRoutes);
api.route('/shopping', shoppingRoutes);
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
app.route('/v1', authRoutes);

// ── Error envelope (RFC 9457, §1.9) ──
// SQLSTATE codes for integrity violations. A duplicate slug / already-taken
// handle is a caller-correctable conflict (409), not a server fault (500), and
// leaking the constraint name to the client would disclose schema internals —
// so the constraint is logged server-side only.
const PG_UNIQUE_VIOLATION = '23505';
const PG_FK_VIOLATION = '23503';
const PG_CHECK_VIOLATION = '23514';
const PG_NOT_NULL_VIOLATION = '23502';

app.onError((error, c) => {
  if (error instanceof ApiError) return sendError(c, error);

  const pg = error as { code?: unknown; constraint?: unknown };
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
      default:
        break;
    }
  }

  console.error('Unhandled error', error);
  return sendError(c, new ApiError('INTERNAL', 'Internal error'));
});

app.notFound((c) =>
  sendError(c, new ApiError('NOT_FOUND', `No route matches ${c.req.path}`)),
);

export default app;