// Hono app — middleware chain order per docs/06-API-Specification.md §5.1:
// requestId → rateLimit → authn → workspaceRole → entitlement → idempotency
// → validate → handler. Do not reorder.
import { Hono } from 'hono';
import { logger } from 'hono/logger';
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

const app = new Hono<{ Bindings: Env }>();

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
app.route('/v1/webhooks', ondcRoutes);
app.route('/v1/sso', samlRoutes);
app.route('/v1/scim', scimRoutes);
app.route('/v1/mcp', mcpServer);
app.get('/v1/health', (c) => c.json({ ok: true }));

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