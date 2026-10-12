// Route domain: auth — legacy Supabase refresh passthrough (API spec §2.1).
// DEPRECATED (Clerk cutover): clients use Clerk session tokens; this route is
// retained for rollback only and fails closed when the legacy Supabase vars
// are unset. POST /auth/refresh exchanges a refresh token for a new
// access/refresh pair via the legacy provider.
import { Hono } from 'hono';
import type { Env } from '../env';
import { err } from '../middleware/errors';
import { validate } from '../middleware/validate';
import {
  refreshTokenSchema,
} from '@choply/shared';

export const authRoutes = new Hono<{ Bindings: Env }>();

authRoutes.post('/refresh', validate(refreshTokenSchema), async (c) => {
  const body = c.get('validated') as { refreshToken: string };
  const refreshToken = body?.refreshToken;
  if (!refreshToken || typeof refreshToken !== 'string') {
    throw err.validation('refreshToken is required', { refreshToken: ['required'] });
  }

  // Fail-closed: legacy Supabase passthrough requires explicit config.
  if (!c.env.SUPABASE_URL || !c.env.SUPABASE_ANON_KEY) {
    throw err.provider(
      'Legacy Supabase refresh is not configured (Clerk sessions are primary).',
    );
  }

  const res = await fetch(`${c.env.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: c.env.SUPABASE_ANON_KEY,
    },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });

  if (!res.ok) throw err.authInvalid('Refresh token invalid or expired');

  const data = (await res.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    user: { id: string; email: string | null };
  };

  return c.json({
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresIn: data.expires_in,
    user: { id: data.user.id, email: data.user.email },
  });
});
